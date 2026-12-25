import { batch } from 'solid-js';

/** Past this long without a frame (a hidden window draws none), what waits goes anyway, so nothing is held for good. */
const LATE_MS = 100;
/** News this recent before a press means a reply is streaming. */
const STREAMING_MS = 250;

/**
 * Hands events to `deliver` once per frame, in the order they came and in one batch, so a reply streaming 30 updates a
 * second, beside the running list and the queue, repaints the screen once per frame and not once per event (W1,
 * 2026-10-31). A window that draws no frames still gets them within `LATE_MS`.
 *
 * Drawing a long reply takes longer than a frame, and a click or a letter waited for it. What a person presses while one
 * streams (`press`) has the next frame to itself, and the reply goes in the one after.
 */
export function createFrameFeed<T>(
  deliver: (event: T) => void,
  frame: (run: () => void) => number = requestAnimationFrame,
  cancel: (id: number) => void = cancelAnimationFrame,
) {
  let waiting: T[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The frame asked for, cancelled when the timer goes first, so a hidden window never piles up callbacks.
  let asked: number | undefined;
  let delivered = -Infinity;
  let pressed = false;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (asked !== undefined) cancel(asked);
    asked = undefined;
    if (!waiting.length) return;
    const events = waiting;
    waiting = [];
    batch(() => {
      for (const event of events) deliver(event);
    });
    delivered = performance.now();
  };
  const onFrame = () => {
    const yields = pressed;
    pressed = false;
    if (yields) asked = frame(onFrame);
    else flush();
  };
  return {
    push(event: T) {
      waiting.push(event);
      if (asked !== undefined) return;
      asked = frame(onFrame);
      timer = setTimeout(flush, LATE_MS);
    },
    /** The person pressed something. With no reply streaming nothing changes: what they sent is shown as soon as it is known. */
    press() {
      if (waiting.length || performance.now() - delivered < STREAMING_MS) pressed = true;
    },
    /** What waits goes now. */
    flush,
  };
}

/** Settles once the page as it is now has been drawn, and at the latest after `limit`. */
export const drawn = (limit = LATE_MS): Promise<void> => new Promise((done) => {
  if (document.hidden) return done();
  const late = setTimeout(done, limit);
  // The frame's own callbacks run before its layout and paint; a timer set from one runs after them.
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(late); done(); }));
});
