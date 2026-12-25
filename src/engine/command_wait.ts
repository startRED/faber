// A turn that ends while a background command it started still runs (a render, a build, a test run) has not handed the work
// back to the person: its reply waits for the command. Its row stays in the running list, it does not count as needing the
// person, and its process is not closed under the command. When the last command ends, a CLI that wakes its agent itself does
// so and Faber's own turn is only the net under it; for one that does not, Faber sends the turn. A server never holds a
// reply, and any other command that never ends holds it for `COMMAND_LIMIT` at most. "Keep going" has a wait of its own.
// It belongs to the reply and is never saved.
import { needsConclusion, outcomeOf } from '../core/conversation_state.ts';
import { endsByItself } from '../core/nudge.ts';
import type { BackgroundWork, Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import type { Conversation, WrapUp } from '../shared/model.ts';
import { trim } from '../lib/text.ts';
import { hasOpenPermission } from './wait/rules.ts';
import { COMMAND_GRACE, COMMAND_OWN } from './waits/next.ts';
import type { Others } from './waits/others.ts';
import type { Tools } from './waits/tools.ts';

/**
 * The one ceiling of a wait for background work, in seconds: a test run or a ship script takes 20 to 70 minutes. Past it the
 * reply ends as its closing box said and says so; the command itself is never stopped by it.
 */
export const COMMAND_LIMIT = 21_600;
export const CEILING = 'note.waitCeiling';

const SERVES = ['dev', 'serve', 'server', 'runserver', 'http.server', 'http-server', 'live-server', 'start', 'preview', 'watch', '--watch'];
const OWN_SERVERS = new Set(['server.js', 'server.mjs', 'server.cjs', 'server.ts', 'server.py']);
/** A command that runs until someone stops it: a dev server, a preview, a watcher. */
export const serves = (line: string): boolean => {
  const words = line.toLowerCase().split(/[\s:"']/);
  const own = (word: string): boolean => OWN_SERVERS.has(word.split(/[/\\]/).at(-1) ?? '');
  return SERVES.some((word) => words.includes(word)) || words.some(own) || (words.includes('vite') && !words.includes('build'));
};
/** Whether a closing box leaves nothing for a command to finish: nothing is left undone, or the agent is blocked. */
export const closes = (box: WrapUp): boolean => outcomeOf(box) === 'blocked' || trim(box.summary?.notDone ?? '') === '';
const ending = (work: BackgroundWork | null): { readonly ending: NonNullable<BackgroundWork['running']>; readonly agents: boolean; readonly tracked: boolean } => {
  const rows = work?.running ?? (work && work.commands > 0 ? [{ command: work.label, started: work.since }] : []);
  return { ending: rows.filter((row) => !serves(row.command)), agents: (work?.agents ?? 0) > 0, tracked: work?.tracked ?? false };
};
/** Work whose end a new process would not hear: helper agents, and a command that ends by itself. */
export const wouldLose = (work: BackgroundWork | null, box: WrapUp | undefined, now: number): boolean => {
  const found = ending(work);
  // One still on after "done" was left on, whatever its name.
  const left = box !== undefined && closes(box);
  return found.agents || found.ending.some((row) => row.started > now - COMMAND_LIMIT * 1000 && (!left || endsByItself(row.command)));
};

const RESULT_TOOL = 'A background command you started has ended. Use conversation action command_results to check its recorded outcome and the output captured so far, then continue the task.';
const RESULT = 'A background command you started has ended. Read its result and go on with the task.';
/** What the agent is told when a command of its own ended. */
export const commandWakeText = (c: Read): string => (c.area === 'project' && !c.temporary && c.projectId !== undefined ? RESULT_TOOL : RESULT);

interface Waiting {
  readonly reply: string;
  /** Seconds since the epoch, as `KeepWait.until`. */
  readonly until: number;
  readonly cancelLimit: () => void;
  /** The last command ended: the turn that tells the agent so is on its way. */
  grace?: { readonly told: boolean; readonly cancel: () => void };
  limitPassed: boolean;
}

export const commandWaits = (s: Services, t: Tools, others: Others) => {
  const waits = new Map<string, Waiting>();

  const drop = (id: string): void => {
    const wait = waits.get(id);
    wait?.cancelLimit();
    wait?.grace?.cancel();
    waits.delete(id);
  };
  /** The commands that end, and whether helper agents still work. A server left on never keeps a wait from ending. */
  const workOf = (id: string) => ending(others.work(id));
  const awaited = (id: string): boolean => {
    const { ending, agents } = workOf(id);
    return ending.length > 0 || agents;
  };
  /** The wait, while it still belongs to the latest reply and nothing newer happened. */
  const current = (id: string): Waiting | undefined => {
    const wait = waits.get(id);
    const c = s.conversations.get(id);
    const last = c?.messages.at(-1);
    const stands = c && !c.stopped && c.archivedAt === undefined && !hasOpenPermission(c) && last?.id === wait?.reply && last?.status === 'done' && !s.turns.current(id);
    return stands ? wait : undefined;
  };
  /** The reply stops waiting: the running list, the needs-you mark and the lead's report read it again. */
  const closed = (id: string, reply: string): void => {
    s.news.say('work', { conversation: id });
    s.turns.show(id, reply, true);
    s.news.say('listed', { conversation: id });
    t.settled(id);
  };
  const over = (id: string, wait: Waiting): void => {
    if (waits.get(id) !== wait) return;
    // A command that ended in time still gets its turn, unless another starts meanwhile.
    if (wait.grace) return void (wait.limitPassed = true);
    const stands = current(id) === wait;
    drop(id);
    if (!stands) return;
    // Never a silent end: the reply says that Faber stopped waiting, not that the work ended.
    if (others.work(id)) s.conversations.message(id, wait.reply, (m) => void (m.note = m.note === undefined ? CEILING : `${m.note} ${CEILING}`));
    closed(id, wait.reply);
  };
  /** The command ended and the CLI did not turn to it by itself: Faber sends the turn, as the CLI would have. */
  const wake = async (id: string, wait: Waiting): Promise<void> => {
    if (waits.get(id) !== wait) return;
    const stands = current(id) === wait;
    const c = s.conversations.get(id);
    drop(id);
    if (!stands || !c) return;
    const sent = !s.switches.off('followUps') && (await t.send(id, commandWakeText(c), { why: 'wake.commandDone' }).then(() => true, () => false));
    if (!sent) closed(id, wait.reply);
  };

  return {
    drop,
    current,
    /** What a turn that ended leaves to wait for, if anything. */
    arm(id: string, reply: string): void {
      drop(id);
      const c = s.conversations.get(id);
      const work = others.work(id);
      if (!c || !work || c.keepGoing || c.stopped || c.archivedAt !== undefined || hasOpenPermission(c)) return;
      const m = c.messages.at(-1);
      if (m?.id !== reply || m.status !== 'done') return;
      // A box with nothing left (a finished job, a question only the person can answer) is theirs.
      if (m.wrapUp && closes(m.wrapUp)) return;
      const { ending, agents, tracked } = workOf(id);
      // The reply waits when the agent said so, or did work and closed with no box; a plain answer only for a check or a build.
      const said = m.wrapUp !== undefined || needsConclusion(c as Conversation);
      if (!agents && !ending.some((row) => said || tracked || endsByItself(row.command))) return;
      const wait: Waiting = { reply, until: t.secs() + COMMAND_LIMIT, limitPassed: false, cancelLimit: t.later(COMMAND_LIMIT, () => over(id, wait)) };
      waits.set(id, wait);
    },
    /** Its commands or agents began or ended. `told`: its CLI tells the agent itself. */
    moved(id: string, told: boolean): void {
      const wait = current(id);
      if (!wait) return;
      const works = awaited(id);
      if (works && wait.grace) {
        // A late start takes the fallback off, without giving the reply any more time to wait.
        wait.grace.cancel();
        delete wait.grace;
        if (wait.limitPassed) over(id, wait);
      } else if (!works && !wait.grace) {
        wait.grace = { told, cancel: t.later(told ? COMMAND_OWN : COMMAND_GRACE, () => wake(id, wait)) };
      }
    },
    /** It reached its ceiling and said so: work that still runs no longer keeps the session from closing. */
    ceiled: (id: string): boolean => s.conversations.get(id)?.messages.at(-1)?.note?.includes(CEILING) ?? false,
    /** What the agent would never hear the end of once another process takes its turns. */
    workToLose(id: string): boolean {
      const last = s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant' && m.status !== 'streaming');
      return wouldLose(others.work(id), last?.wrapUp, s.clock.now());
    },
  };
};
export type CommandWaits = ReturnType<typeof commandWaits>;
