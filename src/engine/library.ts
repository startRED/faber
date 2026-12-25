// What is read from finished conversations and kept beside them: search, results, versions, pieces, groups, export.
import { tally, project } from '../core/results.ts';
import { detect as piecesOf, saveValue } from '../core/pieces.ts';
import { list as visualsOf } from '../projects/visual.ts';
import { find as findMentions } from '../projects/mention.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import type { Search } from '../store/search.ts';
import type { TranscriptStore } from '../store/transcript.ts';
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

// contract-request: `Store` needs `search` (query, promptHistory); `conversations.search` answers too little for the screen.
const searchOf = (s: Services): Search => (s.store as unknown as { readonly search: Search }).search;

// contract-request: `Store.transcripts` (readPage).
const transcriptsOf = (s: Services): TranscriptStore => (s.store as unknown as { readonly archive: { readonly transcripts: TranscriptStore } }).archive.transcripts;

/** The step `callId` of the conversation, if it has it. */
const callOf = async (s: Services, id: string, callId: string) => (await found(s, id))?.messages.flatMap((m) => m.tools ?? []).find((t) => t.id === callId);

/** The record, or null when it is gone or cannot be read. */
const found = (s: Services, id: string): Promise<Read | null> =>
  s.conversations.open(id).catch((e: unknown) => {
    if (e instanceof Fail) return null;
    throw e;
  });

/** The last advertised commands: the conversation's own, else what any loaded one was told last. No CLI is started. */
// contract-request: a list of the engine's own, kept by `sessions`, for a new conversation after the others left memory.
function commandsOf(s: Services, id: string | null | undefined, vendor: Vendor | null | undefined): AgentCommand[] {
  const own = id == null ? undefined : s.conversations.get(id);
  const latest = new Map<Vendor, Read>();
  for (const c of s.conversations.loaded()) {
    for (const v of VENDORS) if (c.commands?.[v]?.length && c.updatedAt >= (latest.get(v)?.updatedAt ?? 0)) latest.set(v, c);
  }
  return VENDORS.filter((v) => vendor == null || v === vendor).flatMap((v) =>
    (own?.commands?.[v] ?? latest.get(v)?.commands?.[v] ?? []).map((command) => ({ ...command, vendor: v })),
  );
}

export const library: LeafFactory<'library'> = (s) => {
  const listing = latestOnly(false);
  const searching = latestOnly(true);
  const reads = promptReads();
  const archive = autoArchive(s);

  const savePieceValue = async (id: string, messageId: string, block: number, value: unknown): Promise<void> => {
    const record = await s.conversations.open(id);
    const previous = record.pieceValues;
    const draft = { ...record } as unknown as Conversation;
    const why = saveValue(draft, messageId, block, value);
    if (why) throw new Fail(why);
    const put = (values: Conversation['pieceValues']): void => {
      s.conversations.edit(id, 'library', (c) => {
        if (values === undefined) delete c.pieceValues;
        else c.pieceValues = values;
      });
    };
    put(draft.pieceValues);
    try {
      await s.conversations.saved(id);
    } catch (e) {
      put(previous);
      throw e;
    }
  };

  return {
    // The words of every conversation are read once, in the background; until then the answers say they are not all there.
    async start() {
      void (searchOf(s) as Search | undefined)?.start();
      archive.start();
    },
    // contract-request: `pulls` calls `autoArchive(s).finished(id)` through its `archiveFinished`.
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
        const entries = await transcriptsOf(s).readPage(id, callId, page);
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
      search_messages: ({ query, area }) => searching({ ready: true, hits: [] }, (signal) => searchOf(s).query(query, area, signal)),
      async prompt_history({ requestId, cancel, conversationId, area, projectId }) {
        if (cancel === true) {
          reads.cancel(requestId);
          return [];
        }
        const signal = reads.start(requestId);
        if (!signal) return [];
        try {
          return await searchOf(s).promptHistory(conversationId ?? undefined, area, projectId ?? undefined, signal);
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
      save_piece_value: ({ id, messageId, block, value }) => savePieceValue(id, messageId, block, value),
      commands: ({ id, vendor }) => commandsOf(s, id, vendor),
      mentions: ({ id, projectId, query }) =>
        listing([], async () => {
          const c = id == null ? undefined : s.conversations.get(id);
          const path = c ? folderOf(s, c) : s.store.projects.now().find((p) => p.id === projectId)?.path;
          const root = await checked(path);
          if (root === undefined) return [];
          return findMentions(root, s.git.missing() ? null : s.git, query).catch(() => []);
        }),
    },
  };
};
