// The thread of the history: it reads and hashes whole projects, so none of it runs on the engine's loop. One call at a time.
import { parentPort, workerData } from 'node:worker_threads';
import { History } from '../../projects/rewind.ts';
import { asFail } from '../../projects/rewind/budget.ts';
import { Fail } from '../../shared/failure.ts';
import type { Asked } from '../../projects/rewind/names.ts';
import { historyCalls, movedWith, type HistoryCalls } from './calls.ts';

export interface Opening {
  readonly data: string;
  readonly at: number;
}
export type ToHistory =
  | { readonly type: 'call'; readonly id: number; readonly name: keyof HistoryCalls; readonly args: readonly unknown[] }
  | { readonly type: 'close' }
  /** Git's answer, or why there is none. */
  | { readonly type: 'names'; readonly id: number; readonly names: Uint8Array }
  | { readonly type: 'names'; readonly id: number; readonly key: string };
export type FromHistory =
  | { readonly type: 'opened'; readonly key?: string }
  | { readonly type: 'answer'; readonly id: number; readonly ok?: unknown; readonly key?: string; readonly detail?: string }
  | { readonly type: 'list'; readonly id: number; readonly asked: Asked; readonly withinMs: number };

if (parentPort) {
  const port = parentPort;
  const say = (message: FromHistory, moved: ArrayBuffer[] = []): void => port.postMessage(message, moved);
  const listings = new Map<number, PromiseWithResolvers<Uint8Array>>();
  let lastListing = 0;
  // Git runs where every other program of the engine does.
  const names = (asked: Asked, withinMs: number): Promise<Uint8Array> => {
    const listing = Promise.withResolvers<Uint8Array>();
    listings.set(++lastListing, listing);
    say({ type: 'list', id: lastListing, asked, withinMs });
    return listing.promise;
  };
  const { data, at } = workerData as Opening;
  const opening = History.open(data, at, names);
  const ready = opening.then(historyCalls);
  opening.then(() => say({ type: 'opened' }), (error: unknown) => say({ type: 'opened', key: asFail(error).key }));

  let last: Promise<void> = ready.then(() => {}, () => {});
  port.on('message', (message: ToHistory) => {
    if (message.type === 'names') {
      const listing = listings.get(message.id);
      listings.delete(message.id);
      if ('names' in message) listing?.resolve(message.names);
      else listing?.reject(new Fail(message.key));
      return;
    }
    last = last.then(async () => {
      if (message.type === 'close') {
        await opening.then((history) => history.close(), () => {});
        process.exit(0);
      }
      const { id, name, args } = message;
      try {
        const call = (await ready)[name] as (...args: readonly unknown[]) => unknown;
        const ok = await call(...args);
        say({ type: 'answer', id, ok }, movedWith([ok]));
      } catch (error) {
        const { key, detail } = asFail(error);
        say({ type: 'answer', id, key, ...(detail !== undefined && { detail }) });
      }
    });
  });
}
