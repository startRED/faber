import { createEffect, createSignal, onCleanup, untrack } from 'solid-js';
import { api } from './api.ts';

/** `reply` is the one that was at work at the press; `answered`, that the engine took the request. */
type Stop = { answered: boolean; reply?: string };
const [stops, setStops] = createSignal<ReadonlyMap<string, Stop>>(new Map());
let atWork: (id: string) => string | undefined = () => undefined;

const put = (id: string, stop?: Stop) => setStops((held) => {
  const next = new Map(held);
  if (stop) next.set(id, stop); else next.delete(id);
  return next;
});

/** Stop was pressed and the reply is not over yet: every Stop button reads "Stopping…". */
export const stopping = (id?: string) => !!id && stops().has(id);

/** The screen says which reply keeps a conversation at work. The engine answers Stop at once and the CLI ends the turn
 * later, so "Stopping…" holds until that reply is no longer the one at work: over, gone or followed by a new one. */
export function followStops(replyAtWork: (id: string) => string | undefined) {
  atWork = replyAtWork;
  createEffect(() => {
    for (const [id, stop] of stops()) if (stop.answered && replyAtWork(id) !== stop.reply) put(id);
  });
  onCleanup(() => { atWork = () => undefined; setStops(new Map()); });
}

/** Stops a conversation's run; a refusal is for the caller to show. */
export async function stopRun(id: string): Promise<void> {
  if (stops().has(id)) return;
  const reply = untrack(() => atWork(id));
  put(id, { answered: false, reply });
  try {
    await api.interrupt(id);
  } catch (error) {
    put(id);
    throw error;
  }
  put(id, reply === undefined ? undefined : { answered: true, reply });
}
