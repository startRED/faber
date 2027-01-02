// The sidebar row of a conversation and the few extra facts an agent's list needs, all taken from the saved record.
import { childLine, childState, replyStateOf, runState, savedState } from '../core/conversation_state.ts';
import { followedIn, watched } from '../core/follow.ts';
import { planCount } from '../core/model.ts';
import { tally } from '../core/results.ts';
import type { Conversation, Message, Summary } from '../shared/model.ts';
import { toWire } from '../shared/codec/json.ts';
import { indexedSummary } from '../shared/codec/store.ts';
import type { AgentSummary, ChildOnStart, IndexedSummary, ReplyIndex } from '../shared/store.ts';
import { pagePositions } from './transcript.ts';

// Raise this whenever the meaning or shape of a saved row changes, independently of the app version.
export const ROW_VERSION = 3;

/** The sidebar row. Its done card is kept whole; whether it still shows is decided when listed. */
export const summary = (c: Conversation): Summary => {
  const results = tally(c);
  const child = c.startedBy !== undefined;
  return {
    ...(c.followUps?.length ? { followUps: c.followUps } : {}),
    id: c.id,
    title: c.title,
    area: c.area,
    ...(c.projectId === undefined ? {} : { projectId: c.projectId }),
    ...(c.copy ? { branch: c.copy.branch } : {}),
    updatedAt: c.updatedAt,
    ...(c.keepGoing ? { keepGoing: true } : {}),
    ...(c.archivedAt === undefined ? {} : { archived: true }),
    ...(c.pinnedAt === undefined ? {} : { pinnedAt: c.pinnedAt }),
    ...(c.startedBy === undefined ? {} : { startedBy: c.startedBy }),
    ...(c.sideOf === undefined ? {} : { sideOf: c.sideOf }),
    ...(c.waitingOn ? { waitingOn: c.waitingOn } : {}),
    ...(child ? childFields(c) : {}),
    ...(c.ended ? { ended: c.ended } : {}),
    ...(c.messages.length ? { state: runState(c, false) } : {}),
    replyState: replyStateOf(c.messages.at(-1) ?? null),
    ...(c.plan ? { plan: planCount(c.plan) } : {}),
    ...(results.cost.turns > 0 ? { results } : {}),
    ...(c.stuck ? { stuck: true } : {}),
  };
};
const childFields = (c: Conversation): Partial<Summary> => {
  const line = childLine(c);
  return { childState: childState(c), ...(c.choice ? { childChoice: c.choice } : {}), ...(line === null ? {} : { childLine: line }) };
};

/** Where the newest reply lies, when it is one that can be read out as it is. */
export const replyIndexOf = (c: Conversation): ReplyIndex | undefined => {
  const position = c.messages.findLastIndex((m) => m.role === 'assistant');
  const reply = c.messages[position];
  if (!reply || reply.status === 'streaming' || reply.permissions?.length) return undefined;
  return { position, count: c.messages.length, id: reply.id };
};

const agentSummary = (c: Conversation): AgentSummary | null => {
  if (c.projectId === undefined) return null;
  const pages = pagePositions(c.messages);
  const latest = replyIndexOf(c);
  return { state: savedState(c), copy_path: c.copy?.path ?? null, ...(Object.keys(pages).length ? { pages } : {}), ...(latest ? { latest_reply: latest } : {}) };
};

/** What a saved team member may still do after Faber reopens; undefined for a conversation no other started. */
export const childOnStartOf = (c: Conversation): ChildOnStart | undefined => {
  if (c.startedBy === undefined) return undefined;
  const cutOff = c.messages.findLast((m: Message) => m.role === 'assistant')?.status === 'streaming';
  if (c.pendingParentReport || cutOff) return 'owesReport';
  return c.keepGoing || c.queued?.length ? 'active' : 'quiet';
};

/** The row as it is at this moment: nothing in it is shared with the conversation, which goes on changing. */
export const indexOf = (c: Conversation, temporary = c.temporary ?? false): Indexed => {
  const child = childOnStartOf(c);
  const follow = followedIn(c)?.follow;
  const index: IndexedSummary = { row: summary(c), agent: agentSummary(c), ...(child ? { child_on_start: child } : {}), message_count: c.messages.length, follows_pr: follow !== undefined && watched(follow.state) };
  return { temporary, index: toWire(indexedSummary, index) as IndexedSummary };
};
export interface Indexed {
  /** Kept beside the row: a temporary conversation is never listed. */
  temporary: boolean;
  index: IndexedSummary;
}
