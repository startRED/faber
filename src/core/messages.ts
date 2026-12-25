// The messages of a conversation, shared until one changes.
//
// A conversation can hold thousands of messages and tens of thousands of tool results. A copy of the list copies one
// reference per message, and a change moves only that one to a new object, so whoever kept the old list can tell which
// messages changed by comparing references (the store's records). In TypeScript the list is a plain array; this is the one
// operation arrays lack.
import type { Message } from '../shared/model.ts';

/** Changes only the messages `wanted` picks, each on a copy; the others stay the same objects. */
export function change(messages: Message[], wanted: (m: Message) => boolean, mutate: (m: Message) => void): void {
  messages.forEach((message, at) => {
    if (!wanted(message)) return;
    const next = structuredClone(message);
    mutate(next);
    messages[at] = next;
  });
}
