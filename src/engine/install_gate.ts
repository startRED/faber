// The engine's side of installing an update: while the install is decided nothing new starts. An unattended install cuts
// nothing that runs; the person's own restart does, and the work goes on after it.
//
// Each running engine has one (src/host/run.ts), and the updater reaches it over the desktop's link (src/host/install.ts).
// Everybody else hears `held` in the news.
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { CopyPort } from './copies.ts';
import type { GoalsPlus } from './goals.ts';
import type { LocalPlus } from './local.ts';
import type { WithWorkWaits } from './worker_memory.ts';
import { cutWhileResumingWait, needsSend } from './wait/rules.ts';

/** The conversations to bring back after the restart, in the data folder: each with its last message. */
const RESUME_FILE = 'resume-after-update.json';
/** The wait before they go on, so the accounts and quotas are read first. */
export const RESUME_WAIT = 20_000;
/** What the agent is told; the person sees `wake.updated` in their language instead. */
const RESUME = 'Faber restarted to install an update, which cut your last turn short. Pick up exactly where you left off and finish what you were doing; do not start over.';

const lastOf = (c: Read): string => c.messages.at(-1)?.id ?? '';
const isPair = (v: unknown): v is readonly [string, string] => Array.isArray(v) && v.length === 2 && v.every((part) => typeof part === 'string');

export interface InstallGate {
  /** Closes for an install nobody asked for: refused while anything runs or waits. The answer opens it again. */
  admit(): () => void;
  /** Closes for the restart the person asked for, also while work runs. An install under way still refuses it: cutting one leaves half a program. */
  admitStopping(): () => void;
  /** Right before that restart: writes down what it cuts and "Keep going" does not bring back by itself. */
  noteResume(): Promise<void>;
  /**
   * At start: what the restart cut goes on after a short wait. The list is read once, so a crash never repeats it. It answers
   * the conversations it brings back, for `resumeCut` to leave alone.
   */
  resumeAfterUpdate(): Promise<readonly string[]>;
}
/**
 * Whether an install or an update holds new work now. For whoever starts work: ask it right before, and refuse with
 * `error.update.activeOperations`.
 */
export const installHold = (s: Pick<Services, 'news'>): (() => boolean) => {
  let held = false;
  s.news.on('held', ({ on }) => void (held = on));
  return () => held;
};
/** `resumeWait` sends a saved return that waits at the head of the queue: null when there is none. */
export const installGate = (s: Services, resumeWait: (id: string) => Promise<boolean | null>): InstallGate => {
  let held = false;
  const close = (): (() => void) => {
    held = true;
    s.news.say('held', { on: true });
    let mine = true;
    return () => {
      if (!mine) return;
      mine = held = false;
      s.news.say('held', { on: false });
    };
  };
  const refused = (): Fail => new Fail('error.update.activeOperations');

  const resumeOne = async (id: string, last: string): Promise<void> => {
    const c = await s.conversations.open(id).catch(() => undefined);
    // Something newer happened meanwhile: the person wrote, or it already works.
    if (!c || c.keepGoing || lastOf(c) !== last || cutWhileResumingWait(c) || s.turns.current(id)) return;
    if ((await resumeWait(id)) !== null) return;
    const now = s.conversations.get(id);
    if (!now || lastOf(now) !== last || s.turns.current(id)) return;
    await s.turns.sendByItself(id, RESUME, { why: 'wake.updated' });
  };
  return {
    admit() {
      // One that goes on by itself works between its turns too.
      const queued = [...s.conversations.loaded()].some((c) => c.queued?.length || c.keepGoing);
      const forMemory = (s.sessions as WithWorkWaits).workWaits?.() ?? false;
      if (held || s.tools.busy() || s.turns.running().items.length > 0 || queued || forMemory || (s.goals as GoalsPlus).goalRunning() || (s.local as LocalPlus).working() || (s.copies as CopyPort).sweeping()) throw refused();
      return close();
    },
    admitStopping() {
      if (held || s.tools.busy()) throw refused();
      return close();
    },
    async noteResume() {
      const works = (c: Read): boolean => s.turns.current(c.id) !== undefined || (c.queued ?? []).some((q) => !needsSend(q));
      const cut = [...s.conversations.loaded()].filter((c) => !c.keepGoing && works(c)).map((c) => [c.id, lastOf(c)]);
      await s.store.writeJson(RESUME_FILE, cut);
    },
    async resumeAfterUpdate() {
      const found = await s.store.readJson(RESUME_FILE).catch(() => undefined);
      const cut = Array.isArray(found) ? found.filter(isPair) : [];
      if (cut.length === 0) return [];
      // Not emptied, not resumed: a list that stays would send the same work again at every start.
      await s.store.writeJson(RESUME_FILE, []);
      s.clock.after(RESUME_WAIT, () => {
        for (const [id, last] of cut) resumeOne(id, last).catch(() => s.log('a conversation an update cut did not go on by itself'));
      });
      return cut.map(([id]) => id);
    },
  };
};
