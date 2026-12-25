// The system's names of hosts. Loading Node's `dns`, which every connection to a name does too, reads every network card of
// the PC the first time a process does it: 250 to 900 ms on one with a few VPNs, all on the loop that asked. The second time
// costs nothing, in any thread of the process, so a worker goes first.
import { Worker } from 'node:worker_threads';

/** A worker that does not answer in this time is not waited for: the request then pays for the first time itself. */
const WAIT_MS = 5_000;

let opened: Promise<void> | undefined;
/** In a thread of its own, which ends with it: the one of src/worker/jobs.ts loads far more. */
const inThread = (): Promise<void> => new Promise((done, fail) => void new Worker("require('node:dns')", { eval: true }).once('error', fail).once('exit', () => done()));
/** To wait for before the first use of a host's name. */
export const namesReady = (open: () => Promise<void> = async () => void (await import('node:dns'))): Promise<void> =>
  (opened ??= new Promise((done) => {
    const late = setTimeout(done, WAIT_MS);
    const over = (): void => {
      clearTimeout(late);
      done();
    };
    open().then(over, over);
  }));
