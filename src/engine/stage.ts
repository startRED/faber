// One notice when a leading agent's job ends: a project conversation that started others ends its run on a closing box that is
// done or asks the person, once none of its members still works. It goes the way "Keep going" says it stopped. A member stays
// silent: the leader reports.
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { asks } from '../core/conversation_state.ts';
import type { RunningItem } from '../shared/model.ts';
import { endKind } from './turns/running.ts';

/** Why its ended run tells the person. Null for a member, or when "Keep going" already told why it stopped on this reply. */
const reasonOf = (c: Read): string | null => {
  const reply = c.messages.at(-1);
  if (reply?.role !== 'assistant' || reply.halt !== undefined || c.startedBy !== undefined || !reply.wrapUp) return null;
  if (reply.wrapUp.done) return 'reason.keepGoing.stage';
  return asks(reply.wrapUp) ? 'reason.keepGoing.decision' : null;
};
export const stages = (s: Services): void => {
  let before: readonly RunningItem[] = [];
  /** The reply each leader told about. */
  const told = new Map<string, string>();
  const tell = (id: string, items: readonly RunningItem[]): void => {
    const c = s.conversations.get(id);
    const reply = c?.messages.at(-1);
    if (!c || !reply || c.stopped || told.get(id) === reply.id) return;
    const [end, why] = [endKind(c), reasonOf(c)];
    if (end === null || end === 'failed' || why === null) return;
    // One still at work tells the leader when it stops, and the leader's next box is told then.
    if (items.some((item) => s.conversations.get(item.conversationId)?.startedBy === id)) return;
    if (![...s.conversations.loaded()].some((one) => one.startedBy === id) && !s.conversations.listed().some((row) => row.startedBy === id)) return;
    told.set(id, reply.id);
    s.tell({ type: 'halted', conversationId: id, title: c.title, why, vendor: reply.vendor ?? null });
  };
  s.news.on('running', ({ items }) => {
    const left = before.filter((old) => !items.some((item) => item.conversationId === old.conversationId));
    before = items;
    for (const { conversationId } of left) tell(conversationId, items);
  });
  s.news.on('gone', ({ conversation, removed }) => void (removed && told.delete(conversation)));
};
