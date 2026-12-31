import { moveInSteps, stepOf } from '../../ui/steps.ts';
import { check, equal, ok } from './check.ts';

// A stepped animation that never ends is held and moved by one timer: a running one wakes the screen on every frame of the monitor.

let started = false;
/** One element with `animation`, and what `look` reads of it while it is on the page. */
async function moved(animation: string, frames: string, look: (el: HTMLElement) => Promise<void>): Promise<void> {
  // The page of the checks does not start as the app does.
  if (!started) moveInSteps();
  started = true;
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = `@keyframes steps-check { ${frames} } .steps-check, .steps-check-inside::before { animation: ${animation} !important; } .steps-check-inside::before { content: ''; }`;
  const el = document.body.appendChild(document.createElement('div'));
  try {
    el.className = 'steps-check';
    await look(el);
  } finally {
    el.remove();
    style.remove();
  }
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const turn = (el: HTMLElement) => getComputedStyle(el).transform;

check('steps: an endless stepped animation is held, and still goes round step by step', () => moved('steps-check 900ms steps(12) infinite', 'to { transform: rotate(360deg); }', async (el) => {
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++, await wait(20)) seen.add(turn(el));
  equal(el.getAnimations().map((a) => a.playState).join(), 'paused', 'nothing runs, so no frame of the monitor wakes the screen');
  ok(seen.size > 5, `it moved: ${[...seen].join(' ')}`);
  // Only whole steps are shown: 30 degrees each.
  for (const at of seen) if (at !== 'none') {
    const [a = 0, b = 0] = at.slice(7).split(',').map(Number);
    const degrees = (Math.atan2(b, a) * 180) / Math.PI / 30;
    ok(Math.abs(degrees - Math.round(degrees)) < 0.01, at);
  }
}));

check('steps: what the styles pause stands still, and goes on after', () => moved('steps-check 900ms steps(12) infinite', 'to { transform: rotate(360deg); }', async (el) => {
  await wait(200);
  el.style.setProperty('animation-play-state', 'paused', 'important');
  await wait(100);
  const at = turn(el);
  await wait(200);
  equal(turn(el), at);
  el.style.removeProperty('animation-play-state');
  await wait(1200);
  ok(turn(el) !== at || (await wait(150), turn(el) !== at), 'it moves again');
}));

check('steps: one on a mark drawn before an element is held too, and one that ends or glides is left alone', async () => {
  await moved('steps-check 400ms steps(4) infinite', '50% { opacity: 0.3; }', async (el) => {
    el.className = 'steps-check-inside';
    const states = () => el.getAnimations({ subtree: true }).map((a) => a.playState).join();
    // A busy computer draws its first frame late.
    for (let i = 0; i < 100 && states() !== 'paused'; i++) await wait(50);
    equal(states(), 'paused');
  });
  for (const animation of ['steps-check 5s steps(12)', 'steps-check 5s linear infinite']) {
    await moved(animation, 'to { opacity: 0.5; }', async (el) => {
      await wait(150);
      equal(el.getAnimations().map((a) => a.playState).join(), 'running', animation);
    });
  }
});

check('steps: the shortest step that shows says how often one is moved', async () => {
  const frame = (computedOffset: number, easing: string, opacity: string) => ({ computedOffset, easing, opacity, offset: computedOffset, composite: 'auto' }) as ComputedKeyframe;
  equal(stepOf([frame(0, 'steps(12)', '0'), frame(1, 'steps(12)', '1')], 900), 75);
  // It rests for the last fifth of its time, which needs no look.
  equal(stepOf([frame(0, 'steps(20)', '0'), frame(0.8, 'steps(20)', '1'), frame(1, 'steps(20)', '1')], 10_000), 400);
  equal(stepOf([frame(0, 'linear', '0'), frame(1, 'linear', '1')], 900), undefined);
});
