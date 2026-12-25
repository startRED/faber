// The system's names of hosts. Loading Node's `dns`, which every connection to a name does too, reads every network card of
// the PC the first time a process does it: 250 to 900 ms on one with a few VPNs, all on the loop that asked. The second time
// costs nothing, in any thread of the process, so a worker goes first.
import { background } from './background.ts';

/** A worker that does not answer in this time is not waited for: the request then pays for the first time itself. */
const WAIT_MS = 5_000;

let opened: Promise<void> | undefined;
/** To wait for before the first use of a host's name. */
export const namesReady = (open: () => Promise<void> = () => background('index').run('openNames')): Promise<void> =>
  (opened ??= new Promise((done) => {
    const late = setTimeout(done, WAIT_MS);
    const over = (): void => {
      clearTimeout(late);
      done();
    };
    open().then(over, over);
  }));
