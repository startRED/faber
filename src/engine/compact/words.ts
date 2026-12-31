// What an agent is told about its own context: how full it is, a compaction or a fresh start it asked for, and the person's words
// that go back to it afterwards. A summary keeps what the model judged worth keeping, which is where an early rule of the
// person gets lost.
import { charCount, lastChars, takeChars, trim } from '../../lib/text.ts';

const quoted = (text: string): string => text.replaceAll('\n', '\n> ');

export const contextSize = (context: { readonly used: number; readonly window: number } | undefined): string =>
  context && context.window > 0
    ? `Your context holds ${context.used} of ${context.window} tokens (${Math.min(100, Math.floor((context.used * 100) / context.window))}%).`
    : 'Your context size is not known yet: the CLI reports it after a response, so ask again after your next step.';

export const compactPlanned = (next: boolean): string => {
  const after = next
    ? 'What you passed as `next` is sent to you word for word once it ended, and you continue from it.'
    : 'Nothing is sent to you after it: the conversation waits for the person.';
  return `Compaction is scheduled: Faber compacts this conversation the moment you end your current turn. End your turn now with at most one short sentence, and start no other work. ${after}`;
};
export const compactedText = (next: string): string => `The conversation was compacted. Continue: ${next}`;
/** The CLI did not confirm it. */
export const compactFailedText = (next: string): string => `Faber could not confirm that the conversation was compacted. Continue: ${next}`;
export const CLEAR_PLANNED =
  "A fresh context is scheduled: Faber ends this session the moment you end your current turn, and your next turn starts a new one with the person's requests and your `next`. End your turn now with at most one short sentence, and start no other work.";

/** The most characters of the person's own words a fresh context carries; the newest come first when they are more. */
const MAX_REQUESTS = 6000;
/** The first turn of a fresh context: the person's requests, oldest first and word for word, and the agent's handoff note. */
export const clearedText = (requests: readonly string[], next: string): string => {
  const kept: string[] = [];
  let room = MAX_REQUESTS;
  for (const request of requests.toReversed()) {
    const size = charCount(request);
    if (size > room) {
      if (kept.length === 0) kept.push(`${takeChars(request, room)}…`);
      break;
    }
    room -= size;
    kept.push(request);
  }
  const said = kept.length === 0 ? '' : `The person's requests in this conversation, word for word, oldest first:\n\n${kept.toReversed().join('\n\n---\n\n')}\n\n`;
  return `Faber started your context fresh: nothing said earlier in this conversation is in it any more, though the person still sees it all. ${said}Your handoff note: ${next}`;
};

/** The most characters of the person's earlier words that go back after a compaction: about 400 tokens, once. */
const MAX_PIN = 1500;
/** Of which the first request, the goal the rest refine, may take this much. */
const MAX_GOAL = 700;
/** A request cut to what fits once quoted: its characters, the quote marks a new line brings, and the blank line after it. */
const fitted = (text: string, room: number): { readonly used: number; readonly kept: string; readonly cut: boolean } => {
  let used = 4;
  let kept = '';
  for (const c of text) {
    const cost = c === '\n' ? 3 : 1;
    if (used + cost > room) return { used, kept: `${kept}…`, cut: true };
    used += cost;
    kept += c;
  }
  return { used, kept, cut: false };
};
/** What goes ahead of the first message after a compaction. Undefined when nothing was asked before it. */
export const pinnedText = (all: readonly string[]): string | undefined => {
  const [first, ...rest] = all.map(trim).filter((request) => request !== '');
  if (first === undefined) return undefined;
  const goal = fitted(first, MAX_GOAL);
  let room = Math.max(0, MAX_PIN - goal.used);
  const later: string[] = [];
  for (const request of rest.toReversed()) {
    if (request === first) continue;
    const { used, kept, cut } = fitted(request, room);
    if (cut) {
      if (later.length === 0 && room > 100) later.push(kept);
      break;
    }
    room -= used;
    later.push(kept);
  }
  const newest = later.length === 0 ? '' : `\n\nThe newest earlier requests, oldest first:\n\n${later.toReversed().map((request) => `> ${quoted(request)}`).join('\n\n')}`;
  // They are named as this conversation's and not the person's: in one an agent started they are its brief.
  return (
    'Your context was just compacted. So that the summary loses nothing that was asked, the requests this conversation received follow again, word for word, for reference only: ' +
    `work that is already done stays done, and what to answer now is the message after them.\n\nThe first request in this conversation:\n\n> ${quoted(goal.kept)}${newest}\n\n---`
  );
};

/** Its start and its end: what a person added last matters as much as what they began with. */
const headTail = (text: string, max: number): string => {
  if (charCount(text) <= max) return text;
  const head = Math.floor((max - 1) / 2);
  return `${takeChars(text, head)}…${lastChars(text, max - 1 - head)}`;
};
/** Said in the middle of a turn: no message of the person is coming to bring the request back. */
export const recallText = (request: string): string | undefined =>
  trim(request) === ''
    ? undefined
    : `Your context was just compacted while you worked. The request you are working on, word for word:\n\n> ${quoted(headTail(trim(request), MAX_PIN))}\n\n` +
      'This note is not a new request: go on with the work, keep the person told in the language of that request, and do not answer this note.';
