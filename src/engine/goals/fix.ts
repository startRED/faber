// The start of the conversation that reproduces and fixes a broken goal, or why none can start now. It never works in the
// person's folder, never needs the person, and only starts within the project's day. The start is written (counted, the goal
// `broke` with its conversation) before the conversation gets its message, and a write that fails starts nothing.
import type { Services } from '../../contract/ports.ts';
import { dayOf, noRoom, remember, sawUpTo, undoStart } from '../../projects/project/goals.ts';
import { takeChars } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { Goal } from '../../shared/projects.ts';
import { brief, type Crashed } from './brief.ts';
import type { Purse } from './purse.ts';

/** `wait`: what is in the way may pass, so nothing changes and the check is asked again. A key: the person decides. */
export type Start = 'started' | 'wait' | { readonly needsYou: string };

export interface FixParts {
  readonly purse: Purse;
  /** No game in front, nothing of the project at work and nothing from the person for a while. */
  readonly quiet: (project: string) => Promise<boolean>;
  readonly working: (conversation: string) => boolean;
  /** Faber closes, or an install holds new work. */
  readonly held: () => boolean;
  /** The commit a conversation's copy starts at. */
  readonly startAt: Map<string, string>;
}
export interface Broken {
  readonly project: string;
  readonly goal: Goal;
  readonly sig: string;
  readonly output: string;
  readonly crashed?: Crashed | undefined;
}

const BILLING = ['error.billedPerUse', 'error.billingUnknown'];
const needs = (needsYou: string): Start => ({ needsYou });

export const fixes = (s: Services, { purse, quiet, working, held, startAt }: FixParts) => {
  /** Asked again right before the start, since the check took a while. */
  const refused = async (project: string, goal: Goal): Promise<Start | null> => {
    if (!purse.of(project)?.goals.auto) return needs('reason.goal.off');
    if (held() || !(await quiet(project))) return 'wait';
    // Read after the wait: from here to the write nothing is waited for.
    const now = purse.of(project);
    if (held() || !now?.goals.auto) return 'wait';
    if ((s.store.settings.now().permissions ?? 'dontAsk') !== 'dontAsk') return needs('reason.goal.mode');
    if (s.git.missing() || now.project.separateCopies === false) return needs('reason.goal.copies');
    const spent = noRoom(now.goals, purse.today(), purse.unpaid(project));
    if (spent) return needs(spent);
    if (now.goals.items.some((g) => g.id !== goal.id && g.conversation !== undefined && working(g.conversation))) return needs('reason.goal.busy');
    const vendors = s.routing.vendors();
    // Somebody else is using that account just now.
    if (vendors.some((v) => s.waits.whyNoRoom(v) === 'reason.keepGoing.account')) return 'wait';
    const why = vendors.map((v) => s.routing.whyNot(v, undefined, false, 'turn'));
    if (why.includes(null)) return null;
    return needs(why.length > 0 && why.every((w) => w !== null && BILLING.includes(w)) ? 'reason.goal.billing' : 'reason.goal.quota');
  };

  return async ({ project, goal, sig, output, crashed }: Broken): Promise<Start> => {
    const no = await refused(project, goal);
    if (no) return no;
    // `goalFix` stays on the conversation for good: the day's money holds it, and what it starts, after the goal's own pointer
    // is cleared or names a newer fix.
    const { id } = s.conversations.create({ area: 'project', projectId: project, title: takeChars(goal.words, 60), goalFix: project, choice: { vendor: 'auto' } });
    let gone = false;
    try {
      await purse.change(project, (goals) => {
        const item = goals.items.find((g) => g.id === goal.id);
        // The person turned the switch off, paused the goal or took it away meanwhile.
        if (!goals.auto || !item || item.state === 'paused') {
          gone = true;
          throw new Fail('reason.goal.off');
        }
        dayOf(goals, purse.today()).started += 1;
        Object.assign(item, { state: 'broke', woke: sig, conversation: id });
        delete item.failed;
        delete item.reason;
        // The lines this fix is for are seen: only later ones break the goal again.
        if (item.crashes && crashed) {
          sawUpTo(item.crashes, crashed.newest, s.clock.now());
          remember(item.crashes, crashed.handled);
        }
      });
    } catch {
      await s.conversations.remove(id).catch(() => {});
      return gone ? 'wait' : needs('reason.goal.start');
    }
    if (crashed?.known) startAt.set(id, crashed.known);
    try {
      await s.turns.sendByItself(id, brief(goal, output, crashed), { why: 'wake.goalBroke', checks: [goal.words] });
      return 'started';
    } catch {
      // Saved with its first message before it failed: it stays, with the error in its reply.
      if ((s.conversations.get(id)?.messages.length ?? 0) > 0) return 'started';
    }
    startAt.delete(id);
    await s.conversations.remove(id).catch(() => {});
    // The start stays counted. The goal no longer points at a conversation that is gone.
    await purse.change(project, (goals) => goals.items.filter((g) => g.id === goal.id).forEach((g) => undoStart(g, goal))).catch(() => {});
    return needs('reason.goal.start');
  };
};
