// What the engine asks of the history, on the history's own thread (`thread.ts`). Everything that crosses is text or plain data.
import { keepingUnknown, list } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { message as messageCodec } from '../../shared/codec/model.ts';
import { rewindSavedConversation as savedCodec } from '../../shared/codec/projects.ts';
import { Fail } from '../../shared/failure.ts';
import type { Message, RewindCursor, RewindPoint } from '../../shared/model.ts';
import type { RewindRedoRequest, RewindRequest, RewindResult, RewindSavedConversation } from '../../shared/projects.ts';
import type { CaptureAsked, Conversing, History, Owned, Restored, Sealing } from '../../projects/rewind.ts';
import { asFail } from '../../projects/rewind/budget.ts';

/** What a later Faber wrote in them comes back with an undo or a redo too. */
const message = keepingUnknown(messageCodec);
const rewindSavedConversation = keepingUnknown(savedCodec);

/**
 * A conversation on its way between the threads. As text: a copied object would lose how its numbers were spelled. Message by
 * message, so that the engine's loop can rest between two, and as bytes that move (`movedWith`): copying a long conversation
 * at once would hold the loop. So one hand-over serves one call.
 */
export interface Handed {
  /** All but the messages. */
  readonly rest: string;
  readonly messages: readonly Uint8Array<ArrayBuffer>[];
}
/** The way back. The first `kept` messages are those that were handed over. */
export interface Back extends Handed {
  readonly kept: number;
}
export interface Done {
  readonly result: RewindResult;
  /** Null: the conversation stays as it is until the recovery finishes. */
  readonly conversation: Back | null;
}
export interface ScanAsked {
  readonly root: string;
  readonly at: number;
  /** Who wrote in the folder's conversations since their points. */
  readonly writers: readonly (readonly [conversation: string, writers: readonly string[]])[];
  readonly cursors: readonly { readonly conversation: string; readonly turn: string; readonly cursor: RewindCursor; readonly thread: string | undefined }[];
}
export interface Scanned {
  /** The points that were open. */
  readonly open: readonly Owned[];
  /** What the turns left was read: `publish` makes it true, once the engine knows that nothing wrote meanwhile. */
  readonly ready: boolean;
  readonly failed?: string;
}

export const restOf = (saved: RewindSavedConversation): string => encode(rewindSavedConversation, { ...saved, messages: [] });
const [toBytes, toText] = [new TextEncoder(), new TextDecoder('utf-8', { ignoreBOM: true })];
export const messageBytes = (one: Message): Uint8Array<ArrayBuffer> => toBytes.encode(encode(message, one));
export const messageFrom = (bytes: Uint8Array): Message => decode(message, toText.decode(bytes));
/** The memory that goes to the other thread with these values instead of being copied. */
export const movedWith = (values: readonly unknown[]): ArrayBuffer[] =>
  values.flatMap((value) => {
    const { conversation, messages } = (value ?? {}) as { readonly conversation?: Partial<Back> | null; readonly messages?: unknown };
    // A preview has `messages` too, and there it is how many.
    const handed = conversation?.messages ?? messages;
    return Array.isArray(handed) ? (handed as Handed['messages']).map((bytes) => bytes.buffer) : [];
  });
export const restFrom = (text: string): RewindSavedConversation => decode(rewindSavedConversation, text);

const messagesText = list(message);
const handedOver = (id: string, { rest, messages }: Handed): Conversing => ({ id, saved: { ...restFrom(rest), messages: decode(messagesText, `[${messages.map((bytes) => toText.decode(bytes)).join(',')}]`) } });
const back = (before: Conversing, after: RewindSavedConversation): Back => {
  const [had, has] = [before.saved.messages, after.messages];
  let kept = 0;
  while (kept < has.length && has[kept] === had[kept]) kept++;
  return { rest: restOf(after), kept, messages: has.slice(kept).map(messageBytes) };
};
const unsaved = (info: RewindPoint): RewindPoint => ({ ...info, sealed: false, coverage: { ...info.coverage, unavailable: true, incomplete: true } });

export const historyCalls = (history: History) => {
  let scanned: { readonly sealing: Sealing; readonly open: readonly Owned[] } | null = null;
  /** A message that was copied or whose point was replaced shows no other turn's changes. */
  const reviewed = (conversation: string, id: string, point: string): void => {
    if (!history.reviewMatches(conversation, id, point)) throw new Fail('error.rewind.unavailable');
  };
  const done = (before: Conversing, { result, conversation }: Restored): Done => ({ result, conversation: conversation && back(before, conversation) });
  return {
    capture({ rest, ...asked }: Omit<CaptureAsked, 'saved'> & { readonly rest: string }): Promise<RewindPoint> {
      const { sessions, tentative, choice, plan, context, summary } = restFrom(rest);
      return history.capture({ ...asked, saved: { sessions, tentative, choice, plan, context, summary } });
    },
    prime: (root: string): Promise<void> => history.prime(root),
    /** Removes nothing itself: a closing may be between its `scan` and its `publish`. */
    unprime: (root: string): void => history.unprime(root),
    async scan({ root, at, writers, cursors }: ScanAsked): Promise<Scanned> {
      scanned = null;
      const open = history.openIn(root);
      try {
        if (open.length === 0) {
          // A capture that failed leaves something to tidy up too.
          await history.cleanupKnown(at);
          return { open, ready: false };
        }
        for (const { conversation, turn, cursor, thread } of cursors) history.turnCursor(conversation, turn, cursor, thread);
        for (const [conversation, names] of writers) history.recordWriters(conversation, names);
        scanned = { sealing: await history.scanSeal(root), open };
        return { open, ready: true };
      } catch (error) {
        return { open, ready: false, failed: asFail(error).key };
      }
    },
    /** Answers the points as they are now, saved or not. */
    async publish(at: number): Promise<{ readonly points: readonly Owned[]; readonly failed?: string }> {
      const now = scanned;
      scanned = null;
      if (!now) return { points: [], failed: 'error.rewind.unavailable' };
      const failed = await history.seal(now.sealing, at).then(() => undefined, (error: unknown) => asFail(error).key);
      const points = now.open.map(([conversation, info]): Owned => [conversation, history.list(conversation).find((point) => point.id === info.id) ?? unsaved(info)]);
      return { points, ...(failed !== undefined && { failed }) };
    },
    list: (conversation: string) => history.list(conversation),
    missing: (markers: readonly RewindPoint[]) => markers.some((marker) => history.missing(marker)),
    pointRoot: (conversation: string, id: string) => history.pointRoot(conversation, id),
    redoRoot: (id: string) => history.redoRoot(id),
    preview: (request: RewindRequest) => history.previewRestore(request),
    /** Whether anything of the conversation could be undone: without it, nobody has to hand its messages over. */
    restored: (conversation: string) => [...history.journals.values()].some((journal) => journal.conversation === conversation),
    redos: (id: string, handed: Handed, at: number) => history.redos(handedOver(id, handed), at),
    redoPreview: (request: RewindRedoRequest, handed: Handed, at: number) => history.previewRedo(request, handedOver(request.conversationId, handed), at),
    async restore(request: RewindRequest, handed: Handed, at: number): Promise<Done> {
      const before = handedOver(request.conversationId, handed);
      return done(before, await history.restore(request, before, at));
    },
    async redo(request: RewindRedoRequest, handed: Handed, at: number): Promise<Done> {
      const before = handedOver(request.conversationId, handed);
      return done(before, await history.redo(request, before, at));
    },
    review(conversation: string, id: string, point: string, offset: number) {
      reviewed(conversation, id, point);
      return history.review(conversation, id, offset);
    },
    reviewPatch(conversation: string, id: string, point: string, path: string, offset: number) {
      reviewed(conversation, id, point);
      return history.reviewPatch(conversation, id, path, offset);
    },
    acknowledge: (id: string) => history.acknowledge(id),
    recoveries: () => history.recoveryConversations().map((conversation) => ({ conversation, journals: history.pending(conversation).map((journal) => ({ id: journal.id, root: history.redoRoot(journal.id) })) })),
    pending: (conversation: string) => history.recoveryFor(conversation),
    lostFolder: (conversation: string) => history.lostFolder(conversation),
    setApart: (conversation: string) => history.setApart(conversation),
    async recover(id: string, handed: Handed, at: number): Promise<{ readonly conversation: Back | null; readonly mixed: boolean }> {
      const before = handedOver(id, handed);
      const { conversation, mixed } = await history.recoverConversation(before, at);
      return { conversation: conversation && back(before, conversation), mixed };
    },
    broken: () => history.brokenRoots(),
    brokenFor: () => history.brokenFor(),
    damagedFor: () => history.damagedFor(),
    putDamagedApart: () => history.putDamagedApart(),
    readAgain: () => history.readAgain(),
    cleanupRoots: () => history.cleanupRoots(),
    cleanupProject: (root: string) => history.cleanupProject(root),
  };
};
export type HistoryCalls = ReturnType<typeof historyCalls>;
