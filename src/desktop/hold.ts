// Waiting for another process while this one stands still: the end of the Windows session leaves no turn of the loop.
export const runs = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** Holds this thread until `alive` says no, at most `withinMs`. */
export function goneWithin(alive: () => boolean, withinMs: number): boolean {
  const nap = new Int32Array(new SharedArrayBuffer(4));
  const until = performance.now() + withinMs;
  while (alive()) {
    if (performance.now() >= until) return false;
    Atomics.wait(nap, 0, 0, 10);
  }
  return true;
}
