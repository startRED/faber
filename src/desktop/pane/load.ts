// Going to an address in one of the browser's views.
import { setTimeout as pause } from 'node:timers/promises';

export interface Going {
  load(): Promise<unknown>;
  /** Changes when the page starts to go somewhere or asks whether it may. */
  stirs(): number;
  /** Another load came after this one, or the view closed. */
  over(): boolean;
}

/** Answers whether the load began, or no longer matters. For a moment after the person chose to stay on a page Chromium drops
 * the next load without a word (measured: 4 of 38 asked at once), so that one is asked again. Any other end comes as news. */
export async function began({ load, stirs, over }: Going, limit = 5000, step = 100): Promise<boolean> {
  for (let left = Math.ceil(limit / step); ; left -= 1) {
    const before = stirs();
    if (await load().then(() => true, () => false) || stirs() !== before || over()) return true;
    if (left <= 0) return false;
    await pause(step);
    if (stirs() !== before || over()) return true;
  }
}
