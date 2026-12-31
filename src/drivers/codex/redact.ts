// Keeps a conversation's command token out of everything it shows. A token cut between two pieces of text is held back until
// the next piece says whether it was one.
import type { EngineEvent, EventSink, Part } from '../contract.ts';
import { isObject } from '../json.ts';

const GONE = '[redacted]';

const redactValue = (value: unknown, token: string): unknown => {
  if (typeof value === 'string') return value.replaceAll(token, GONE);
  if (Array.isArray(value)) return value.map((one) => redactValue(one, token));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key.replaceAll(token, GONE), redactValue(one, token)]));
};
const redactPart = (part: Part, token: string): Part => (part.type === 'image' ? part : (redactValue(part, token) as Part));

/** Text that arrives in pieces: what is safe to show now. The rest waits in the buffer. */
class Held {
  private waiting = '';
  private readonly token: string;
  constructor(token: string) {
    this.token = token;
  }
  add(delta: string): string {
    const safe = (this.waiting + delta).replaceAll(this.token, GONE);
    let keep = Math.max(0, safe.length - this.token.length);
    while (keep < safe.length && !this.token.startsWith(safe.slice(keep))) keep += 1;
    this.waiting = safe.slice(keep);
    return safe.slice(0, keep);
  }
  rest(): string {
    const words = this.waiting;
    this.waiting = '';
    return words;
  }
}

export const redactSink = (sink: EventSink, token: string): EventSink => {
  const text = new Held(token);
  const thinking = new Held(token);
  const pieces = new Map<string, Held>();
  const held = (id: string): Held => {
    const found = pieces.get(id) ?? new Held(token);
    pieces.set(id, found);
    return found;
  };
  /** What was held for `id` when it ended. */
  const last = (id: string): string => {
    const words = pieces.get(id)?.rest() ?? '';
    pieces.delete(id);
    return words;
  };
  const clean = (words: string): string => words.replaceAll(token, GONE);

  const background = (event: Extract<EngineEvent, { type: 'background' }>): void => {
    const { update } = event;
    if (update.kind === 'start') return sink({ type: 'background', update: { ...update, command: clean(update.command) } });
    if (update.kind === 'end') {
      const words = last(update.id);
      if (words !== '') {
        sink({ type: 'background', update: { kind: 'output', id: update.id, text: words, capture: 'delta', sourceTruncated: false } });
      }
      return sink(event);
    }
    if (update.capture === 'terminal') {
      pieces.delete(update.id);
      return sink({ type: 'background', update: { ...update, text: clean(update.text) } });
    }
    const whole = update.capture !== 'delta' || update.sourceTruncated;
    if (whole) pieces.delete(update.id);
    const safe = held(update.id).add(update.text);
    if (whole || safe !== '') sink({ type: 'background', update: { ...update, text: safe } });
  };
  const flush = (): void => {
    const words = text.rest();
    if (words !== '') sink({ type: 'text', text: words });
    const thoughts = thinking.rest();
    if (thoughts !== '') sink({ type: 'thinking', text: thoughts });
  };

  return (event) => {
    switch (event.type) {
      case 'tool':
      case 'browseCall':
      case 'conversationCall':
      case 'verifyCall':
      case 'mapCall':
      case 'faberCall':
      case 'toolboxCall':
      case 'progressCall':
      case 'teamCall':
      case 'helperCall':
      case 'reviewCall':
      case 'permission':
      case 'parked':
        return sink({ ...event, input: redactValue(event.input, token) });
      case 'native':
        return sink({ ...event, payload: redactValue(event.payload, token) });
      case 'text': {
        const safe = text.add(event.text);
        return safe === '' ? undefined : sink({ type: 'text', text: safe });
      }
      case 'thinking': {
        const safe = thinking.add(event.text);
        return safe === '' ? undefined : sink({ type: 'thinking', text: safe });
      }
      case 'background':
        return background(event);
      case 'error':
        if (event.fatal) flush();
        return sink({ ...event, message: clean(event.message) });
      case 'toolResult':
        return sink({ ...event, text: clean(event.text), parts: event.parts.map((part) => redactPart(part, token)) });
      case 'app': {
        const result = event.result === undefined ? {} : { result: redactValue(event.result, token) };
        return sink({ ...event, uri: clean(event.uri), ...result });
      }
      case 'helperDone': {
        const words = last(`child:${event.id}`);
        if (words !== '') sink({ type: 'childWords', parent: event.id, text: words });
        return sink({ ...event, text: clean(event.text) });
      }
      case 'childWords': {
        const safe = held(`child:${event.parent}`).add(event.text);
        return safe === '' ? undefined : sink({ ...event, text: safe });
      }
      case 'break':
      case 'done':
      case 'writerExit':
        flush();
        return sink(event);
      // Listed, not a catch-all: a new event says here whether it can carry the token.
      case 'mcpServers':
      case 'startReport':
      case 'writers':
      case 'cursor':
      case 'commands':
      case 'started':
      case 'turnStarted':
      case 'unsent':
      case 'ownTurn':
      case 'nativeGoalHoldCleared':
      case 'compactFinished':
      case 'settled':
      case 'mainIdle':
      case 'toolDetached':
      case 'permissionWithdrawn':
      case 'quota':
      case 'signals':
      case 'cacheWarm':
      case 'context':
      case 'compacted':
      case 'contextParts':
      case 'injected':
      case 'steerFailed':
      case 'capabilities':
      case 'ready':
      case 'reason':
        return sink(event);
      default: {
        const unlisted: never = event;
        return unlisted;
      }
    }
  };
};
