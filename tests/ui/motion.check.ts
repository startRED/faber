import { createComponent, createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { animateDetails, animateList, leaveColumn, rise, sentMessage } from '../../ui/motion.ts';
import { check, deepEqual, equal, finished, frames, ok } from './check.ts';

check('motion: the helper Latest action stays under the pointer when press feedback is neutral', () => {
  const root = document.createElement('aside');
  root.className = 'runcol';
  root.dataset.motion = 'none';
  root.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:640px';
  const button = document.createElement('button');
  button.className = 'toend';
  button.textContent = 'Jump to latest';
  root.append(button);
  document.body.append(root);
  try {
    const before = button.getBoundingClientRect();
    // Reduced-motion press feedback clears transforms; that must never clear layout positioning.
    button.style.transform = 'none';
    const pressed = button.getBoundingClientRect();
    ok(Math.abs(pressed.x + pressed.width / 2 - (before.x + before.width / 2)) < 1, 'a neutral press keeps Latest centered');
  } finally {
    root.remove();
  }
});

// CI's machines ask Windows for reduced motion, and the stylesheet then cancels every transition and animation. The checks
// page hides that (tests/ui/system-motion.ts) and must never see it: the motion checks would stand aside or fail
// without saying so. A check of the reduced path sets it by itself.
check('motion: the test build never reports reduced motion, in the script or in the stylesheet', () => {
  ok(!matchMedia('(prefers-reduced-motion: reduce)').matches, 'the webview reports prefers-reduced-motion: reduce');
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: opacity 1s; animation: none';
  document.body.append(probe);
  try {
    equal(getComputedStyle(probe).transitionDuration, '1s', 'the stylesheet cancels transitions as if the system asked for reduced motion');  } finally {
    probe.remove();
  }
});

check('motion: panel content staggers within 300ms and reduced motion disables all feedback', async () => {
  const root = document.createElement('div');
  root.className = 's-main';
  root.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:300px';
  root.dataset.motion = 'full';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.innerHTML = '<button>First</button><button>Second</button><button class="sw2">Third</button>';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
  try {
    const animations = root.getAnimations({ subtree: true });
    equal(animations.length, 3);
    const timing = animations.map((a) => a.effect!.getComputedTiming());
    ok(Number(timing[1]!.delay) > Number(timing[0]!.delay) && Number(timing[2]!.delay) > Number(timing[1]!.delay));
    ok(timing.every((t) => Number(t.delay) + Number(t.duration) <= 300));
    for (const animation of animations) animation.finish();
    await finished(animations);
    root.dataset.motion = 'reduced';
    const button = root.querySelector('button')!;
    equal(getComputedStyle(button).transitionDuration, '0s');
    equal(getComputedStyle(root.querySelector('.sw2')!, '::after').transitionDuration, '0s');
    root.append(document.createElement('button'));
    button.remove();
    await new Promise((resolve) => setTimeout(resolve, 20));
    equal(root.getAnimations({ subtree: true }).length, 0);
    equal(document.querySelector('.motion-exit'), null);
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: list exits honor the 80ms exit token and are shorter than their entrance', async () => {
  const root = document.createElement('div');
  root.className = 's-main';
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;left:10px;top:10px;width:240px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  // Keep the real timing tokens on the row so its exit copy retains them inside the isolated shadow tree.
  root.innerHTML = '<div data-motion-exit-timing style="height:40px;--dur-ui:220ms;--dur-exit:80ms">Timing probe</div>';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
  try {
    const row = root.firstElementChild as HTMLElement;
    const entrance = row.getAnimations()[0];
    ok(entrance, 'the real list observer creates an entrance animation');
    const entranceMs = Number(entrance.effect!.getComputedTiming().duration);
    equal(entranceMs, 220, 'the entrance keeps its own token');
    entrance.finish();
    await finished([entrance]);
    row.remove();
    // MutationObserver delivers the exit before a rendering frame can finish the 80ms animation.
    await Promise.resolve();
    const copy = document.querySelector('.motion-exit')?.shadowRoot?.querySelector<HTMLElement>('[data-motion-exit-timing]');
    ok(copy?.inert && copy.getAttribute('aria-hidden') === 'true', 'inspect the real isolated inert exit copy');
    const exit = copy.getAnimations()[0];
    ok(exit, 'removing the row creates its real exit animation');
    exit.pause();
    const exitMs = Number(exit.effect!.getComputedTiming().duration);
    equal(exitMs, 80, `the 80ms exit token must not be raised by the entrance clamp (got ${exitMs}ms)`);
    ok(exitMs < entranceMs, `exit ${exitMs}ms is shorter than entrance ${entranceMs}ms`);
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: a name that changed while off the page is there when it comes back', async () => {
  const name = document.createElement('span');
  name.textContent = 'Name';
  rise(name);
  equal(name.getAnimations().length, 0);
  await new Promise((done) => setTimeout(done, 300));
  document.body.append(name);
  try {
    equal(getComputedStyle(name).opacity, '1');
    rise(name);
    equal(name.getAnimations().length, 1, 'on the page it still comes up');
  } finally {
    name.remove();
  }
});

check('motion: a view that replaces another only fades in the fast token, and a sent message carries its rise across nodes', async () => {
  const root = document.createElement('div');
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;left:10px;top:10px;width:240px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.innerHTML = '<div class="projects-root" style="height:40px"></div>';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
  try {
    for (const animation of root.getAnimations({ subtree: true })) animation.finish();
    root.firstElementChild!.remove();
    root.insertAdjacentHTML('beforeend', '<div class="thread" style="height:40px"><div class="col"></div></div>');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const swap = root.querySelector<HTMLElement>(':scope > .thread')!.getAnimations()[0];
    ok(swap, 'the view arrives with an animation');
    equal(Number(swap.effect!.getComputedTiming().duration), 70, 'a tab or a conversation takes the fast token');
    equal((swap.effect as KeyframeEffect).getKeyframes()[0]!.transform, 'none', 'and does not travel');
    // The preview, then the message that takes its place: one rise, not two.
    const col = root.querySelector('.col')!;
    const preview = document.createElement('div');
    preview.className = 'mine';
    col.append(preview);
    sentMessage(preview, true);
    await Promise.resolve();
    ok(preview.getAnimations()[0], 'the preview comes up from the field');
    await new Promise((resolve) => setTimeout(resolve, 40));
    const message = document.createElement('div');
    message.className = 'mine';
    preview.replaceWith(message);
    sentMessage(message);
    await Promise.resolve();
    const carried = message.getAnimations()[0];
    ok(carried && Number(carried.currentTime) >= 30, 'the message carries the rise on from where the preview was');
    equal(Number(carried.effect!.getComputedTiming().duration), 220);
    const older = document.createElement('div');
    older.className = 'mine';
    col.prepend(older);
    sentMessage(older);
    await Promise.resolve();
    equal(older.getAnimations().length, 0, 'only the last message of the person rises');
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: closing a column lets the main settle in one step while the column copy leaves in the 80ms exit token', async () => {
  const root = document.createElement('div');
  root.className = 'shell';
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;left:10px;top:10px;width:600px;height:160px;grid-template-columns:0 minmax(0,1fr) 240px;transition:none';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.innerHTML = '<main class="main" style="grid-column:2;margin:0;transition:none;--dur-ui:220ms;--dur-exit:80ms"></main><aside class="runcol" style="grid-column:3;margin:0;--dur-exit:80ms"></aside>';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
  try {
    const main = root.querySelector<HTMLElement>('.main')!;
    const column = root.querySelector<HTMLElement>('.runcol')!;
    const before = main.getBoundingClientRect();
    ok(before.width > 0 && column.getBoundingClientRect().width > 0, 'both real grid columns have measurable width');
    equal(main.getAnimations().length, 0, 'the survivor starts at rest');
    root.style.gridTemplateColumns = '0 minmax(0,1fr) 0';
    column.remove();
    // Measure the new layout before MutationObserver installs the real closing-column animation.
    const target = main.getBoundingClientRect();
    ok(target.width > before.width, 'removing the right column gives the same main more room');
    await Promise.resolve();
    // The stage settles in one step beside a layer that slides: no width or travel animation, so no layout work per frame.
    equal(main.getAnimations().length, 0, 'the surviving main is never animated');
    ok(Math.abs(main.getBoundingClientRect().width - target.width) < 0.5, 'layout owns the final width at once');
    equal(main.style.width, '', 'no inline animation width');
    equal(document.querySelector('.motion-exit')?.shadowRoot?.querySelector('.main'), null, 'the main is never cloned');
    const exits = document.querySelector('.motion-exit')?.shadowRoot?.querySelector<HTMLElement>('.runcol')?.getAnimations() ?? [];
    ok(exits.length, 'the column that leaves slides out as an inert copy');
    const duration = Number(exits[0]!.effect!.getComputedTiming().duration);
    equal(duration, 80, 'the leaving column honors the exit token');
    ok(duration < 220, 'closure remains shorter than the entrance token');
    for (const active of exits) active.finish();
    await finished(exits);
    equal(document.querySelector('.motion-exit'), null, 'the removed column copy is cleaned up');
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: removing a row has inert exits with full motion and stays instant with reduced motion', async () => {
  const preference = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches')!;
  const base = document.documentElement.getAttribute('data-base');
  document.documentElement.dataset.base = 'base';
  try {
    for (const reduced of [false, true]) {
      Object.defineProperty(MediaQueryList.prototype, 'matches', { ...preference, get(this: MediaQueryList) {
        return this.media === '(prefers-reduced-motion: reduce)' ? reduced : preference.get!.call(this);
      } });
      const root = document.createElement('div');
      root.style.cssText = 'position:fixed;left:10px;top:10px;width:240px;display:grid';
      root.dataset.motion = 'full';
      for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
      root.style.setProperty('--ease-spring', 'linear');
      root.innerHTML = '<div style="height:40px">first</div><div style="height:40px">second</div>';
      document.body.append(root);
      const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
      const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      try {
        const row = root.lastElementChild as HTMLElement;
        const y = row.getBoundingClientRect().y;
        root.firstElementChild!.remove();
        await Promise.resolve();
        const ghost = document.querySelector<HTMLElement>('.motion-exit');
        if (reduced) equal(ghost, null, 'reduced motion makes no exit copy');
        else {
          ok(ghost?.inert, 'the exit copy cannot receive clicks or focus');
          equal(ghost.getAttribute('aria-hidden'), 'true');
          const movement = row.getAnimations()[0];
          ok(movement, 'the surviving row has a FLIP animation');
          movement.pause();
          movement.currentTime = 0;
          ok(Math.abs(row.getBoundingClientRect().y - y) < 0.5, 'the row starts at its old position');
          movement.currentTime = Number(movement.effect!.getComputedTiming().duration) * 0.25;
          ok(row.getBoundingClientRect().y > 10 && row.getBoundingClientRect().y < y, 'the row moves through intermediate positions');
          movement.finish();
          const copy = ghost.shadowRoot!.querySelector<HTMLElement>('.motion-exit')!;
          await finished([...row.getAnimations(), ...copy.getAnimations()]);
          await settle(0);
          equal(document.querySelector('.motion-exit'), null, 'the copy is removed after exit');
        }
        equal(row.getAnimations().length, 0);
        equal(row.getBoundingClientRect().y, 10);
      } finally {
        dispose();
        root.remove();
      }
    }
  } finally {
    Object.defineProperty(MediaQueryList.prototype, 'matches', preference);
    if (base === null) document.documentElement.removeAttribute('data-base');
    else document.documentElement.setAttribute('data-base', base);
  }
});

check('motion: a tutorial ring keeps its own position when it appears', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:400px';
  root.dataset.motion = 'full';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return undefined; }, root);
  try {
    const ring = document.createElement('div');
    ring.className = 'tour-ring';
    ring.style.cssText = 'width:100px;height:100px;transform:translate(180px,90px)';
    root.append(ring);
    await new Promise((resolve) => setTimeout(resolve, 30));
    equal(ring.getBoundingClientRect().x, 180, 'arrival must not replace the anchor transform');
    equal(ring.getBoundingClientRect().y, 90);
    // The ring fades in with its own opacity animation (styles.css); the list never animates its transform.
    equal(ring.getAnimations().filter((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'transform' in k)).length, 0);
  } finally {
    dispose();
    root.remove();
  }
});

// The stylesheet may move the sidebar by a transition of its own; this one stands without it, so what is left is the list.
check('motion: sidebar CSS motion is not replaced by list reflow', async () => {
  const root = document.createElement('div');
  root.className = 'shell';
  root.style.cssText = 'position:fixed;left:0;top:0;width:1200px;height:600px';
  root.dataset.motion = 'full';
  root.innerHTML = '<aside class="side" style="transition:none;transform:translateX(-40px)"></aside><main class="main"></main>';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
  try {
    const side = root.querySelector<HTMLElement>('.side')!;
    side.style.transform = 'translateX(-30px)';
    root.append(document.createElement('div'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    equal(side.getAnimations().length, 0, 'the list must leave the sidebar transform alone');
    equal(getComputedStyle(side).transform, 'matrix(1, 0, 0, 1, -30, 0)');
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: container resize preserves FLIP until child layout really changes', async () => {
  const preference = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches')!;
  Object.defineProperty(MediaQueryList.prototype, 'matches', { ...preference, get(this: MediaQueryList) {
    return this.media === '(prefers-reduced-motion: reduce)' ? false : preference.get!.call(this);
  } });
  const root = document.createElement('div');
  root.className = 'welcome-grid';
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;left:10px;top:10px;width:700px;display:grid;grid-template-columns:600px 80px;gap:0';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.innerHTML = '<div style="height:40px">greeting</div><div style="height:40px">resume</div>';
  document.body.append(root);
  const dispose = render(() => { animateList(root); return [...root.children] as HTMLElement[]; }, root);
  try {
    await frames();
    root.style.gridTemplateColumns = '200px';
    root.style.width = '690px';
    await frames();
    const row = root.lastElementChild as HTMLElement;
    const animation = row.getAnimations()[0];
    ok(animation, 'a real container breakpoint starts FLIP');
    // Observer bookkeeping is independent of frame cadence, covered by the native screen check.
    animation.pause();
    animation.currentTime = 40;
    root.style.width = '680px';
    await frames();
    equal(row.getAnimations()[0], animation, 'visual travel is not another layout change');
    root.style.gridTemplateColumns = '600px 80px';
    root.style.width = '670px';
    await frames();
    const replacement = row.getAnimations()[0];
    ok(replacement && replacement !== animation, 'a genuine layout change retargets the active FLIP');
    await finished([replacement]);
    equal(row.getAnimations().length, 0);
    equal(row.getBoundingClientRect().x, 610);
    equal(row.getBoundingClientRect().y, 10);
  } finally {
    dispose(); root.remove();
    Object.defineProperty(MediaQueryList.prototype, 'matches', preference);
  }
});

check('motion: disclosures animate both ways, survive interruption and toggle instantly with reduced motion', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:10px;top:10px;width:240px';
  root.dataset.motion = 'full';
  root.innerHTML = '<details><summary>Details</summary><div style="height:80px">Content</div></details>';
  document.body.append(root);
  const dispose = render(() => { animateDetails(root); return [...root.children] as HTMLElement[]; }, root);
  const details = root.querySelector('details')!;
  const summary = root.querySelector('summary')!;
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    summary.click();
    equal(details.open, true);
    await settle(40);
    ok(details.getAnimations().length > 0);
    summary.click();
    await settle(250);
    equal(details.open, false, 'a click during entry closes the disclosure');
    equal(details.getAnimations().length, 0);
    root.dataset.motion = 'reduced';
    summary.click();
    equal(details.open, true);
    equal(details.getAnimations().length, 0);
    summary.click();
    equal(details.open, false);
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: a hover never moves a row and no card arrives in more than 300ms', () => {
  // Cards a person picks from (themes, presets) may lift; anything in a list only changes colour.
  const lifts = new Set(['.tcard:hover', '.preset:hover .thumb']);
  const moving: string[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover') && /translate|scale/.test(rule.style.transform)) {
        if (!rule.selectorText.split(',').every((s) => lifts.has(s.trim()))) moving.push(rule.selectorText);
      } else if ('cssRules' in rule && !(rule instanceof CSSStyleRule)) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules);
  equal(moving.join(' | '), '');

  const root = document.createElement('div');
  root.dataset.motion = 'full';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.innerHTML = '<div class="toast"></div><div class="ask"></div><div class="dv-card"></div><div class="notes"></div><div class="ask-more"></div>';
  document.body.append(root);
  try {
    for (const el of root.children) {
      const ms = parseFloat(getComputedStyle(el).animationDuration) * 1000;
      ok(ms > 0 && ms <= 300, `${el.className} arrives in ${ms}ms`);
    }
  } finally {
    root.remove();
  }
});

for (const [name, markup, selector] of [
  ['recoverable question errors', '<div class="ask"><p class="note err">Try again</p></div>', '.ask .note.err'],
  ['update entries including their stagger', '<div class="notes"><section class="notes-group"><h2 style="--i:0">Changes</h2><ul><li style="--i:20">Updated</li></ul></section></div>', '.notes-group h2, .notes-group li'],
]) {
  check(`motion: ${name} finish within 300ms in every factory theme`, () => {
    for (const [theme, overrides] of Object.entries(themes.css.themes)) {
      for (const motion of ['full', 'reduced', 'none']) {
        const root = document.createElement('div');
        root.dataset.base = theme;
        root.dataset.motion = motion;
        for (const [key, value] of Object.entries({ ...themes.css.base, ...overrides })) root.style.setProperty(`--${key}`, value);
        root.innerHTML = markup;
        document.body.append(root);
        try {
          for (const el of root.querySelectorAll(selector)) {
            const style = getComputedStyle(el);
            if (motion === 'full') {
              const total = (parseFloat(style.animationDuration) + parseFloat(style.animationDelay)) * 1000;
              ok(total > 0 && total <= 300, `${theme} ${selector} takes ${total}ms including stagger`);
            } else equal(style.animationName, 'none', `${theme} ${motion} disables ${selector}`);
          }
        } finally { root.remove(); }
      }
    }
  });
}

check('motion: a disclosure chevron turns with a transform that eases, and nothing else about it changes', () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:10px;top:10px;width:240px';
  root.dataset.motion = 'full';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.innerHTML = '<details class="disclosure"><summary>Work log</summary><div>Content</div></details>';
  document.body.append(root);
  try {
    const details = root.querySelector('details')!;
    const chevron = () => getComputedStyle(root.querySelector('summary')!, '::after');
    equal(chevron().transitionProperty, 'transform');
    ok(chevron().transitionDuration !== '0s', 'it takes time');
    const margin = chevron().marginTop;
    details.open = true;
    equal(chevron().marginTop, margin, 'opening moves it by the transform alone, not by its margin');
    root.dataset.motion = 'reduced';
    equal(chevron().transitionDuration, '0s', 'reduced motion turns it at once');
    // At rest, closed and open, so nothing is mid-way: the open one sits 2 px lower, where its old margin put it.
    equal(new DOMMatrix(chevron().transform).f, 2, 'open: the 2 px drop is in the transform');
    details.open = false;
    equal(new DOMMatrix(chevron().transform).f, 0, 'closed: no drop');
  } finally {
    root.remove();
  }
});

check('motion: the first tutorial card starts at its measured anchor', async () => {
  const { Tutorial } = await import('../../ui/Tutorial.tsx');
  const root = document.createElement('div');
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;inset:0';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  const anchor = document.createElement('div');
  anchor.dataset.tour = 'composer';
  anchor.style.cssText = 'position:fixed;left:450px;top:300px;width:300px;height:100px';
  document.body.append(anchor, root);
  const dispose = render(() => createComponent(Tutorial, { onEnd: () => {} }), root);
  try {
    // Deliver placement and child-list observations without letting the entrance finish in a slow hidden frame.
    await Promise.resolve();
    await Promise.resolve();
    const card = root.querySelector<HTMLElement>('.coach')!;
    ok(card, 'the real tutorial card mounted');
    const animations = card.getAnimations();
    ok(animations.length > 0, 'the measured card still has its entrance');
    for (const animation of animations) { animation.pause(); animation.currentTime = 0; }
    const first = card.getBoundingClientRect();
    const dx = Math.abs(first.x - parseFloat(card.style.left));
    const dy = Math.abs(first.y - parseFloat(card.style.top));
    ok(dx < 32 && dy < 32, `the first frame stays by its anchor instead of flying from the window corner (${dx.toFixed(0)}, ${dy.toFixed(0)}px)`);
  } finally {
    dispose();
    anchor.remove();
    root.remove();
  }
});

check('motion: the tutorial leaves with a fade of its own instead of vanishing', async () => {
  // Imported here, not at the top: as a static import of this file it kept the checks page from starting at all (no check ran).
  const { Tutorial } = await import('../../ui/Tutorial.tsx');
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px';
  root.dataset.motion = 'full';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const [open, setOpen] = createSignal(true);
  const dispose = render(() => {
    animateList(root);
    return createComponent(Show, { get when() { return open(); }, keyed: true, children: () => createComponent(Tutorial, { onEnd: () => {} }) });
  }, root);
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await settle(30);
    ok(root.querySelector('.tour'), 'the tutorial is there');
    setOpen(false);
    await settle(30);
    equal(root.querySelector('.tour'), null, 'it is out of the screen at once, so nothing under it is blocked');
    const ghost = document.querySelector('.motion-exit')?.shadowRoot?.querySelector('.tour');
    ok(ghost, 'but a copy of it is still fading');
    equal(ghost!.getAnimations().length, 1);
    // A busy computer ends the fade late.
    for (let i = 0; i < 100 && document.querySelector('.motion-exit'); i++) await settle(50);
    equal(document.querySelector('.motion-exit'), null, 'then the copy goes too');
  } finally {
    dispose();
    root.remove();
  }
});

check('motion: closing a column freezes its visible box through interrupted width and parent reflow', async () => {
  const root = document.createElement('div');
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;left:100px;top:40px;transform:translateX(60px);width:800px;height:400px;display:grid;grid-template-columns:1fr auto';
  root.innerHTML = '<div></div><aside class="runcol" style="width:300px;height:400px;transition:width 1s linear"></aside>';
  document.body.append(root);
  const column = root.lastElementChild as HTMLElement;
  let exit: Animation | undefined;
  try {
    await frames();
    column.style.width = '600px';
    await frames();
    const width = column.getAnimations()[0];
    ok(width, 'a real width transition is interrupted');
    width.pause(); width.currentTime = 500;
    const before = column.getBoundingClientRect();
    exit = leaveColumn(column);
    ok(exit, 'full motion starts the retained column exit');
    exit.pause(); exit.currentTime = 0;
    const initial = column.getBoundingClientRect();
    ok(Math.abs(initial.x - before.x) < 1, 'closing starts at the currently painted position');
    ok(Math.abs(initial.width - before.width) < 1, 'closing does not snap to the target width');
    root.style.left = '20px';
    root.style.transform = 'translateX(140px)';
    equal(column.getBoundingClientRect().x, initial.x, 'parent reflow cannot move the departing column backwards');
    const duration = Number(exit.effect?.getTiming().duration);
    ok(duration > 0, 'the exit has a measurable duration');
    exit.currentTime = duration / 2;
    ok(column.getBoundingClientRect().x > initial.x, 'the opaque column travels out to the right');
    equal(getComputedStyle(column).opacity, '1');
    // WebKit rejects the cancellation promise in another microtask; await that settlement, not one guessed turn.
    const cancelled = exit.finished.catch(() => undefined);
    exit.cancel();
    await cancelled;
    ok(!column.hasAttribute('popover'), 'cancellation removes the temporary top layer before painting');
    equal(getComputedStyle(column).position, 'relative', 'cancelling restores normal layout without inline residue');
    equal(column.style.position, '');
    const focus = document.createElement('button');
    root.firstElementChild!.append(focus); focus.focus();
    exit = leaveColumn(column);
    equal(document.activeElement, focus, 'promoting the departing pane does not steal keyboard focus');
    await finished([exit!]);
    await Promise.resolve();
    ok(!column.hasAttribute('popover'), 'completion also removes the temporary top layer');
    column.dataset.motion = 'reduced';
    equal(leaveColumn(column), undefined, 'reduced motion closes without promotion');
    ok(!column.hasAttribute('popover'));
  } finally {
    exit?.cancel(); root.remove();
  }
});

check('motion: a press shows whole in its first frame, rows dim instead of giving way, and reduced motion keeps a pressed look', () => {
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
  const pressed = (test: (rule: CSSStyleRule) => unknown) => rules.find((rule) => rule.selectorText.includes(':active') && test(rule));
  const instant = pressed((rule) => rule.style.transitionDuration === '0s' && /\bbutton\b/.test(rule.selectorText));
  ok(instant, 'the way into a press has no transition');
  equal(instant!.style.getPropertyPriority('transition-duration'), 'important', 'whatever transition the control declares');
  equal(instant!.style.transitionDelay, '0s');
  for (const kind of ['select', 'summary', 'option', 'tab', 'menuitem']) ok(instant!.selectorText.includes(kind), `${kind} is covered`);
  ok(pressed((rule) => rule.style.opacity && /\.item\b/.test(rule.selectorText) && /\.rrow\b/.test(rule.selectorText) && !rule.style.transform), 'a row dims and does not move');
  ok(pressed((rule) => rule.style.opacity && /data-motion.*reduced.*none.*button:active/.test(rule.selectorText)), 'reduced and no motion dim a pressed button, since the nudge is off there');
  // Drawn: a pressed row in no motion is not at full opacity. (:active cannot be forced from a script, so the rule is read above.)
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  root.innerHTML = '<button class="btn">Go</button>';
  document.body.append(root);
  try {
    equal(getComputedStyle(root.firstElementChild!).transitionDuration.split(',').every((d) => d.trim() === '0s'), true, 'and nothing eases there');
  } finally {
    root.remove();
  }
});

check('motion: whatever moves for as long as Faber is open moves in steps, so an idle window does not draw at full screen rate', () => {
  const bad: string[] = [];
  let seen = 0;
  const judge = (where: string, animation: string) => {
    for (const one of animation.split(/,(?![^(]*\))/)) {
      if (!/\binfinite\b/.test(one)) continue;
      seen++;
      if (!/\bsteps\(/.test(one)) bad.push(`${where}: ${one.trim()}`);
    }
  };
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        // A shorthand that holds a var() keeps its words; the longhand alone is a loop whose timing is written elsewhere.
        const { animation, animationIterationCount: count, animationTimingFunction: timing } = rule.style;
        judge(rule.selectorText, animation || `${count} ${timing}`);
      }
      if (!(rule instanceof CSSFontFaceRule) && 'cssRules' in rule) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules);
  // The working dot takes its loop from the look.
  const looks = (value: unknown, path: string) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'live-anim') judge(`themes.json ${path}`, String(inner));
      else looks(inner, `${path}.${key}`);
    }
  };
  looks(themes, 'themes');
  ok(seen >= 8, `the loops of the stylesheet and of the looks are read (${seen})`);
  equal(bad.join('\n'), '', 'an endless animation has steps() (docs/design/looks.md, "Effects")');
});

check('motion: the running button animates only the marks a person can see', () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:900px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  const button = `<button class="btn ghost run-btn need"><span class="seg"><span class="live"></span>1 running</span><span class="seg wait"><span class="hold"></span>1 waiting</span>
    <span class="seg ask"><svg class="i sm" viewBox="0 0 16 16"></svg>1 needs you</span></button>`;
  root.innerHTML = `<div class="topbar bare"><div class="right">${button}</div></div><div class="topbar"><div class="right">${button}</div></div>`;
  document.body.append(root);
  try {
    const loops = root.getAnimations({ subtree: true }).filter((one) => one.effect!.getComputedTiming().iterations === Infinity).map((one) => (one.effect as KeyframeEffect).target!);
    const clipped = (el: Element) => { const box = el.closest('.seg')!.getBoundingClientRect(); return box.width <= 1 || box.height <= 1; };
    deepEqual(loops.filter((el) => !clipped(el)).map((el) => el.classList[0]), ['live', 'hold', 'i'], 'on a home the three marks breathe');
    deepEqual(loops.filter(clipped).map((el) => el.parentElement!.className), [], 'nothing moves in a segment left only for a screen reader');
  } finally {
    root.remove();
  }
});
