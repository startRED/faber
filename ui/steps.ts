// Endless animations that move in steps, moved by one timer. The browser wakes the screen on every frame of the monitor for as
// long as an animation runs, also between two steps that look the same: at 240 Hz the ring beside a conversation at work, which
// has 13 steps a second, took 18% of a processor core for as long as any AI worked (measured 2026-12-31; 4% with this).
// The styles stay the ones that say what moves and when: each of these animations is held, and shown only at the steps it has.

/** One step of the ring that says "at work", the one most often on screen: all rings turn in the same frame. */
export const STEP_MS = 75;
/** Nothing is looked at sooner while every one of them is paused by the styles (a hidden window, a game in front). */
const PAUSED_MS = 1000;

interface Stepped {
  readonly animation: CSSAnimation;
  readonly from: number;
  /** How long its shortest step lasts. */
  readonly every: number;
  shown: number;
}

/** How long the shortest visible step of a stepped animation lasts, or undefined for one that does not move in steps. */
export function stepOf(frames: readonly ComputedKeyframe[], duration: number): number | undefined {
  let shortest = Infinity;
  for (const [i, { easing, computedOffset, offset: _, composite: __, ...look }] of frames.slice(0, -1).entries()) {
    const steps = Number(/^steps\((\d+)/.exec(easing)?.[1]);
    if (!steps) return undefined;
    const { computedOffset: end, easing: ___, offset: ____, composite: _____, ...next } = frames[i + 1]!;
    if (JSON.stringify(look) !== JSON.stringify(next)) shortest = Math.min(shortest, ((end - computedOffset) * duration) / steps);
  }
  return Number.isFinite(shortest) && shortest > 0 ? shortest : undefined;
}

const moving = new Set<Stepped>();
let timer: ReturnType<typeof setTimeout> | undefined;

const pausedByStyle = ({ effect }: CSSAnimation): boolean => {
  const { target, pseudoElement } = effect as KeyframeEffect;
  return !target || getComputedStyle(target, pseudoElement).animationPlayState.includes('paused');
};

function move(): void {
  timer = undefined;
  // Every style is read before the first is changed, so the page is laid out once.
  const due: Stepped[] = [];
  let live = false;
  const now = Math.floor(performance.now() / STEP_MS) * STEP_MS;
  for (const one of moving) {
    if (one.animation.playState === 'idle') moving.delete(one);
    else if (!pausedByStyle(one.animation)) {
      live = true;
      if (Math.floor((now - one.from) / one.every) !== one.shown) due.push(one);
    }
  }
  for (const one of due) {
    one.shown = Math.floor((now - one.from) / one.every);
    // Just past the edge of the step, never on it.
    one.animation.currentTime = one.shown * one.every + 1;
  }
  if (moving.size > 0) timer = setTimeout(move, live ? STEP_MS - (performance.now() % STEP_MS) : PAUSED_MS);
}

/** Holds each endless stepped animation as it starts, from here on. */
export function moveInSteps(root: Document = document): void {
  root.addEventListener('animationstart', ({ target, animationName, pseudoElement }) => {
    for (const animation of (target as Element).getAnimations({ subtree: pseudoElement !== '' })) {
      const effect = animation.effect as KeyframeEffect | null;
      if (!(animation instanceof CSSAnimation) || animation.animationName !== animationName || effect?.target !== target || (effect.pseudoElement ?? '') !== pseudoElement) continue;
      const { iterations, duration, delay } = effect.getComputedTiming();
      const every = iterations === Infinity && !delay ? stepOf(effect.getKeyframes(), Number(duration)) : undefined;
      if (every === undefined) continue;
      animation.pause();
      moving.add({ animation, from: Math.floor(performance.now() / STEP_MS) * STEP_MS, every, shown: 0 });
      timer ??= setTimeout(move, STEP_MS - (performance.now() % STEP_MS));
    }
  });
}
