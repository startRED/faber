// What is read from finished conversations and kept beside them: search, results, versions, pieces, groups, export.
import { tally, project } from '../core/results.ts';
import { detect as piecesOf, saveValue } from '../core/pieces.ts';
import { list as visualsOf } from '../projects/visual.ts';
import { find as findMentions } from '../projects/mention.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import type { Search } from '../store/search.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { Fail } from '../shared/failure.ts';
import type { AgentCommand, Conversation, Vendor } from '../shared/model.ts';
import { groupsPart } from './groups.ts';
import { autoArchive } from './auto_archive.ts';
import { partsOf } from './parts.ts';
import { pickUpPart } from './pick_up.ts';
import { exportPart } from './library/export.ts';
import { requestDeliveries } from './library/deliveries.ts';
import { checked, folderOf } from './library/folder.ts';
import { latestOnly, promptReads } from './library/latest.ts';
import { versionsOf } from './versions.ts';

const VENDORS: readonly Vendor[] = ['claude', 'codex', 'gemini', 'local'];

/** The step `callId` of the conversation, if it has it. */
const callOf = async (s: Services, id: string, callId: string) => (await found(s, id))?.messages.flatMap((m) => m.tools ?? []).find((t) => t.id === callId);

/** The record, or null when it is gone or cannot be read. */
const found = (s: Services, id: string): Promise<Read | null> =>
  s.conversations.open(id).catch((e: unknown) => {
    if (e instanceof Fail) return null;
    throw e;
  });

/** The last advertised commands: the conversation's own, else what any session of that AI said last. No CLI is started. */
function commandsOf(s: Services, id: string | null | undefined, vendor: Vendor | null | undefined): AgentCommand[] {
  const own = id == null ? undefined : s.conversations.get(id);
  return VENDORS.filter((v) => vendor == null || v === vendor).flatMap((v) =>
    (own?.commands?.[v] ?? s.sessions.advertised.get(v) ?? []).map((command) => ({ ...command, vendor: v })),
  );
}

export const library: LeafFactory<'library'> = (s) => {
  const listing = latestOnly(false);
  const searching = latestOnly(true);
  const reads = promptReads();
  const archive = autoArchive(s);
  const choices = keyedMutex();

  return {
    // The words of every conversation are read once, in the background; until then the answers say they are not all there.
    async start() {
      void (s.store.search as Search | undefined)?.start();
      archive.start();
    },
    async stop() {
      archive.stop();
    },
    handlers: {
      ...groupsPart(s).handlers,
      ...pickUpPart(s).handlers,
      ...exportPart(s).handlers,
      child_words: async ({ id, callId }) => (await callOf(s, id, callId))?.words ?? [],
      async child_transcript({ id, callId, page }) {
        const status = (await callOf(s, id, callId))?.transcript;
        if (!status || page >= status.pages) throw new Fail('error.messageGone');
        const entries = await s.store.archive.transcripts.readPage(id, callId, page);
        if (!entries) throw new Fail('error.store.corrupt');
        return entries;
      },
      tool_image: ({ id, call, n, pages, bytes, hash }) => partsOf(s).image(id, call, n, pages, bytes, hash),
      async show_damaged_conversation({ id }) {
        const path = await s.store.conversations.damaged(id);
        await s.shell('reveal', { path });
      },
      async remove_damaged_conversation({ id }) {
        await s.store.conversations.removeDamaged(id);
        s.news.say('listed', {});
      },
      async results({ id }) {
        const c = await found(s, id);
        const results = c && tally(c as Conversation);
        return results && results.cost.turns > 0 ? results : null;
      },
      request_deliveries: ({ id, request }) => requestDeliveries(s, id, request),
      async project_results({ projectId }) {
        const rows = s.store.conversations.list().flatMap((row) => (row.projectId === projectId && row.results ? [[row.id, row.title, row.results] as const] : []));
        return project(rows);
      },
      async search_messages({ query, area }, { outside }) {
        const found = await searching({ ready: true, hits: [] }, (signal) => s.store.search.query(query, area, signal));
        if (!outside) return found;
        // What is said beside a conversation (R654) is for the person's own search.
        const beside = new Set(s.conversations.listed().filter((row) => row.sideOf !== undefined).map((row) => row.id));
        return { ...found, hits: found.hits.filter((hit) => !beside.has(hit.conversationId)) };
      },
      async prompt_history({ requestId, cancel, conversationId, area, projectId }) {
        if (cancel === true) {
          reads.cancel(requestId);
          return [];
        }
        const signal = reads.start(requestId);
        if (!signal) return [];
        try {
          return await s.store.search.promptHistory(conversationId ?? undefined, area, projectId ?? undefined, signal);
        } finally {
          reads.finish(requestId);
        }
      },
      versions: ({ id }) => versionsOf(s, id),
      async visual_answers({ id, messageId, block }) {
        const c = await found(s, id);
        const selected = messageId == null || block == null ? undefined : { messageId, block };
        return c ? visualsOf(c.messages, selected) : [];
      },
      async visual_pieces({ id, messageId }) {
        const c = await found(s, id);
        const message = c?.messages.find((m) => m.id === messageId);
        return message ? piecesOf(message, c?.pieceValues ?? []) : [];
      },
      save_piece_value: ({ id, messageId, block, value }) => {
        const late = Promise.withResolvers<never>();
        let expired = false;
        const cancel = s.clock.after(10_000, () => {
          expired = true;
          late.reject(new Fail('error.store.write'));
        });
        const saving = choices.run(id, async () => {
          if (expired) return;
          const record = await Promise.race([s.conversations.open(id), late.promise]);
          cancel();
          if (expired) return;
          const draft = { ...record } as unknown as Conversation;
          const why = saveValue(draft, messageId, block, value);
          if (why) throw new Fail(why);
          await s.conversations.saved(id, draft.pieceValues);
        });
        return Promise.race([saving, late.promise]).finally(cancel);
      },
      commands: ({ id, vendor }) => commandsOf(s, id, vendor),
      mentions: ({ id, projectId, query }) =>
        listing([], async () => {
          const c = id == null ? undefined : s.conversations.get(id);
          const path = c ? await folderOf(s, c) : s.store.projects.now().find((p) => p.id === projectId)?.path;
          const root = await checked(s, path);
          if (root === undefined) return [];
          return findMentions(root, s.git.missing() ? null : s.git, query).catch(() => []);
        }),
    },
  };
};
