// Carries out the steps of a driver against a real process: the thin side of the pair described in `steps.ts`. Inputs wait in
// one queue and are taken one at a time, so a driver never sees two things at once.
import { named, timerName } from '../lib/slow.ts';
import type { SessionCommand } from './contract.ts';
import type { DriverProcess } from './process.ts';
import { WriteError } from './process.ts';
import type { Step, Steps, WriteOutcome } from './steps.ts';
import type { Clock } from './turn_watch.ts';

export type Input<Later> =
  | { readonly kind: 'line'; readonly line: string; readonly release?: (() => void) | undefined }
  | { readonly kind: 'exit' }
  | { readonly kind: 'tick' }
  | { readonly kind: 'command'; readonly command: SessionCommand }
  | { readonly kind: 'later'; readonly result: Later };

export interface Machine<Later> {
  start(put: (input: Input<Later>) => void): Steps;
  handle(input: Input<Later>): Steps;
  /** When the machine wants a `tick`, on the clock's `now`. */
  readonly deadline: number | undefined;
  /** Stop cannot wait behind queued output. */
  readonly stopDeadline: number | undefined;
  /** A result that came after the machine was over: whoever waits for it hears that nothing came. */
  dropLater(result: Later): void;
  /** Nothing more will be taken. */
  readonly over: boolean;
}

/** Read queued answers before declaring them late, but never let a flood postpone Stop indefinitely. */
export const MOST_BEFORE_TIMER = 500;
const WRITE_LIMIT = 30_000;
const EXIT_LIMIT = 1_000;
const systemClock: Clock = { now: () => performance.now(), unix: () => Date.now() };

/** The timers of a running driver, so a test can hold time still. */
export interface Timers extends Clock {
  after(ms: number, run: () => void): () => void;
}
export const systemTimers: Timers = {
  ...systemClock,
  after: (ms, run) => {
    const timer = setTimeout(() => named(timerName(run), run), ms);
    return () => clearTimeout(timer);
  },
};

/** Answers owed inside a command nobody will carry out: each one waiting hears that nothing came. */
export const dropCommand = (command: SessionCommand): void => {
  if (command.kind === 'apps' || command.kind === 'mcpStatus') command.reply.drop();
  else if (command.kind === 'stopBackground' || command.kind === 'answer') command.ack.drop();
  else if (command.kind === 'helperReply') command.ack?.drop();
};

export const within = <T>(work: Promise<T>, ms: number, late: T, timers: Pick<Timers, 'after'>): Promise<T> =>
  new Promise((resolve, reject) => {
    const cancel = timers.after(ms, () => resolve(late));
    work.then(resolve, reject).finally(cancel);
  });

const write = async (process: DriverProcess, step: Extract<Step, { do: 'write' }>, timers: Timers): Promise<WriteOutcome> => {
  if (step.giveUp?.closed) return 'torn';
  const written = process.stdin.write(`${JSON.stringify(step.line)}\n`).then(
    (): WriteOutcome => 'ok',
    (error: unknown): WriteOutcome => (error instanceof WriteError && !error.torn ? 'failed' : 'torn'),
  );
  const left = new Promise<WriteOutcome>((resolve) => step.giveUp?.onClosed(() => resolve('torn')));
  // Cancelled, the stream cannot be trusted even if nothing was seen to go through.
  return within(Promise.race([written, left]), Math.min(WRITE_LIMIT, step.within ?? WRITE_LIMIT), 'torn', timers);
};

/**
 * Runs a machine until it is over. The returned function hands it a command. `onCrash`: the driver itself failed; its
 * process is ended first, and the outcome says whether that was confirmed.
 */
export const run = <Later>(
  process: DriverProcess,
  machine: Machine<Later>,
  timers: Timers,
  onCrash: (error: unknown, confirmed: boolean) => void,
): ((command: SessionCommand) => void) => {
  const inbox: Input<Later>[] = [];
  let busy = true;
  let closed = false;
  let cancelTimer: (() => void) | undefined;

  const perform = (step: Step): unknown => {
    switch (step.do) {
      case 'write':
        return write(process, step, timers);
      case 'stop':
        return process.kill().catch(() => false);
      case 'ended':
        return within(process.ended(), EXIT_LIMIT, { code: 'unknown', stderr: '' }, timers);
      case 'run':
        return step.work();
      case 'later':
        void step.work().then((result) => put({ kind: 'later', result: result as Later }));
        return undefined;
    }
  };
  /** Steps with nothing to wait for go on at once, so a stream of words costs no turn of the event loop each. */
  const carryOut = async (steps: Steps): Promise<void> => {
    let next = steps.next();
    while (!next.done) {
      const outcome = perform(next.value);
      next = steps.next(outcome instanceof Promise ? await outcome : outcome);
    }
  };
  const drop = (input: Input<Later>): void => {
    if (input.kind === 'line') input.release?.();
    else if (input.kind === 'command') dropCommand(input.command);
    else if (input.kind === 'later') machine.dropLater(input.result);
  };
  const finish = (): void => {
    closed = true;
    inbox.splice(0).forEach(drop);
  };
  const crash = async (error: unknown): Promise<void> => {
    finish();
    onCrash(error, await process.kill().catch(() => false));
  };
  const drain = async (): Promise<void> => {
    cancelTimer?.();
    cancelTimer = undefined;
    let read = 0;
    while (!machine.over) {
      const due = inbox.length === 0 || read >= MOST_BEFORE_TIMER ? machine.deadline : machine.stopDeadline;
      if (due !== undefined && due <= timers.now() && inbox[0]?.kind !== 'tick' && inbox[0]?.kind !== 'exit') {
        read = 0;
        await carryOut(machine.handle({ kind: 'tick' }));
        continue;
      }
      const input = inbox.shift();
      if (!input) break;
      read = input.kind === 'tick' ? 0 : read + 1;
      if (input.kind === 'line') input.release?.();
      await carryOut(machine.handle(input));
    }
    if (machine.over) return finish();
    busy = false;
    const deadline = machine.deadline;
    if (deadline !== undefined) cancelTimer = timers.after(Math.max(0, deadline - timers.now()), () => put({ kind: 'tick' }));
  };
  const put = (input: Input<Later>): void => {
    if (closed) return drop(input);
    inbox.push(input);
    if (busy) return;
    busy = true;
    drain().catch(crash);
  };

  process.onLine((line) => {
    if (!closed) put({ kind: 'line', line, release: process.holdLine?.(line) });
  });
  process.onExit(() => put({ kind: 'exit' }));
  carryOut(machine.start(put)).then(drain).catch(crash);
  return (command) => put({ kind: 'command', command });
};
