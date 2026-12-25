// Waiting that ends when the run is stopped.
import type { Clock } from '../../lib/clock.ts';

/** The run was stopped: nothing after the wait happens. */
export class Stopped extends Error {
  constructor() {
    super('the checks were stopped');
  }
}

/** The work's own end, or `Stopped` as soon as `stop` fires; the work itself goes on unheard. */
export function until<T>(work: Promise<T>, stop: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    const over = (): void => fail(new Stopped());
    if (stop.aborted) over();
    else stop.addEventListener('abort', over, { once: true });
    work.then(done, fail).finally(() => stop.removeEventListener('abort', over));
  });
}

/** `ms` from now, or `Stopped`. No timer is left behind. */
export function pause(clock: Clock, ms: number, stop: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    if (stop.aborted) return fail(new Stopped());
    const over = (): void => {
      cancel();
      fail(new Stopped());
    };
    const cancel = clock.after(ms, () => {
      stop.removeEventListener('abort', over);
      done();
    });
    stop.addEventListener('abort', over, { once: true });
  });
}
