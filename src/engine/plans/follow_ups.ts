// The tasks a conclusion leaves for later: written to the project's task folder, offered on the row, and removed once done.
import { sep } from 'node:path';
import type { FollowUpTask, Project } from '../../shared/model.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { Refused } from '../../drivers/progress.ts';
import { isRecord } from '../../lib/json.ts';
import { Fail } from '../../shared/failure.ts';
import { until } from '../../projects/verify/waiting.ts';
import { type FollowUp, readyFollowUps, removeFollowUp, revision, taskFile, writeFollowUp } from '../../store/project_memory.ts';

const MAX_SENT = 32;
const MAX_KEPT = 256;
/** An offer looks at the folder again after this long. */
const FRESH_FOR = 2_000;
const CHANGED = 'error.memory.changed';

const projectOf = (s: Services, id: string): Project | undefined => {
  const c = s.conversations.get(id);
  const project = c ? (c.area === 'project' ? c.projectId : undefined) : s.store.conversations.list().find((row) => row.id === id)?.projectId;
  return project === undefined ? undefined : s.projects.get(project);
};
/** A task folder the project already had is only read, and one that cannot be told apart counts as such. */
const readOnly = (s: Services, project: Project): Promise<boolean> =>
  Promise.resolve().then(() => s.store.readAdoptedTasks(project.id, project.path)).then((adopted) => adopted !== undefined, () => true);
export const questionOf = (c: Read | undefined): string | undefined => c?.messages.findLast((m) => m.role === 'user' && !m.wake)?.id;

const isTask = (v: unknown): v is FollowUp => {
  if (!isRecord(v)) return false;
  const text = (key: string, needed = false): boolean => (Object.hasOwn(v, key) ? typeof v[key] === 'string' : !needed);
  const depends = !Object.hasOwn(v, 'depends') || (Array.isArray(v.depends) && v.depends.every((one) => typeof one === 'string'));
  return text('title', true) && text('done', true) && text('area') && text('files') && text('size') && depends;
};
/** The tasks of a closing block, each one checked whole. Throws `Refused`. */
export const sentTasks = (input: unknown): FollowUp[] => {
  if (!isRecord(input) || !Object.hasOwn(input, 'follow_ups')) return [];
  const sent = input.follow_ups;
  if (!Array.isArray(sent) || !sent.every(isTask)) throw new Refused('Send follow_ups as task objects with title and done.');
  if (sent.length > MAX_SENT) throw new Refused(`Send at most ${MAX_SENT} follow-ups at once.`);
  sent.forEach(taskFile);
  return sent;
};

/** Save the box and its new tasks together, before removing any task the request finished. */
export const writeTasks = async (s: Services, id: string, tasks: readonly FollowUp[], done: boolean, question: string | undefined, signal?: AbortSignal): Promise<void> => {
  const save = (): Promise<void> => {
    signal?.throwIfAborted();
    const saved = s.conversations.saved(id);
    return signal ? until(saved, signal) : saved;
  };
  if (tasks.length === 0) return save();
  const project = projectOf(s, id);
  if (!project) throw new Refused('Follow-ups need a project folder.');
  if (await readOnly(s, project)) throw new Refused("This project's task folder is read-only in Faber. No new task was written.");
  const kept = (): readonly FollowUpTask[] => s.conversations.get(id)?.followUps ?? [];
  if (kept().length + tasks.length > MAX_KEPT) throw new Refused('Dismiss existing follow-ups before adding more.');
  const added: FollowUpTask[] = [];
  const drop = (): void => {
    s.conversations.edit(id, 'plans', (r) => void (r.followUps = (r.followUps ?? []).filter((t) => !added.includes(t))));
  };
  try {
    for (const task of tasks) {
      signal?.throwIfAborted();
      const text = revision(taskFile(task));
      // One this conclusion will remove cannot stand in for a new offer.
      if ([...kept(), ...added].some((t) => t.revision === text && !(done && t.sent && t.message === question))) continue;
      added.push(await writeFollowUp(project.path, task));
    }
    signal?.throwIfAborted();
    if (added.length) {
      if (!s.conversations.edit(id, 'plans', (r) => void (r.followUps = [...(r.followUps ?? []), ...added]))) throw new Refused('The conversation is gone.');
      // Stop can publish the row and flush the record before the pending save returns.
      signal?.addEventListener('abort', drop, { once: true });
    }
    await save();
    signal?.throwIfAborted();
    // Deletion drains a running write before it announces that the conversation is gone.
    if (s.conversations.leaving(id) || !s.conversations.get(id)) throw new Refused('The conversation is gone.');
  } catch (e) {
    if (added.length && !signal?.aborted) drop();
    for (const task of added) await removeFollowUp(project.path, task).catch(() => s.log('a follow-up changed or could not be removed'));
    throw e;
  } finally {
    signal?.removeEventListener('abort', drop);
  }
};
/** The tasks this request did are over. Answers what the agent should know of one that stayed. */
export const finishTasks = async (s: Services, id: string, question: string | undefined): Promise<string> => {
  const project = projectOf(s, id);
  const c = s.conversations.get(id);
  if (!project || !c) return '';
  const sent = (c.followUps ?? []).filter((t) => t.sent && t.message === question);
  if (sent.length === 0 || (await readOnly(s, project))) return '';
  let notice = '';
  for (const task of sent) {
    const removed = await removeFollowUp(project.path, task).then(() => true, () => false);
    s.conversations.edit(id, 'plans', (r) => {
      r.followUps = (r.followUps ?? []).flatMap((t) => (t.file !== task.file ? t : removed ? [] : { ...t, sent: false }));
    });
    if (!removed) notice = 'The follow-up file was kept because it changed or could not be removed. The work can still conclude.';
  }
  return notice;
};

export interface Offers {
  /** The tasks the person can start now, as last read; a newer reading that differs tells the list. */
  now(id: string): readonly FollowUpTask[];
  /** Sends a ready task as the person's next message, or dismisses its unchanged file. */
  act(id: string, file: string, dismiss: boolean): Promise<void>;
  gone(id: string): void;
}
export const offers = (s: Services): Offers => {
  const known = new Map<string, { of: string; at: number; ready: readonly FollowUpTask[]; reading: boolean }>();
  const busy = (id: string): boolean => {
    const c = s.conversations.get(id);
    return s.turns.current(id) !== undefined || (c !== undefined && (c.compacting === true || c.messages.at(-1)?.status === 'streaming'));
  };
  const tasksOf = (id: string): readonly FollowUpTask[] => {
    const tasks = s.conversations.get(id)?.followUps ?? s.store.conversations.list().find((row) => row.id === id)?.followUps ?? [];
    // One that was sent is offered again when its turn is over and it is still there.
    const active = tasks.some((t) => t.sent) && busy(id);
    return tasks.map((t) => ({ ...t, sent: t.sent && active }));
  };
  const read = async (id: string, tasks: readonly FollowUpTask[]): Promise<readonly FollowUpTask[]> => {
    const project = projectOf(s, id);
    if (!project || tasks.length === 0 || (await readOnly(s, project))) return [];
    return readyFollowUps(project.path, tasks).catch(() => []);
  };
  const refresh = async (id: string, tasks: readonly FollowUpTask[], of: string): Promise<void> => {
    const before = known.get(id)?.ready ?? [];
    known.set(id, { of, at: s.clock.now(), ready: before, reading: true });
    const ready = await read(id, tasks);
    if (known.get(id)?.of !== of) return;
    known.set(id, { of, at: s.clock.now(), ready, reading: false });
    if (JSON.stringify(ready) !== JSON.stringify(before)) s.news.say('listed', { conversation: id });
  };
  return {
    now(id) {
      const tasks = tasksOf(id);
      if (tasks.length === 0) return [];
      const of = JSON.stringify(tasks);
      const had = known.get(id);
      if (had?.of !== of || (!had.reading && s.clock.now() - had.at > FRESH_FOR)) void refresh(id, tasks, of);
      // What was read of other tasks says nothing of these.
      return had?.of === of ? had.ready : (had?.ready.filter((t) => tasks.some((one) => one.file === t.file && one.revision === t.revision && !one.sent)) ?? []);
    },
    async act(id, file, dismiss) {
      // A task file says it changed in the words of a file someone has open; here a person pressed a button on a card.
      const changed = (): Fail => new Fail('error.followUp.changed');
      const { area, choice } = await s.conversations.open(id);
      const find = (): FollowUpTask | undefined => s.conversations.get(id)?.followUps?.find((t) => t.file === file);
      const task = find();
      if (!task) throw changed();
      const project = projectOf(s, id);
      if (!project) throw new Fail('error.projectGone');
      const put = (next: FollowUpTask | null): void =>
        void s.conversations.edit(id, 'plans', (r) => void (r.followUps = (r.followUps ?? []).flatMap((t) => (t.file !== file ? t : (next ?? [])))));
      if (dismiss) {
        await removeFollowUp(project.path, task).catch((e: unknown) => {
          throw e instanceof Fail && e.key === CHANGED ? changed() : e;
        });
        put(null);
        await s.conversations.saved(id);
      } else {
        if (busy(id) || !(await read(id, tasksOf(id))).some((t) => t.file === file)) throw changed();
        if (!choice) throw new Fail('error.noSubscription');
        if (busy(id) || find() !== task) throw changed();
        put({ ...task, sent: true });
        try {
          await s.turns.send({ conversationId: id, area, ...(project.id === undefined ? {} : { projectId: project.id }), text: `${task.title}\n\n${project.path.replace(/[\\/]$/, '')}${sep}${task.file}`, images: [], files: [], choice });
        } catch (e) {
          put(task);
          await s.conversations.saved(id);
          throw e;
        }
        const c = s.conversations.get(id);
        const message = c && questionOf(c);
        if (message !== undefined) put({ ...task, sent: true, message });
        await s.conversations.saved(id);
      }
      s.news.say('listed', { conversation: id });
    },
    gone: (id) => void known.delete(id),
  };
};
