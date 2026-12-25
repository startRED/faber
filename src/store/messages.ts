// Who may change a message, and when. A long conversation's earlier messages lie in files that are written once, and a save
// writes again only the files whose messages changed. It can tell a changed message by its place in memory alone: comparing
// a hundred megabytes at every step is what the files were made to avoid. So a message that settled is frozen, and changing
// it in place throws instead of leaving the old words on the disk without a sign.
//
// The rule for whoever changes a conversation: change a message only on what `editable` answers, taken fresh each time and
// not kept across a save. One still changing (the last two, or one that streams) comes back as it is; a settled one is
// replaced by a copy. A conversation made from another's messages takes them through `share`.
import { revision } from '../lib/ids.ts';
import { keepingUnknown } from '../shared/codec/codec.ts';
import { decode, encode } from '../shared/codec/json.ts';
import { message } from '../shared/codec/model.ts';
import type { Conversation, Message } from '../shared/model.ts';

/** The newest messages stay in the main file: they are the ones still changing. */
export const KEPT = 2;

/** Old replies could reuse a call id. Pages belong to that id, so only rename inline steps, identically on every read. */
export const distinctSteps = (m: Message): Message => {
  const tools = m.tools;
  if (!tools || tools.length < 2) return m;
  const ids = new Set(tools.map((tool) => tool.id));
  if (ids.size === tools.length) return m;
  const used = new Set(tools.filter((tool) => tool.detail || tool.transcript).map((tool) => tool.id));
  const prefix = revision(m.id);
  let next = 0;
  for (const tool of tools) {
    if (tool.detail || tool.transcript) continue;
    if (used.has(tool.id)) {
      do {
        tool.id = `legacy-${prefix}-${++next}`;
      } while (ids.has(tool.id));
      ids.add(tool.id);
    }
    used.add(tool.id);
  }
  return m;
};

const freeze = (value: unknown): void => {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const inner of Object.values(value)) freeze(inner);
};
const messageCodec = keepingUnknown(message);
/** A copy through the text a file would hold: a property by property copy forgets how a step's numbers were spelled. */
const copy = (m: Message): Message => decode(messageCodec, encode(messageCodec, m));

/** Freezes every message that no longer changes. One frozen before costs a look. */
export const settle = (messages: readonly Message[]): void => {
  for (let i = 0; i < messages.length - KEPT; i++) if (messages[i]!.status !== 'streaming') freeze(messages[i]);
};
/** The same messages for a second conversation: from now on, whoever changes one gets a copy of its own. */
export const share = (messages: readonly Message[]): Message[] => {
  messages.forEach(freeze);
  return [...messages];
};
export const settled = (m: Message): boolean => Object.isFrozen(m);

/** Message number `index`, free to change: a settled one is replaced in the conversation by a copy of its own. */
export const editable = (c: Conversation, index: number): Message => {
  const message = c.messages[index];
  if (!message) throw new RangeError(`no message ${index}`);
  if (!settled(message)) return message;
  return (c.messages[index] = copy(message));
};
