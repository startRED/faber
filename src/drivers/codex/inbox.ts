// What the server's loop reads: lines from Codex, commands from the engine and the ends of Faber's own commands, in the order
// they came. While the process ends, commands wait for the drain.
import { dropCommand as dropSession } from '../runner.ts';
import { refuseOpen } from './commands.ts';
import type { ServerCommand } from './commands.ts';
import type { CommandOutput } from './runner.ts';
import type { Clock } from './service.ts';

/** First in, first out, without moving what is left on every read. */
class Line<T> {
  private items: (T | undefined)[] = [];
  private head = 0;
  get size(): number {
    return this.items.length - this.head;
  }
  get first(): T | undefined {
    return this.items[this.head];
  }
  push(item: T): void {
    this.items.push(item);
  }
  shift(): T | undefined {
    const item = this.items[this.head];
    if (item === undefined) return undefined;
    this.items[this.head] = undefined;
    this.head += 1;
    if (this.head > 512 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return item;
  }
}

export type WireEvent =
  | { readonly kind: 'tree'; readonly key: number; readonly done: () => void }
  | { readonly kind: 'line'; readonly line: string; readonly release?: (() => void) | undefined }
  | { readonly kind: 'exit' }
  | { readonly kind: 'commandDone'; readonly key: number; readonly request: unknown; readonly output: CommandOutput };
export type InboxEvent = WireEvent | { readonly kind: 'command'; readonly command: ServerCommand };

/** A command nobody will act on: whoever waits for its answer hears that none comes. */
export const dropCommand = (command: ServerCommand): void => {
  if (command.kind === 'session') dropSession(command.command);
};

export class Inbox {
  private readonly wire = new Line<{ readonly at: number; readonly event: WireEvent }>();
  private readonly commands = new Line<{ readonly at: number; readonly command: ServerCommand }>();
  private count = 0;
  private wake: () => void = () => {};
  private readonly clock: Clock;
  closed = false;
  constructor(clock: Clock) {
    this.clock = clock;
  }

  hear(event: WireEvent): void {
    if (this.closed) {
      if (event.kind === 'tree') event.done();
      return;
    }
    this.wire.push({ at: this.count++, event });
    this.wake();
  }
  tell(command: ServerCommand): void {
    if (this.closed) {
      // The caller can be in the middle of its own change, which the sink would enter again.
      if (command.kind === 'open') queueMicrotask(() => refuseOpen(command.open, 'error.driverStopped'));
      else dropCommand(command);
      return;
    }
    this.commands.push({ at: this.count++, command });
    this.wake();
  }
  get waitingCommands(): number {
    return this.commands.size;
  }

  take(holdCommands: boolean): InboxEvent | undefined {
    const [event, command] = [this.wire.first, holdCommands ? undefined : this.commands.first];
    if (command && (!event || command.at < event.at)) {
      this.commands.shift();
      return { kind: 'command', command: command.command };
    }
    this.wire.shift();
    if (event?.event.kind === 'line') event.event.release?.();
    return event?.event;
  }
  /** Until something arrives, or `ms` passed. */
  async wait(ms?: number): Promise<void> {
    let cancel = (): void => {};
    await new Promise<void>((resolve) => {
      this.wake = resolve;
      if (ms !== undefined) cancel = this.clock.after(ms, resolve);
    });
    cancel();
    this.wake = () => {};
  }
  /** Nothing is read from now on. Conversations still in the queue hear `message`. */
  close(message: string): void {
    this.closed = true;
    while (this.wire.size) {
      const event = this.take(true);
      if (event?.kind === 'tree') event.done();
    }
    for (let one = this.commands.shift(); one; one = this.commands.shift()) {
      if (one.command.kind === 'open') refuseOpen(one.command.open, message);
      else dropCommand(one.command);
    }
  }
}
