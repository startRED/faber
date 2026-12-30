// The engine's side of the history's thread, and how a conversation crosses to it.
import { Worker } from 'node:worker_threads';
import { threadOptions } from '../../lib/compiled.ts';
import { asFail } from '../../projects/rewind/budget.ts';
import type { Names } from '../../projects/rewind/names.ts';
import { Fail } from '../../shared/failure.ts';
import type { Message } from '../../shared/model.ts';
import type { RewindSavedConversation } from '../../shared/projects.ts';
import { paced } from '../../store/pace.ts';
import type { Read } from '../../contract/state.ts';
import { type Back, type Handed, type HistoryCalls, messageBytes, messageFrom, movedWith, restFrom, restOf } from './calls.ts';
import type { FromHistory, Opening, ToHistory } from './thread.ts';

type Answer<N extends keyof HistoryCalls> = Awaited<ReturnType<HistoryCalls[N]>>;
export interface HistoryThread {
  /** Throws a `Fail`. Calls run one after another. */
  call<N extends keyof HistoryCalls>(name: N, ...args: Parameters<HistoryCalls[N]>): Promise<Answer<N>>;
  /** After what was asked already. */
  close(): Promise<void>;
}
export interface HistoryOptions {
  readonly data: string;
  readonly at: number;
  readonly names: Names;
  /** The thread died: what it was doing has failed, and nothing more can be asked of it. */
  readonly lost: () => void;
}
export type OpenHistory = (options: HistoryOptions) => Promise<HistoryThread>;

const broken = (): Fail => new Fail('error.rewind.storage');

/** Throws when the history cannot be read. */
export const openHistory: OpenHistory = async ({ data, at, names, lost }) => {
  const worker = new Worker(new URL('./thread.ts', import.meta.url), { ...threadOptions(), workerData: { data, at } satisfies Opening });
  const ask = (message: ToHistory, moved: ArrayBuffer[] = []): void => worker.postMessage(message, moved);
  const waiting = new Map<number, PromiseWithResolvers<never>>();
  const opened = Promise.withResolvers<void>();
  const gone = Promise.withResolvers<void>();
  let last = 0;
  let over = false;
  /** It serves, and nobody asked it to end. */
  let serving = false;
  const end = (): void => {
    if (over) return;
    over = true;
    opened.reject(broken());
    for (const { reject } of waiting.values()) reject(broken());
    waiting.clear();
    gone.resolve();
    if (serving) lost();
  };
  worker.on('error', end);
  worker.on('exit', end);
  worker.on('message', (message: FromHistory) => {
    switch (message.type) {
      case 'opened':
        if (message.key === undefined) opened.resolve();
        else opened.reject(new Fail(message.key));
        return;
      case 'answer': {
        const call = waiting.get(message.id);
        waiting.delete(message.id);
        if (waiting.size === 0 && serving) worker.unref();
        if (message.key === undefined) call?.resolve(message.ok as never);
        else call?.reject(new Fail(message.key, message.detail));
        return;
      }
      case 'list': {
        const { id } = message;
        names(message.asked, message.withinMs).then((listed) => ask({ type: 'names', id, names: listed }), (error: unknown) => ask({ type: 'names', id, key: asFail(error).key }));
      }
    }
  });
  const close = async (): Promise<void> => {
    if (over) return;
    serving = false;
    worker.ref();
    ask({ type: 'close' });
    await gone.promise;
  };
  try {
    await opened.promise;
  } catch (error) {
    await close();
    throw error;
  }
  serving = true;
  worker.unref();
  return {
    call(name, ...args) {
      if (over) return Promise.reject(broken());
      const answer = Promise.withResolvers<never>();
      waiting.set(++last, answer);
      // Held only while it works, so a restore under way is never cut by the process ending.
      worker.ref();
      ask({ type: 'call', id: last, name, args }, movedWith(args));
      return answer.promise;
    },
    close,
  };
};

/** The parts of a conversation that can go back. Grants, spend and publication are deliberately left out. */
const partsOf = (c: Read): Omit<RewindSavedConversation, 'messages'> => ({
  piece_values: [...(c.pieceValues ?? [])], sessions: c.sessions, tentative: c.tentative ?? {}, choice: c.choice ?? null, plan: c.plan ?? null, context: c.context ?? null,
  summary: c.rewindSummary ?? null, queued: [...(c.queued ?? [])], ...(c.rewindNative && { native: c.rewindNative }),
});
/** What a point keeps of the conversation: no message, picture or attachment. */
export const bindingsOf = (c: Read): string => restOf({ ...partsOf(c), messages: [], piece_values: [], queued: [] });
export const handOver = async (c: Read): Promise<Handed> => {
  const rest = paced();
  const parts = restOf({ ...partsOf(c), messages: [] });
  const [now, messages]: [readonly Readonly<Message>[], Uint8Array<ArrayBuffer>[]] = [c.messages.slice(), []];
  for (const one of now) {
    await rest();
    messages.push(messageBytes(one as Message));
  }
  return { rest: parts, messages };
};
/** `before`: the messages that were handed over. */
export const takeBack = async ({ rest, kept, messages }: Back, before: readonly Message[]): Promise<RewindSavedConversation> => {
  const pause = paced();
  const all = before.slice(0, kept);
  for (const one of messages) {
    await pause();
    all.push(messageFrom(one));
  }
  return { ...restFrom(rest), messages: all };
};
