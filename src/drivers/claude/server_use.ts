// When the agent first spoke and when it used the person's own tool servers: what tells them from its commands.
import { at, list, str } from '../json.ts';
import type { Since } from '../tool_servers.ts';
import { PREFIX } from './faber_server.ts';

/** A server that was just used keeps what it has in memory for the next message. */
const KEPT_MS = 10 * 60_000;
/** The CLI may give the call to the server a moment before Faber reads of it. */
const HEARD_LATE_MS = 1_000;

export class ServerUse {
  #spoke: number | undefined;
  #called: number | undefined;
  #last: number | undefined;

  observe(msg: unknown, now: number): void {
    const type = at(msg, 'type');
    if (type !== 'assistant' && type !== 'stream_event') return;
    this.#spoke ??= now;
    if (type !== 'assistant' || !list(at(msg, 'message', 'content')).some(callsServer)) return;
    this.#called ??= now - HEARD_LATE_MS;
    this.#last = now;
  }
  /** The same when only the files matter, where a server that was just used is at rest too. */
  forFiles(now: number): Since {
    return { now, spoke: this.#spoke, called: this.#called, forFiles: true };
  }
  /** What tells the servers from work now. Undefined while one counts as work itself. */
  since(now: number): Since | undefined {
    return this.#last !== undefined && now - this.#last < KEPT_MS ? undefined : { now, spoke: this.#spoke, called: this.#called };
  }
}
/** Faber's own tools need no process. */
const callsServer = (part: unknown): boolean => {
  const name = at(part, 'type') === 'tool_use' ? str(at(part, 'name')) : undefined;
  return name !== undefined && name.startsWith('mcp__') && !name.startsWith(PREFIX);
};
