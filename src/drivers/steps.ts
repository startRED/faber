// How a driver asks for what it cannot do itself. A driver is a state machine written as generators: it takes one input at a
// time, yields what must happen in the world and gets the outcome back, so it reads top to bottom, touches nothing, and a
// test can play the world. `runner.ts` is the only thing that carries the steps out.
import type { Reply } from './contract.ts';

export type WriteOutcome = 'ok' | 'failed' | 'torn';
export type Step =
  /**
   * Writes one line. `giveUp`: the one waiting for it left, which ends the write (and leaves the stream torn). `within`: the
   * most milliseconds it may take, when it is less than any write gets.
   */
  | { readonly do: 'write'; readonly line: unknown; readonly giveUp?: Reply<unknown>; readonly within?: number }
  /** Ends the process and all it started; the outcome is whether that was confirmed. */
  | { readonly do: 'stop' }
  /** The code and the last words of a process that ended, waited for at most a second. */
  | { readonly do: 'ended' }
  /** The names of what it started, waited for at most a second. */
  | { readonly do: 'named' }
  /** Work of an injected part (a permission check), waited for before anything else happens. */
  | { readonly do: 'run'; readonly work: () => unknown }
  /** Work nobody waits for: its result comes back later as an input of its own. */
  | { readonly do: 'later'; readonly work: () => Promise<unknown> };
export type Steps<T = void> = Generator<Step, T, unknown>;

/** The one stream a driver writes to. A torn line poisons the whole stream, so the process is ended there and then. */
export class Wire {
  #ids = 0;
  /** The process and all it started are confirmed gone. */
  gone = false;

  freshId(): string {
    this.#ids++;
    return `faber-${this.#ids}`;
  }
  *write(line: unknown, giveUp?: Reply<unknown>, within?: number): Steps<boolean> {
    const outcome = yield { do: 'write', line, ...(giveUp && { giveUp }), ...(within !== undefined && { within }) };
    if (outcome === 'torn') yield* this.stop();
    return outcome === 'ok';
  }
  *stop(): Steps<boolean> {
    if (!this.gone) this.gone = (yield { do: 'stop' }) === true;
    return this.gone;
  }
}
