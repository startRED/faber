// Whether a turn runs and whether it was told to stop. A CLI has five seconds to answer an interrupt.
// contract-request: `TurnWatch` belongs to src/core/proc.ts (engine-core/src/proc.rs).

/** The time as a driver reads it: `now` only ever goes forward, `unix` is the clock on the wall. Both in milliseconds. */
export interface Clock {
  now(): number;
  unix(): number;
}
export const INTERRUPT_WAIT = 5_000;

export class TurnWatch {
  #running = false;
  #deadline: number | undefined;

  begin(): void {
    this.#running = true;
  }
  interrupt(now: number): void {
    this.#deadline ??= now + INTERRUPT_WAIT;
  }
  finish(): void {
    this.#running = false;
    this.#deadline = undefined;
  }
  get stopping(): boolean {
    return this.#deadline !== undefined;
  }
  get active(): boolean {
    return this.#running || this.stopping;
  }
  /** When a turn told to stop has run out of time. */
  get deadline(): number | undefined {
    return this.#deadline;
  }
}
