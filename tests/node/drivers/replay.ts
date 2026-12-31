// A CLI played by a recording, or by the test itself, with the clock held still. The same rule as testkit/src/replay.rs: what
// the driver writes is compared with the next recorded input, and the recorded outputs after it are sent back.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { type DriverProcess, type ProcessIdentity, WriteError } from '../../../src/drivers/process.ts';
import type { Timers } from '../../../src/drivers/runner.ts';

// Recordings are loose JSON that the tests read and change field by field.
// biome-ignore lint/suspicious/noExplicitAny: see above
export type Loose = any;
export interface Entry {
  readonly dir: 'in' | 'out';
  readonly msg: Loose;
}
/** Where tests keep their files: beside the code, so they fill no other disk. */
export const TEMPORARY = fileURLToPath(new URL('../../../node_modules/.tmp/drivers/', import.meta.url));
export const fixtureText = (path: string): string => readFileSync(new URL(`../../fixtures/${path}`, import.meta.url), 'utf8');
export const fixture = (vendor: string, name: string): Entry[] =>
  fixtureText(`${vendor}/${name}.jsonl`)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Entry);

/** What must match between what the driver sends and what was recorded. */
const key = (msg: Loose): string => {
  if (msg.type === 'user') return `user ${JSON.stringify(msg.message.content)}`;
  if (msg.type === 'control_request') return `control_request ${msg.request.subtype}`;
  if (msg.type === 'control_response') return `control_response ${msg.response.request_id} ${msg.response.response?.behavior ?? 'ok'}`;
  return String(msg.type);
};
const registers = (msg: Loose): boolean => msg?.type === 'control_request' && msg.request_id === 'faber-hooks';

/** Lets every promise and queued callback run. Nothing in these tests waits on real time. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
};

export interface HeldClock extends Timers {
  advance(ms: number): Promise<void>;
}
export const heldClock = (): HeldClock => {
  let now = 1_000;
  const waiting = new Set<{ readonly at: number; readonly run: () => void }>();
  return {
    now: () => now,
    unix: () => 1_700_000_000_000 + now,
    after: (ms, run) => {
      const timer = { at: now + ms, run };
      waiting.add(timer);
      return () => void waiting.delete(timer);
    },
    advance: async (ms) => {
      await settle();
      const end = now + ms;
      for (;;) {
        const [next] = [...waiting].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at);
        if (!next) break;
        waiting.delete(next);
        now = Math.max(now, next.at);
        next.run();
        await settle();
      }
      now = end;
    },
  };
};

/** A process owned by nobody: the test writes its output and reads its input. */
export class FakeProcess implements DriverProcess {
  readonly #lines: ((line: string) => void)[] = [];
  readonly #exits: (() => void)[] = [];
  readonly #unread: Loose[] = [];
  readonly #readers: ((line: Loose) => void)[] = [];
  readonly #entries: Entry[] | undefined;
  #at = 0;
  #first = true;
  /** Every whole line the driver wrote. */
  readonly written: Loose[] = [];
  /** The question of a session without Faber's hook that is only asked to say when its start is over: no part of any turn. */
  greeted: Loose;
  /** Bytes that reached the wire, whole lines or not. */
  bytes = 0;
  readonly mismatches: string[] = [];
  killed = false;
  ending = { code: '0', stderr: '' };
  /** What the next writes do instead of working. */
  readonly failures: ('refuse' | 'tear')[] = [];
  refuseWords: string | undefined;
  descendants?: () => readonly ProcessIdentity[];
  working?: DriverProcess['working'];
  named?: () => Promise<void>;
  /** What `kill` answers. */
  confirms: () => boolean = () => true;

  constructor(entries?: readonly Entry[]) {
    this.#entries = entries && [...entries];
  }
  readonly stdin = {
    write: async (line: string): Promise<void> => {
      if (this.killed) throw new WriteError(false);
      const failure = this.failures.shift();
      if (failure === 'refuse' || (this.refuseWords !== undefined && line.includes(this.refuseWords))) throw new WriteError(false);
      this.bytes += line.length;
      if (failure === 'tear') throw new WriteError(true);
      if (!line.endsWith('\n') || line.indexOf('\n') !== line.length - 1) this.mismatches.push(`not one line: ${line}`);
      this.#take(JSON.parse(line));
    },
  };
  onLine(listener: (line: string) => void): void {
    this.#lines.push(listener);
  }
  onExit(listener: () => void): void {
    this.#exits.push(listener);
  }
  async kill(): Promise<boolean> {
    if (!this.killed) {
      this.killed = true;
      setImmediate(() => this.exit());
    }
    return this.confirms();
  }
  async ended(): Promise<{ code: string; stderr: string }> {
    return this.ending;
  }

  /** One line of the CLI. */
  say(...messages: readonly unknown[]): void {
    for (const message of messages) {
      const line = typeof message === 'string' ? message : JSON.stringify(message);
      for (const tell of this.#lines) tell(line);
    }
  }
  exit(): void {
    for (const tell of this.#exits.splice(0)) tell();
  }
  /** The next line the driver wrote and nobody read yet. */
  async read(): Promise<Loose> {
    return this.#unread.length > 0 ? this.#unread.shift() : new Promise((resolve) => this.#readers.push(resolve));
  }
  get unread(): number {
    return this.#unread.length;
  }
  #take(msg: Loose): void {
    if (registers(msg) && msg.request.hooks === undefined) return void (this.greeted = msg);
    this.written.push(msg);
    const reader = this.#readers.shift();
    if (reader) reader(msg);
    else this.#unread.push(msg);
    if (this.#entries) this.#replay(msg, this.#entries);
  }
  #replay(msg: Loose, entries: readonly Entry[]): void {
    const expected = entries[this.#at];
    const first = this.#first;
    this.#first = false;
    // A recording older than Faber's own hook answers its registration as the CLI does, once and only as the first line.
    if (first && registers(msg) && !registers(expected?.msg)) {
      setImmediate(() => this.say({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: {} } }));
      return;
    }
    if (expected?.dir !== 'in' || key(expected.msg) !== key(msg)) {
      this.mismatches.push(`wrote ${key(msg)}, recorded ${expected ? key(expected.msg) : 'nothing more'}`);
      return;
    }
    const next = entries.findIndex((entry, i) => i > this.#at && entry.dir === 'in');
    const out = entries.slice(this.#at + 1, next < 0 ? undefined : next);
    this.#at = next < 0 ? entries.length : next;
    // The driver numbers its own requests, so an answer goes to the number it used.
    const [recorded, live] = [expected.msg.request_id, msg.request_id];
    const heard = out.map((entry) => {
      const line = JSON.stringify(entry.msg);
      return entry.msg.type === 'control_response' && recorded !== undefined ? line.replaceAll(JSON.stringify(recorded), JSON.stringify(live)) : line;
    });
    setImmediate(() => this.say(...heard));
  }
}

/** The events of a session, waited for one by one. */
export class Heard {
  readonly all: EngineEvent[] = [];
  #read = 0;
  #wake: (() => void) | undefined;
  readonly sink = (event: EngineEvent): void => {
    this.all.push(event);
    this.#wake?.();
  };
  async next(): Promise<EngineEvent> {
    while (this.#read >= this.all.length) await new Promise<void>((resolve) => (this.#wake = resolve));
    return this.all[this.#read++] as EngineEvent;
  }
  /** Reads on until one is of this type and passes. */
  async until<T extends EngineEvent['type']>(type: T, pass: (event: Extract<EngineEvent, { type: T }>) => boolean = () => true): Promise<Extract<EngineEvent, { type: T }>> {
    for (;;) {
      const event = await this.next();
      if (event.type === type && pass(event as Extract<EngineEvent, { type: T }>)) return event as Extract<EngineEvent, { type: T }>;
    }
  }
  /** What came and was not read yet. */
  rest(): EngineEvent[] {
    const events = this.all.slice(this.#read);
    this.#read = this.all.length;
    return events;
  }
  of<T extends EngineEvent['type']>(type: T): Extract<EngineEvent, { type: T }>[] {
    return this.all.filter((event) => event.type === type) as Extract<EngineEvent, { type: T }>[];
  }
  get text(): string {
    return this.of('text')
      .map((event) => event.text)
      .join('');
  }
}
/** What a person sees: not the bookkeeping of processes. */
export const visible = (event: EngineEvent): boolean => !['writers', 'cursor', 'writerExit', 'startReport'].includes(event.type);
