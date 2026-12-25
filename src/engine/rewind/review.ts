// What one answer changed, for its card and the Changes tab: read from the point of the message that asked for it.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { AnswerReads } from '../commits.ts';
import type { HistoryThread } from './history.ts';
import { historyThere } from './places.ts';

export const answerReads = (s: Services, history: () => Promise<HistoryThread | null>): Pick<AnswerReads, 'answerChanges' | 'answerChangePatch'> => {
  const pointOf = async (conversation: string, message: string): Promise<{ readonly now: HistoryThread; readonly point: string }> => {
    const asked = (await s.conversations.open(conversation)).messages.find((m) => m.id === message && m.role === 'user');
    if (!asked) throw new Fail('error.rewind.message');
    const now = asked.rewind && !asked.rewind.coverage.unavailable && historyThere(s.dataDir) ? await history() : null;
    if (!now || !asked.rewind) throw new Fail('error.rewind.unavailable');
    return { now, point: asked.rewind.id };
  };
  return {
    async answerChanges(conversation, message, offset) {
      const { now, point } = await pointOf(conversation, message);
      return now.call('review', conversation, message, point, offset);
    },
    async answerChangePatch(conversation, message, path, offset) {
      const { now, point } = await pointOf(conversation, message);
      return now.call('reviewPatch', conversation, message, point, path, offset);
    },
  };
};
