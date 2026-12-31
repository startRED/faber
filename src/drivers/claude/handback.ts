// A subagent's last words, back where they belong. Newer versions of the CLI have it hand its report in through a call of its
// own, and what the agent call then answers is a note meant for the model: that the report came as a message, or that the
// agent started, also when it had already ended.
import type { EngineEvent } from '../contract.ts';
import { at, str } from '../json.ts';

const TOOL = 'SubagentHandback';
const STARTED = 'Async agent launched';

export class Handbacks {
  /** What each agent said at its end, by the call that started it. Kept: the end may be told before the call's answer. */
  readonly #said = new Map<string, string>();
  readonly #ended = new Set<string>();
  readonly #calls = new Set<string>();

  /** The same event with the report in place of a note about it; none for the call that handed it in. */
  read(event: EngineEvent): EngineEvent | undefined {
    if (event.type === 'tool' && event.name === TOOL && event.parent !== undefined) {
      const words = str(at(event.input, 'message'));
      if (words === undefined) return event;
      this.#said.set(event.parent, words);
      this.#calls.add(event.id);
      return undefined;
    }
    if (event.type === 'helperDone') {
      this.#ended.add(event.id);
      const words = this.#said.get(event.id) ?? event.text;
      this.#said.set(event.id, words);
      return { ...event, text: words };
    }
    if (event.type !== 'toolResult') return event;
    if (this.#calls.delete(event.id)) return undefined;
    const words = this.#said.get(event.id);
    const note = event.text.includes(TOOL) || (this.#ended.has(event.id) && event.text.trimStart().startsWith(STARTED));
    return words !== undefined && note ? { ...event, text: words, parts: [] } : event;
  }
}
