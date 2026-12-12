import { createEffect, onCleanup, untrack } from 'solid-js';
import { motion, windowHidden } from './appearance.ts';

// The quiet life of empty and waiting screens (docs/design/looks.md, "Motion": empty states are the expressive tier). It runs
// only at full motion and only while the window is shown: reduced motion and none render none of it, and a hidden or
// minimized window has no timer left running.

/** True while idle life may run. */
export const idleLife = (): boolean => motion() === 'full' && !windowHidden();

/**
 * Runs `run` every `ms` while the window is shown. The timer does not exist while the window is hidden or minimized, and it
 * is made again when the window comes back, which runs `run` once at once because the time moved on while nobody looked.
 */
export function everyWhileShown(ms: number, run: () => void): void {
  let wasHidden = false;
  createEffect(() => {
    if (windowHidden()) {
      wasHidden = true;
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      untrack(run);
    }
    const timer = setInterval(run, ms);
    onCleanup(() => clearInterval(timer));
  });
}
