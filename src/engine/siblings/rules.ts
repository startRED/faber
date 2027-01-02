// What the conversations of a project may do to each other, and where one stands for the one that started it. An agent reaches
// only its own project, sends work only to what has no more access than itself, and stops or resumes only what came from it.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { onThisPc, strictness, wakeCarries } from '../../core/model.ts';
import { refuse } from '../../drivers/progress/common.ts';
import type { Conversation, Message, RunStateName, Vendor } from '../../shared/model.ts';
import { unlessMissing } from '../not_ported.ts';
import { liveState } from '../plans/members.ts';

export const GOAL_CAP = "the day's limit for fixes of the project's goals is used up, so this fix stops here for today";
const ONLY_HELPERS = 'a model on this PC cannot start or write to other conversations; use the helper tool, or tell the person';

/** A model on this PC hands work over through the helper alone: there the person's own words go along. Null for any other. */
export const whyOnlyHelpers = (s: Services, by: string): string | null => {
  const live = s.sessions.live(by);
  const c = s.conversations.get(by);
  return (live ? live.vendor === 'local' : c !== undefined && onThisPc(c as Conversation)) ? ONLY_HELPERS : null;
};
export const onlyHelpers = (s: Services, by: string): void => {
  const why = whyOnlyHelpers(s, by);
  if (why !== null) refuse(why);
};
export const withMoney = (s: Services, by: string): void => {
  if (s.conversations.get(by)?.goalFix !== undefined && unlessMissing(() => s.goals.outOfMoney(by), true)) refuse(GOAL_CAP);
};
/** The other conversation, when it is in the caller's project. */
export const sameProject = async (s: Services, by: string, id: string): Promise<Read> => {
  const mine = (await s.conversations.open(by)).projectId ?? refuse('this conversation has no project');
  if (id === by) refuse('that id is this conversation');
  const target = await s.conversations.open(id).catch(() => undefined);
  // What the person says beside a conversation (R654) is between them and the AI there.
  return target?.projectId === mine && target.sideOf === undefined ? target : refuse('no conversation with that id is in this project');
};
/** An agent never gets work done through a conversation that may do more than its own. */
export const notLooser = (s: Services, by: string, id: string): void => {
  if (strictness(s.approvals.mode(id)) < strictness(s.approvals.mode(by))) {
    refuse('that conversation has more access than this one, so only the person can send it work; ask the person instead');
  }
};
/** Started by the caller, at any depth. */
export const own = async (s: Services, by: string, id: string): Promise<Read> => {
  const target = await sameProject(s, by, id);
  const seen = new Set<string>();
  for (let at = target; at.startedBy !== undefined && !seen.has(at.id); ) {
    if (at.startedBy === by) return target;
    seen.add(at.id);
    const next = await s.conversations.open(at.startedBy).catch(() => undefined);
    if (!next) break;
    at = next;
  }
  return refuse('that conversation was not started by you');
};
/** The AI may take work nobody sent by hand. */
export const allowed = (s: Services, vendor: Vendor, model: string | undefined): void => {
  const why = s.routing.whyNot(vendor, model, false, 'turn');
  if (why === null) return;
  const billed = why === 'error.billedPerUse' || why === 'error.billingUnknown';
  refuse(billed ? 'this AI may be billed per use, so Faber does not start conversations on it by itself' : 'this AI has no quota left right now');
};

// ---- Reports ----

export const lastReply = (c: Pick<Read, 'messages'>): Readonly<Message> | undefined => c.messages.findLast((m) => m.role === 'assistant');
export const reportIdOf = (c: Pick<Read, 'id' | 'messages'>): string => `report-${c.id}-${lastReply(c)?.id ?? 'empty'}`;
/** Whether the report already waits in the lead's queue or is in its conversation, alone or together with others. */
export const delivered = (lead: Read, id: string): boolean =>
  (lead.queued?.some((q) => wakeCarries(q.id, q.wake, id)) ?? false) || lead.messages.some((m) => wakeCarries(m.id, m.wake, id));
/**
 * Its lead hears from it again without anyone acting: it works, it waits for conversations it started, or a card of its turn is
 * still open. One whose closing box asks for the person is not: nobody would tell its lead unless the person happened to open it.
 */
export const reportsLater = (state: RunStateName, c: Read): boolean =>
  state === 'working' || (state === 'waiting' && (c.waitingOn !== undefined || (lastReply(c)?.permissions?.length ?? 0) > 0));
export const reportsAgain = (s: Services, c: Read): boolean => reportsLater(liveState(s, c), c);
