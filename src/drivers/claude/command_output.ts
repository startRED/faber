// Reads the output of the commands left running, when the CLI says something about one, and stops them when asked. A read
// nobody answers is given up after a while: it must not keep a leaving session open.
import type { Delivery, EventSink, Reply } from '../contract.ts';
import { at, str } from '../json.ts';
import type { Steps, Wire } from '../steps.ts';
import type { Clock } from '../turn_watch.ts';
import { Commands, MAX_COMMANDS } from './commands.ts';
import { controlRequest } from './input.ts';

export const COMMAND_OUTPUT_WAIT = 5_000;

interface Read {
  readonly task: string;
  /** The task has ended, so what comes back is all of its output. */
  readonly terminal: boolean;
  /** The task moved while this read was out: read once more, for its end when true. */
  next?: boolean;
  readonly until: number;
}

export class CommandOutput {
  readonly #commands = new Commands();
  readonly #reads = new Map<string, Read>();
  readonly #stops = new Map<string, Reply<Delivery>>();
  readonly #wire: Wire;
  readonly #emit: EventSink;
  readonly #clock: Clock;

  constructor(wire: Wire, emit: EventSink, clock: Clock) {
    this.#wire = wire;
    this.#emit = emit;
    this.#clock = clock;
  }

  get reading(): boolean {
    return this.#reads.size > 0;
  }
  get deadline(): number | undefined {
    return this.#reads.size > 0 ? Math.min(...[...this.#reads.values()].map((read) => read.until)) : undefined;
  }
  endTurn(): void {
    this.#commands.endTurn();
  }

  *observe(msg: unknown): Steps {
    const known = this.#commands.readEvent(msg);
    const news = this.#commands.observe(msg);
    if (news) this.#emit({ type: 'background', update: news });
    const task = known ?? this.#commands.readEvent(msg);
    if (task === undefined) return;
    // Only a recognized end removes its task.
    const terminal = !this.#commands.has(task);
    const out = [...this.#reads.values()].find((read) => read.task === task);
    if (out) out.next = terminal;
    else if (this.#reads.size < MAX_COMMANDS) yield* this.#read(task, terminal);
  }
  *#read(task: string, terminal: boolean): Steps<boolean> {
    const id = this.#wire.freshId();
    const written = yield* this.#wire.write(controlRequest(id, { subtype: 'get_task_output', task_id: task }));
    if (written) this.#reads.set(id, { task, terminal, until: this.#clock.now() + COMMAND_OUTPUT_WAIT });
    return written;
  }

  /** Takes the answer to a read or a stop; false when the line answers something else. */
  *answer(response: unknown): Steps<boolean> {
    const id = str(at(response, 'request_id')) ?? '';
    const ok = at(response, 'subtype') === 'success';
    const read = this.#reads.get(id);
    if (read) {
      this.#reads.delete(id);
      const output = str(at(response, 'response', 'output'));
      if (ok && output !== undefined) {
        const capture = read.terminal ? 'terminal' : 'snapshot';
        const sourceTruncated = at(response, 'response', 'truncated') === true;
        this.#emit({ type: 'background', update: { kind: 'output', id: read.task, text: output, capture, sourceTruncated } });
      }
      if (read.next !== undefined) yield* this.#read(read.task, read.next);
      return true;
    }
    const ack = this.#stops.get(id);
    this.#stops.delete(id);
    ack?.send(ok ? 'delivered' : 'writeFailed');
    return ack !== undefined;
  }
  *expire(now: number): Steps {
    const late = [...this.#reads].filter(([, read]) => read.until <= now);
    for (const [id] of late) this.#reads.delete(id);
    for (const [, { task, next }] of late) if (next !== undefined && !(yield* this.#read(task, next))) return;
  }

  *stop(task: string, ack: Reply<Delivery>): Steps {
    if (!this.#commands.has(task)) return ack.send('unknown');
    for (const [id, waiting] of this.#stops) if (waiting.closed) this.#stops.delete(id);
    if (this.#stops.size >= MAX_COMMANDS) return ack.send('writeFailed');
    const id = this.#wire.freshId();
    if (yield* this.#wire.write(controlRequest(id, { subtype: 'stop_task', task_id: task }))) this.#stops.set(id, ack);
    else ack.send('writeFailed');
  }
  /** The session ended: nobody will answer what is still out. */
  drop(): void {
    for (const ack of this.#stops.values()) ack.drop();
    this.#stops.clear();
  }
}
