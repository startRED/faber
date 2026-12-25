// "Continue in another project": a fresh conversation there gets only the summary the person wrote or approved, and a link to
// the message it came from. Nothing else of the source goes along: not its words, its files nor its session.
import type { LeafFactory } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';

const MAX_SUMMARY = 4_000;

export const projectSummary: LeafFactory<'turns'> = (s) => ({
  handlers: {
    async continue_project_summary({ sourceId, sourceMessage, projectId, summary, choice }) {
      const text = summary.trim();
      if (text === '' || Buffer.byteLength(text) > MAX_SUMMARY || text.startsWith('/')) throw new Fail('error.session.refused');
      const source = await s.conversations.open(sourceId);
      const { temporary, area, projectId: from, messages } = source;
      if (temporary || area !== 'project' || from === undefined || from === projectId || !messages.some((m) => m.id === sourceMessage && m.status !== 'streaming')) {
        throw new Fail('error.session.refused');
      }
      await s.projects.folder(projectId);
      if (s.projects.paused(projectId)) throw new Fail('reason.project.paused');
      const { id } = s.conversations.create({ area: 'project', projectId, summaryOrigin: { conversationId: sourceId, messageId: sourceMessage } });
      try {
        return await s.turns.send({ conversationId: id, area: 'project', projectId, text, images: [], files: [], choice });
      } catch (e) {
        await s.conversations.remove(id).catch(() => s.log('a conversation that never started was not removed'));
        throw e;
      }
    },
  },
});
