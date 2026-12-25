// What the screen hears of a reply while it streams. The engine tells the whole message on every update, and a long reply holds
// thousands of steps, so an update of a streaming reply carries only what changed since the last one the screen heard: the
// first `toolsFrom` steps are as they were, and after them a step that did not change is only its id with `same`. Words and
// thinking only grow while it streams, so an update carries what was added and where it starts, in the UTF-16 units the
// screen counts; a text that changed before that point goes whole. A reply that stops streaming goes whole, and so does
// every reply once the screen asks for a conversation again (ui/opening.ts puts the rest back).
//
// A step that changes is a new object (src/engine/conversations.ts freezes them), so comparing one is comparing references:
// an update costs the same however much its steps hold.
import { localStatus } from '../shared/codec/engine.ts';
import { toWire } from '../shared/codec/json.ts';
import type { LocalStatus } from '../shared/engine.ts';
import type { ToolUse } from '../shared/model.ts';
import type { AppEvent, HeardMessage, SameTool } from '../shared/screen.ts';

/** Past this many streaming replies, the oldest record is dropped: its next update simply goes whole. */
export const KEPT = 64;

interface Heard {
  readonly tools: readonly (ToolUse | SameTool)[];
  readonly text: string;
  readonly thinking: string;
}
export interface Feed {
  /** The event as the screen gets it. */
  shrink(event: AppEvent): AppEvent;
  /** The screen takes a whole conversation or the whole state now: every reply goes whole once more. */
  forget(): void;
  /** How many streaming replies are remembered. */
  readonly size: number;
}

const added = (before: string | undefined, now: string): number | undefined => (before && now.startsWith(before) ? before.length : undefined);

const stepsSince = (before: Heard['tools'], now: Heard['tools']): { from: number; rest: (ToolUse | SameTool)[] } => {
  let from = 0;
  while (from < before.length && from < now.length && before[from] === now[from]) from++;
  const held = new Set(before.slice(from));
  return { from, rest: now.slice(from).map((tool) => (held.has(tool) ? { id: tool.id, same: true } : tool)) };
};

const since = (before: Heard, message: HeardMessage): HeardMessage => {
  const { from, rest } = stepsSince(before.tools, message.tools ?? []);
  const text = added(before.text, message.text);
  const thinking = message.thinking === undefined ? undefined : added(before.thinking, message.thinking);
  return {
    ...message,
    tools: rest,
    toolsFrom: from,
    ...(text === undefined ? {} : { text: message.text.slice(text), textFrom: text }),
    ...(thinking === undefined ? {} : { thinking: message.thinking?.slice(thinking) ?? '', thinkingFrom: thinking }),
  };
};

/** A reply with no steps says nothing of them, as it is on the disk. */
const plain = (event: Extract<AppEvent, { type: 'message' }>): AppEvent => {
  const { tools, ...message } = event.message;
  return tools?.length === 0 ? { ...event, message } : event;
};

export const feed = (): Feed => {
  // A Map keeps the order its keys came in.
  const heard = new Map<string, Heard>();
  return {
    shrink(event) {
      // The only single-precision numbers an event carries. The rest of an event is on the wire what it is in memory.
      if (event.type === 'localModel') return { ...event, status: toWire(localStatus, event.status) as LocalStatus };
      if (event.type !== 'message') return event;
      const { message } = event;
      if (message.status !== 'streaming') {
        heard.delete(message.id);
        return plain(event);
      }
      const before = heard.get(message.id);
      heard.set(message.id, { tools: message.tools ?? [], text: message.text, thinking: message.thinking ?? '' });
      const [oldest] = heard.keys();
      if (heard.size > KEPT && oldest !== undefined) heard.delete(oldest);
      return before ? { ...event, message: since(before, message) } : plain(event);
    },
    forget: () => heard.clear(),
    get size() {
      return heard.size;
    },
  };
};
