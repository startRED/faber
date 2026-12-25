import { setImmediate } from 'node:timers/promises';

/** The longest time `work` kept the main loop to itself, in milliseconds of processor time: other programs of a busy computer
 * do not count. Windows counts it in steps of 16. */
export async function longestHold(work: () => Promise<unknown>): Promise<number> {
  const spent = (): number => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  };
  let done = false;
  let last = spent();
  const running = work().finally(() => void (done = true));
  running.catch(() => {});
  let longest = 0;
  while (!done) {
    await setImmediate();
    const now = spent();
    longest = Math.max(longest, now - last);
    last = now;
  }
  await running;
  return longest;
}
