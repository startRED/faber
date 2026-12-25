// The schedules of the projects (src/projects/project/schedules.ts), on the clock of the standing goals. A run is claimed on the
// disk before its turn starts, so a restart never repeats one, and at most one starts at each look.
import type { Services } from '../contract/ports.ts';
import { outcomeOf, resultKind } from '../core/conversation_state.ts';
import type { Asked } from '../core/route.ts';
import { field } from '../lib/json.ts';
import { active, busy, dueOf, readBook, record, update, withBook } from '../projects/project/schedules/book.ts';
import { Fail } from '../shared/failure.ts';
import type { Choice, Conversation, Project } from '../shared/model.ts';
import type { ScheduleBook, ScheduleEntry, ScheduleRun, ScheduleState } from '../shared/projects.ts';
import { changeProject, readable } from './projects/records.ts';

/** What a scheduled task is taken for: everyday work with a quick look at the end. */
const WORK: Asked = { kind: 'code', difficulty: 'medium', check: 'glance', scope: 'tight', confidence: 1 };

export interface ScheduleParts {
  readonly quiet: (project: string) => Promise<boolean>;
  readonly held: () => boolean;
  /** The project's own limits let one more schedule work. */
  readonly admit: (project: string) => boolean;
}
interface Launch {
  readonly project: string;
  readonly schedule: string;
  readonly conversation: string;
  readonly receipt: string;
  readonly text: string;
}
type Said = Pick<Conversation, 'messages' | 'queued'>;

const bookOf = (project: Project): ScheduleBook | null => {
  if (field(project, 'schedules') === undefined) return null;
  try {
    return readBook(project);
  } catch {
    // Nothing runs from a book nobody can read, and nothing is written over it.
    return null;
  }
};
/** Where a run stands, from the conversation it was given. */
export function stateOf(run: ScheduleRun, c: Said | undefined): ScheduleState {
  if (!c) return 'interrupted';
  if (c.queued?.some((q) => q.id === run.id)) return 'running';
  const at = c.messages.findIndex((m) => m.id === run.id);
  const reply = at < 0 ? undefined : c.messages[at + 1];
  if (reply?.role !== 'assistant' || reply.closed) return 'interrupted';
  if (reply.status === 'streaming') return 'running';
  if (reply.status === 'stopped') return 'stopped';
  if ((reply.error ?? null) !== null || reply.status === 'error') return 'failed';
  if (reply.wrapUp && outcomeOf(reply.wrapUp) === 'done') return 'done';
  return at + 2 === c.messages.length && resultKind(c as Conversation) === 'done' ? 'done' : 'unconcluded';
}

export const schedulesOf = (s: Services, { quiet, held, admit }: ScheduleParts) => {
  let ticking: Promise<void> | undefined;

  /** The profile for a scheduled turn, on an account with room for work nobody asked for just now. */
  const choice = (): Choice | null => {
    for (const only of [undefined, ...s.routing.vendors()]) {
      const pick = s.routing.pickFor(WORK, { project: true, ...(only && { only }) });
      if (pick && s.waits.whyNoRoom(pick.vendor, pick.model ?? undefined) === null) return { vendor: pick.vendor, ...(pick.model && { model: pick.model }), ...(pick.effort && { effort: pick.effort }) };
    }
    return null;
  };
  const drop = (id: string): Promise<void> => s.conversations.remove(id).catch(() => {});
  /** The conversations its open runs were given, read from the disk when they left memory. */
  const conversationsOf = async (book: ScheduleBook): Promise<Map<string, Said>> => {
    const ids = book.entries.flatMap((e) => e.runs.filter((r) => active(r.state)).flatMap((r) => r.conversation ?? []));
    const found = new Map<string, Said>();
    for (const id of ids) {
      const c = s.conversations.get(id) ?? (await s.store.conversations.read(id))?.conversation;
      if (c) found.set(id, c as Said);
    }
    return found;
  };

  /** Settles and claims in one project. Answers what must be started now that the claim is on the disk. */
  const look = async (project: Project, book: ScheduleBook, mayLaunch: boolean): Promise<Launch | null> => {
    const now = s.clock.now();
    if (!book.entries.some((e) => busy(e) || dueOf(e, now))) return null;
    if (mayLaunch && s.git.missing() === undefined) await s.git.refresh();
    const theirs = await conversationsOf(book);
    const may = mayLaunch && !s.git.missing() && project.separateCopies !== false && admit(project.id) && (await quiet(project.id)) && !held();
    let launch: Launch | null = null;
    const plan = (entry: ScheduleEntry): Launch | null => {
      const { target, title, prompt, id } = entry.schedule;
      const picked = target === null ? choice() : null;
      if (!picked) return null;
      const { id: conversation } = s.conversations.create({ area: 'project', projectId: project.id, title, choice: picked });
      return { project: project.id, schedule: id, conversation, receipt: s.newId(), text: prompt };
    };
    try {
      await changeProject(s, project.id, (record_) => {
        const fresh = readBook(record_);
        if (record_.paused) return record_;
        for (const entry of fresh.entries) {
          for (const run of entry.runs) if (active(run.state)) run.state = stateOf(run, run.conversation === null ? undefined : theirs.get(run.conversation));
          const due = dueOf(entry, now);
          if (due?.missed) record(entry, s.newId(), due, now, '');
          else if (due && may && !launch) {
            launch = plan(entry);
            if (launch) record(entry, launch.receipt, due, now, launch.conversation);
          }
        }
        return withBook(record_, fresh);
      });
      return launch;
    } catch {
      // Not claimed, so not started.
      const made = launch as Launch | null;
      if (made) await drop(made.conversation);
      return null;
    }
  };
  const start = async ({ project, schedule, conversation, receipt, text }: Launch): Promise<void> => {
    let unname: (() => void) | undefined;
    try {
      unname = s.copies.name(conversation);
      if (!unname) throw new Fail('error.copy.failed');
      await s.turns.sendByItself(conversation, text, { why: 'wake.schedule' }, receipt);
    } catch (e) {
      if (s.conversations.get(conversation)?.messages.length === 0) {
        unname?.();
        await drop(conversation);
      }
      await changeProject(s, project, (now) => {
        const book = readBook(now);
        const entry = book.entries.find((item) => item.schedule.id === schedule);
        return entry && update(entry, receipt, 'failed', e instanceof Fail ? e.key : 'error.driverStopped') ? withBook(now, book) : now;
      });
    }
  };
  const looks = async (): Promise<void> => {
    let launch: Launch | null = null;
    for (const project of readable(s) ?? []) {
      if (held()) break;
      const book = project.paused ? null : bookOf(project);
      if (book) launch = (await look(project, book, launch === null).catch(() => null)) ?? launch;
    }
    if (launch) await start(launch);
  };
  return {
    /** One look at every project's book. */
    tick: (): Promise<void> =>
      (ticking ??= looks()
        .catch(() => s.log('the look at the schedules failed'))
        .finally(() => void (ticking = undefined))),
    idle: async (): Promise<void> => ticking,
  };
};
