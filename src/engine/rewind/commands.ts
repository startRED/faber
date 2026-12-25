// What the person asks of a rewind: what can go back, what would change, and doing it. A restore has its folder to itself.
import type { HandlersOf } from '../../contract/handlers.ts';
import type { Services } from '../../contract/ports.ts';
import type { LiveConversation, Read } from '../../contract/state.ts';
import { Fail } from '../../shared/failure.ts';
import type { Message, RewindPoint } from '../../shared/model.ts';
import type { RewindPreview, RewindRequest, RewindResult, RewindSavedConversation } from '../../shared/projects.ts';
import type { Rewinding } from '../rewind.ts';
import type { Done } from './calls.ts';
import { handOver, type HistoryThread, takeBack } from './history.ts';
import { historyThere, overlap, sameFolder } from './places.ts';

const OLD_HANDLE = 'note.rewind.oldHandle';
const RECOVERY = 'note.rewind.recovery';
const emptyPreview = (coverage: Partial<RewindPreview['coverage']> = {}, recovery = false): RewindPreview => ({
  files: [], replacements: 0, recreations: 0, removals: 0, conflicts: 0, messages: 0, coverage: { saved: 0, skipped: 0, unavailable: false, incomplete: false, ...coverage }, running: [], recovery, redoExpiresAt: null, notice: OLD_HANDLE,
});
const markersOf = (messages: readonly Readonly<Message>[]): RewindPoint[] => messages.flatMap((m) => (m.rewind ? [m.rewind] : []));
const cutOf = (c: Read, message: string): number => {
  const at = c.messages.findIndex((m) => m.id === message && m.role === 'user');
  if (at < 0) throw new Fail('error.rewind.message');
  return at;
};

export const rewindCommands = (s: Services, rewind: Rewinding) => {
  const { writers, admission } = rewind;
  /** `history` when anything was ever kept here: asking never makes an empty one. */
  const existing = async (): Promise<HistoryThread | null> => (historyThere(s.dataDir) ? rewind.history() : null);
  const runningIn = (folder: string) => writers.located(() => writers.running(folder));
  /** A restore was left half done here, or may have been. */
  const unfinished = (id: string, folder: string | null): boolean => rewind.waitsFor(id, folder) !== null;
  const taken = (folder: string): boolean => [...admission].some((other) => overlap(other, folder));

  /**
   * Puts what the restore left into the conversation. The AI's own session is not cut here yet, so it starts again and hears the
   * saved messages: going on with the old one would bring back what was undone.
   */
  // contract-request: `sessions.start` cuts a Codex session at `rewindNative.before_turn`; then `native` can be kept here.
  // contract-request: `Conversations` gets a call that replaces what a restore gives back; its owner is `changes`.
  const apply = (id: string, saved: RewindSavedConversation): void => {
    s.sessions.retire(id, true);
    s.conversations.edit(id, 'changes', (record) => {
      const c = record as unknown as LiveConversation;
      c.messages = saved.messages;
      if (saved.piece_values.length > 0) c.pieceValues = saved.piece_values;
      else delete c.pieceValues;
      c.sessions = {};
      for (const name of ['tentative', 'nativeFork', 'rewindNative', 'reported', 'keepGoing', 'compacting', 'choice', 'plan', 'context', 'rewindSummary', 'queued'] as const) delete c[name];
      if (saved.choice) c.choice = saved.choice;
      if (saved.plan) c.plan = saved.plan;
      if (saved.context) c.context = saved.context;
      if (saved.summary !== null) c.rewindSummary = saved.summary;
      if (saved.queued.length > 0) c.queued = saved.queued.map(({ sending: _sending, ...queued }) => queued);
      c.rewindNotice = 'note.rewind.savedMessages';
      c.updatedAt = s.clock.now();
    });
  };
  const changed = (id: string): void => {
    writers.bump(id);
    s.news.say('listed', { conversation: id });
    s.news.say('work', { conversation: id });
  };

  /** Closes the folder to everything else, in the same step in which nobody was found writing in it. */
  const alone = async <T>(id: string, work: (now: HistoryThread, folder: string, c: Read) => Promise<T>): Promise<T> => {
    await s.conversations.open(id);
    const release = s.conversations.hold(id);
    try {
      const folder = await writers.locate(id);
      const now = await rewind.history();
      await writers.located(() => {
        const waits = rewind.waitsFor(id, folder);
        if (waits) throw waits;
        if (taken(folder)) throw new Fail('error.rewind.busy');
        if (writers.running(folder).length > 0) throw new Fail('error.rewind.running');
        if (!now) throw new Fail('error.rewind.unavailable');
        admission.add(folder);
      });
      try {
        // The others wait only if they work here: where each one does is looked at once, while the files go back.
        for (const c of s.conversations.loaded()) if (writers.place(c.id) === undefined) void writers.locate(c.id).catch(() => {});
        const c = s.conversations.get(id);
        if (!c || !now) throw new Fail('error.conversationGone');
        return await work(now, folder, c);
      } finally {
        admission.delete(folder);
        rewind.resume();
      }
    } finally {
      release();
    }
  };
  /** The conversation is on the disk before the journal is told: a cut between the two is finished at the next start. */
  const finish = async (id: string, folder: string, now: HistoryThread, { result, conversation }: Done, before: readonly Message[]): Promise<RewindResult> => {
    try {
      s.waits.off(id);
      if (!conversation) throw new Fail('error.rewind.recovery');
      apply(id, await takeBack(conversation, before));
      await s.conversations.saved(id);
      changed(id);
      await now.call('acknowledge', result.id);
      return result;
    } catch (error) {
      s.log(`a restore is not finished: ${error instanceof Fail ? error.key : String(error)}`);
      rewind.held.set(id, { roots: [folder], why: new Fail('error.rewind.recovery') });
      return { ...result, recovery: true, partial: true, notice: RECOVERY };
    }
  };
  /** The point's own folder has to be this one. A message without a point can still take the conversation back. */
  const checkPoint = async (now: HistoryThread, { conversationId, messageId, mode }: RewindRequest, folder: string): Promise<void> => {
    if (mode === 'conversation') return;
    const root = await now.call('pointRoot', conversationId, messageId);
    if (root !== undefined) await sameFolder(folder, root);
    else if (mode === 'files') throw new Fail('error.rewind.unavailable');
  };

  // ---- What a cut left ----

  const recoverOne = async (now: HistoryThread, id: string, journals: readonly { readonly id: string }[]): Promise<void> => {
    s.waits.off(id);
    const c = await s.conversations.open(id);
    const release = s.conversations.hold(id);
    try {
      const before = [...c.messages] as Message[];
      const back = await now.call('recover', id, await handOver(c));
      if (back) apply(id, await takeBack(back, before));
      await s.conversations.saved(id);
      for (const journal of journals) await now.call('acknowledge', journal.id);
      changed(id);
    } finally {
      release();
    }
  };
  type Cut = readonly { readonly id: string; readonly root: string | undefined }[];
  const rootsOf = (journals: Cut): string[] => journals.flatMap(({ root }) => root ?? []);
  /** Nothing of an earlier start may be writing in any of the folders. Nothing new starts there: they are `held`. */
  const nobodyIn = async (conversation: string, journals: Cut): Promise<void> => {
    await s.conversations.open(conversation);
    const own = await writers.locate(conversation).catch(() => null);
    const folders = [...(own === null ? [] : [own]), ...rootsOf(journals)];
    if (folders.length === 0) throw new Fail('error.rewind.recovery');
    await writers.located(() => {
      for (const folder of folders) {
        if (taken(folder)) throw new Fail('error.rewind.busy');
        if (writers.running(folder).length > 0) throw new Fail('error.rewind.running');
      }
    });
  };
  const recoverAll = async (): Promise<void> => {
    const now = await rewind.reopened();
    for (const root of await now.call('cleanupRoots')) {
      const free = await writers.located(() => !taken(root) && writers.running(root).length === 0 && admission.add(root));
      if (!free) continue;
      try {
        await now.call('cleanupProject', root);
      } finally {
        admission.delete(root);
      }
    }
    const found = await now.call('recoveries');
    // Each folder waits for its own restore alone, from the step on in which it is known which they are.
    rewind.held.clear();
    for (const { conversation, journals } of found) rewind.held.set(conversation, { roots: rootsOf(journals), why: new Fail('error.rewind.recovery') });
    rewind.recovering = false;
    for (const { conversation, journals } of found) {
      try {
        await nobodyIn(conversation, journals);
        await recoverOne(now, conversation, journals);
        rewind.held.delete(conversation);
      } catch (error) {
        const { key, detail } = error instanceof Fail ? error : { key: String(error), detail: undefined };
        s.log(`a restore that was cut is not finished: ${key}`);
        const why = key === 'error.rewind.folderChanged' ? new Fail('error.rewind.recoveryFolder', detail) : new Fail(key === 'error.rewind.running' ? key : 'error.rewind.recovery');
        rewind.held.set(conversation, { roots: rootsOf(journals), why });
      }
    }
    rewind.resume();
  };
  let last: Promise<void> = Promise.resolve();
  /** One at a time: the second finds what the first left. */
  const recover = (): Promise<void> => {
    const mine = last.then(recoverAll);
    last = mine.catch(() => {});
    return mine;
  };

  const handlers: HandlersOf<'changes'> = {
    async rewind_points({ id }) {
      const markers = markersOf((await s.conversations.open(id)).messages);
      if (markers.length === 0) return [];
      const now = await rewind.history();
      if (!now) return markers;
      const stored = new Map((await now.call('list', id)).map((point) => [point.id, point]));
      return markers.map((marker) => {
        const found = stored.get(marker.id);
        const { unavailable, incomplete } = marker.coverage;
        const { coverage } = found ?? marker;
        return { ...(found ?? marker), coverage: { ...coverage, unavailable: !found || coverage.unavailable || unavailable, incomplete: !found || coverage.incomplete || incomplete } };
      });
    },
    async rewind_redos({ id }) {
      const c = await s.conversations.open(id);
      const now = await existing();
      const infos = now && (await now.call('restored', id)) ? await now.call('redos', id, await handOver(c), s.clock.now()) : [];
      return unfinished(id, writers.about(id)) && !infos.some((info) => info.recovery) ? [{ id: '', messageId: '', mode: 'both', expiresAt: 0, recovery: true }, ...infos] : infos;
    },
    async rewind_redo_preview({ request }) {
      const c = await s.conversations.open(request.conversationId);
      const folder = await writers.locate(request.conversationId);
      if (request.id === '' && unfinished(request.conversationId, folder)) return { ...emptyPreview({ incomplete: true }, true), running: await runningIn(folder) };
      const now = await existing();
      if (!now) throw new Fail('error.rewind.unavailable');
      const preview = await now.call('redoPreview', request, await handOver(c), s.clock.now());
      const root = preview.recovery ? undefined : await now.call('redoRoot', request.id);
      if (root !== undefined) await sameFolder(folder, root);
      return { ...preview, running: await runningIn(folder), recovery: preview.recovery || unfinished(request.conversationId, folder) };
    },
    async rewind_recover({ id }) {
      await s.conversations.open(id);
      await recover();
      const waits = rewind.waitsFor(id, await writers.locate(id).catch(() => writers.about(id)));
      if (waits) throw waits;
    },
    async rewind_preview({ request }) {
      const { conversationId: id, messageId, mode } = request;
      const c = await s.conversations.open(id);
      const cut = cutOf(c, messageId);
      const [files, messages] = [mode !== 'conversation', mode === 'files' ? 0 : c.messages.length - cut];
      const markers = markersOf(c.messages.slice(cut));
      const folder = await writers.locate(id);
      const now = await existing();
      if (!now && !messages) throw new Fail('error.rewind.unavailable');
      if (now) await checkPoint(now, request, folder);
      const asked = now ? await now.call('preview', request).catch((error: unknown) => {
        if (files) throw error;
        return emptyPreview();
      }) : emptyPreview({ unavailable: files, incomplete: files });
      const preview: RewindPreview = { ...asked, running: await runningIn(folder), messages, recovery: asked.recovery || unfinished(id, folder), notice: OLD_HANDLE };
      if (!files || !(markers.some((marker) => marker.coverage.unavailable) || (now && (await now.call('missing', markers))))) return preview;
      return { ...preview, coverage: { ...preview.coverage, incomplete: true, unavailable: true }, files: preview.files.map((file) => ({ ...file, conflict: true })), conflicts: preview.files.length };
    },
    rewind_restore: ({ request }) =>
      alone(request.conversationId, async (now, folder, c) => {
        await checkPoint(now, request, folder);
        const before = [...c.messages] as Message[];
        return finish(request.conversationId, folder, now, await now.call('restore', request, await handOver(c), s.clock.now()), before);
      }),
    rewind_redo: ({ request }) =>
      alone(request.conversationId, async (now, folder, c) => {
        const root = await now.call('redoRoot', request.id);
        if (root !== undefined) await sameFolder(folder, root);
        const before = [...c.messages] as Message[];
        return finish(request.conversationId, folder, now, await now.call('redo', request, await handOver(c), s.clock.now()), before);
      }),
  };
  return { handlers, recover };
};
