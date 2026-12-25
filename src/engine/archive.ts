// Archiving a conversation: the person, or the conversation's own agent once its work is done, puts it away. A turn that
// runs goes on, but Keep going ends, and what Faber queued by itself goes. Writing to it brings it back by itself.
import type { Services } from '../contract/ports.ts';
import type { Message } from '../shared/model.ts';

/** Archives or brings back. Wired by the lane of turns as `conversations.archive` and the person's `archive` command. */
export async function setArchived(s: Services, id: string, on: boolean): Promise<void> {
  const record = await s.conversations.open(id);
  if (on === (record.archivedAt !== undefined)) return;
  const now = s.clock.now();
  const followed = on ? undefined : record.messages.findLast((m) => m.follow !== undefined);
  s.conversations.edit(id, 'conversations', (c) => {
    if (!on) {
      // Brought back, it is as new as a message: Faber does not put it away again for the week it was quiet, nor for the
      // pull request that ended.
      delete c.archivedAt;
      c.updatedAt = now;
      return;
    }
    c.archivedAt = now;
    delete c.waitingOn;
    delete c.pinnedAt;
  });
  // What Faber queued by itself (a report, a question, Keep going) never wakes an archived conversation.
  if (on) s.conversations.edit(id, 'turns', (c) => void (c.queued && (c.queued = c.queued.filter((q) => q.sending || !q.wake))));
  if (followed) s.conversations.message(id, followed.id, (m: Message) => void (m.follow && (m.follow = { ...m.follow, kept: true })));
  await s.conversations.saved(id);
  if (on) {
    s.checks.stop(id);
    s.turns.showQueue(id);
    s.waits.off(id);
  }
  s.news.say('listed', { conversation: id });
}
