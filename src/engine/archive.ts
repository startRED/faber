// Archiving a conversation: the person, or the conversation's own agent once its work is done, puts it away. A turn that
// runs goes on, but Keep going ends, and what Faber queued by itself goes. Writing to it brings it back by itself.
import type { Services } from '../contract/ports.ts';
import type { Message } from '../shared/model.ts';

/** Brings it back, without saving: as new as a message, so that Faber does not put it away again for the week it was quiet,
 * nor for the pull request that ended. Answers how to undo it, for a save that fails. */
export function reopen(s: Services, id: string): (() => void) | undefined {
  const record = s.conversations.get(id);
  const { archivedAt, updatedAt } = record ?? {};
  if (!record || archivedAt === undefined || updatedAt === undefined) return undefined;
  const followed = record.messages.findLast((m) => m.follow !== undefined);
  const keep = (kept: boolean | undefined): void => {
    if (followed) s.conversations.message(id, followed.id, (m: Message) => {
      if (!m.follow) return;
      const { kept: _, ...card } = m.follow;
      m.follow = kept === undefined ? card : { ...card, kept };
    });
  };
  const was = followed?.follow?.kept;
  s.conversations.edit(id, 'conversations', (c) => {
    delete c.archivedAt;
    c.updatedAt = s.clock.now();
  });
  keep(true);
  return () => {
    s.conversations.edit(id, 'conversations', (c) => Object.assign(c, { archivedAt, updatedAt }));
    keep(was);
  };
}
/** Archives or brings back. Wired by the lane of turns as `conversations.archive` and the person's `archive` command. */
export async function setArchived(s: Services, id: string, on: boolean): Promise<void> {
  const record = await s.conversations.open(id);
  if (on === (record.archivedAt !== undefined)) return;
  if (!on) reopen(s, id);
  else s.conversations.edit(id, 'conversations', (c) => {
    c.archivedAt = s.clock.now();
    delete c.waitingOn;
    delete c.pinnedAt;
  });
  // What Faber queued by itself (a report, a question, Keep going) never wakes an archived conversation.
  if (on) s.conversations.edit(id, 'turns', (c) => void (c.queued && (c.queued = c.queued.filter((q) => q.sending || !q.wake))));
  await s.conversations.saved(id);
  if (on) {
    s.checks.stop(id);
    s.turns.showQueue(id);
    s.waits.off(id);
  }
  s.news.say('listed', { conversation: id });
}
