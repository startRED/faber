// Ported from testkit/src/screen/app.rs: the six looks fit, stay readable, are kept, and stay within the memory budget.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { twoWrites, askTwoWrites } from '../driver/cards.ts';
import { claudeChat, ensure, equal, eventually, focus, openAppearance, pause, pickLook, type Scenario, seedProject, setSize, startSettings, systemMotion, useLook } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

const BUDGET_MB = 500;

/** The six looks, as the screen lists them, with the effects each draws on the new conversation: the projector beam with its
 * dust, the loom and the flow line. */
const LOOKS = [
  ['sala', false, false, false],
  ['oficina', false, true, false],
  ['bancada', false, false, true],
  ['manha', false, false, false],
  ['alto', false, false, false],
  ['cobalto', true, false, false],
] as const;

/** What the new conversation shows at the current window size. */
const S1 = String.raw`(() => {
  const drawn = (selector) => { const e = document.querySelector(selector); return !!e && getComputedStyle(e).display !== 'none'; };
  const rect = (e) => e.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  // The extent of the words themselves, not of the block that holds them.
  const ink = (e) => { const range = document.createRange(); range.selectNodeContents(e); return range.getBoundingClientRect(); };
  const text = [...document.querySelectorAll('.hello, .lead, .empty h1, .empty p')].map(ink);
  // The loom fades out from its bottom right corner (its mask is clear beyond about two thirds of the way to the far corner),
  // so words lie over it only when they come within half of that way; the flow line is drawn whole.
  const near = (r, x, y) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  const over = (s) => {
    const box = rect(document.querySelector(s));
    if (s === '.amb-flow') return text.some((r) => hit(box, r));
    return text.some((r) => near(r, box.right, box.bottom) < 0.5 * Math.hypot(box.width, box.height));
  };
  const collide = ['.amb-loom', '.amb-flow'].filter((s) => drawn(s) && over(s));
  const past = [...document.querySelectorAll('.top, .top *, .topbar, .topbar *, .side, .side *, .welcome-grid, .welcome-grid *, .empty, .empty *, .composer, .composer *')]
    .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5)
    .map((e) => String(e.className || e.tagName));
  const hello = document.querySelector('.hello');
  const heading = !hello || parseFloat(getComputedStyle(hello).fontSize) <= innerWidth * 0.09 + 0.5;
  return { page: document.documentElement.scrollWidth <= innerWidth, past, collide, heading, beam: drawn('.amb-beam'), dust: drawn('.amb-beam') && document.querySelectorAll('.amb-beam .dust i').length > 0, loom: drawn('.amb-loom'), flow: drawn('.amb-flow') };
})()`;

/** For the parts of a thread, the contrast of their text with the colour behind it, and whether each is whole and uncovered. */
const THREAD = String.raw`(async () => {
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (css) => {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const behind = (el) => {
    const layers = [];
    for (let p = el; p; p = p.parentElement) {
      const c = rgba(getComputedStyle(p).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    const last = layers[layers.length - 1];
    const page = last && last[3] >= 1 ? [0, 0, 0, 0] : rgba(getComputedStyle(document.body).backgroundColor);
    return layers.reduceRight((under, top) => over(top, under), page[3] > 0 ? page : [255, 255, 255, 1]);
  };
  const faded = (el) => { let o = 1; for (let p = el; p; p = p.parentElement) o *= parseFloat(getComputedStyle(p).opacity); return o; };
  const parts = [
    ['your message', '.thread .you', 4.5, true],
    ['the model name', 'article.ai .model b', 4.5, true],
    ['the activity row', 'article.ai .steps.one .step-line, article.ai .steps-head', 4.5, true],
    ['the question title', '.thread .ask b', 4.5, true],
    ['the question text', '.thread .ask pre', 4.5, true],
    ['Allow', '.thread .ask .btn.primary', 4.5, true],
    ['the other answers', '.thread .ask .btn:not(.primary)', 4.5, true],
    ['the answer text', 'article.ai > .md p', 4.5, false],
    ['the crumb', '.crumb b', 4.5, true],
  ];
  const found = [];
  const problems = [];
  for (const [name, selector, least, required] of parts) {
    // Closed disclosures can retain layout boxes; their contents are checked after opening them below.
    const all = [...document.querySelectorAll(selector)].filter((e) => e.textContent.trim() && !e.closest('details:not([open])'));
    if (!all.length) { if (required) problems.push(name + ' is not on screen'); continue; }
    for (const e of all.slice(0, 3)) {
      e.scrollIntoView({ block: 'nearest' });
      // As with Page::click, hit testing must see the rendered layout after disclosure and scrolling.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = e.getBoundingClientRect();
      const text = rgba(getComputedStyle(e).color);
      text[3] *= faded(e);
      const seen = ratio(over(text, behind(e)), behind(e));
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      found.push({ name, ratio: Math.round(seen * 100) / 100 });
      if (seen < least) problems.push(name + ' has a contrast of ' + seen.toFixed(2) + ', under ' + least);
      if (box.width < 1 || box.height < 1 || box.x < -0.5 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) problems.push(name + ' is cut off: ' + JSON.stringify([box.x, box.y, box.width, box.height]));
      else if (!top || !(e.contains(top) || top.contains(e))) problems.push(name + ' is covered by ' + (top ? top.className || top.tagName : 'nothing'));
    }
  }
  if (document.documentElement.scrollWidth > innerWidth) problems.push('the page scrolls sideways');
  return { found, problems };
})()`;

/** The families the six looks draw with between them. */
const FAMILIES = ['Archivo', 'Barlow Condensed', 'Bodoni Moda', 'IBM Plex Mono', 'IBM Plex Sans', 'Newsreader'];

type Seen = { page: boolean; past: string[]; collide: string[]; heading: boolean; beam: boolean; dust: boolean; loom: boolean; flow: boolean };

async function backToChat(page: Page): Promise<void> {
  await page.click(await page.named('button', 'set.back'));
  await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
}

/** The processor of one core and the memory over six seconds. */
async function sixSeconds(ctx: Ctx, app: Opened): Promise<[number, number]> {
  const before = await ctx.cpuMs(app);
  await pause(6);
  return [((await ctx.cpuMs(app)) - before) / 60, await ctx.memoryMb(app)];
}

export const scenarios: Scenario[] = [
  {
    name: 'a chat thread with a tool card and a question card is readable and whole in each of the six looks',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(twoWrites(ctx));
      const { page } = app;
      await page.cdp.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await askTwoWrites(page);
      // The first file is allowed, which leaves a tool card behind; the second waits as a question card.
      const question = css('article .ask').hasText('b.txt');
      await page.click(css('article .ask').hasText('a.txt').role('button', await page.textOf('ask.allow')).exact());
      await page.waitVisible(question);
      // Let the pending question open its column before measuring settled text contrast in each look.
      await page.waitVisible(css('.runcol'));
      for (const [id] of LOOKS) {
        await openAppearance(page);
        await pickLook(page, id);
        await page.click(await page.named('button', 'set.back'));
        await page.waitVisible(question);
        // The controls and the column fade for a moment; the measures are taken once they settled.
        await pause(0.7);
        const details = css('article .ask .permission-raw > summary');
        for (const expanded of [false, true]) {
          if (expanded) {
            await page.click(details);
            await page.waitFor('the original request is visible', "document.querySelector('article .ask .permission-raw pre')?.checkVisibility() === true");
          }
          const seen = await page.eval<{ problems?: string[]; found: Array<{ name: string }> }>(THREAD);
          const problems = seen.problems ?? [];
          ensure(problems.length === 0, `${id} (details expanded: ${expanded}): ${problems.join('; ')}; measured ${JSON.stringify(seen.found)}`);
          const texts = seen.found.filter((f) => f.name === 'the question text').length;
          equal(texts, expanded ? 3 : 2, 'the preview is checked in both states, and raw input only when expanded');
          const lowest = Math.min(...seen.found.map((f) => (f as { ratio?: number }).ratio ?? Infinity));
          ctx.notes.push(`${id} (details expanded: ${expanded}): ${texts} text blocks, lowest contrast ${lowest}`);
          await ctx.shot(app, `chat-thread-${id}-${expanded}`);
        }
        await page.click(details);
      }
      await page.click(css('article .ask').hasText('b.txt').role('button', await page.textOf('ask.deny')).exact());
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
    },
  },
  {
    name: 'a look and the choices around it are used with one click and kept after reopening',
    async run(ctx) {
      startSettings(ctx, 'en');
      let app = await ctx.launch(claudeChat());
      let { page } = app;
      const background = "getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()";
      const frame = 'getComputedStyle(document.body).backgroundColor';
      const density = "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dens'))";
      equal(await page.eval(background), '#0e0e10', 'the first look is Dark Room');
      await openAppearance(page);
      await pickLook(page, 'manha');
      equal(await page.eval(background), '#f3f5f0', 'Morning background');
      equal(await page.eval(frame), 'rgb(233, 237, 231)', 'Morning frame');
      const compact = await page.named('button', 'set.densityCompact');
      await page.click(compact);
      await useLook(page);
      await page.waitFor('compact density', `${density} === 0.8`);
      // A new theme keeps the text size, the density and the motion.
      await pickLook(page, 'bancada');
      equal(await page.eval(background), '#161916', 'Workbench background');
      equal(await page.attr(compact, 'aria-pressed'), 'true', 'the density survives a change of look');
      await pause(0.5);
      await ctx.shot(app, 'settings-workbench');
      await page.click(await page.named('button', 'set.nav.access'));
      // In Full access, the default, the person's hooks always run and the switch is locked; it is a choice in the modes that ask.
      await page.click(css('#set-permissions-pick'));
      await page.click(css('#set-permissions-pick-list [role=option]:nth-child(2)'));
      const hooks = await page.named('switch', 'set.hooksBody');
      await page.waitEnabled(hooks);
      if (!(await page.isChecked(hooks))) await page.click(hooks);
      // The look applies once it is saved, but the switch does not wait for the screen; closing earlier could lose it.
      const file = path.join(ctx.sandbox.data, 'settings.json');
      await eventually('the choices to reach settings.json', 15_000, () => {
        try {
          const text = readFileSync(file, 'utf8');
          return /"userHooks": ?true/.test(text) && /"base": ?"bancada"/.test(text) && /"density": ?0\.8/.test(text);
        } catch {
          return false;
        }
      });
      await ctx.close(app);

      app = await ctx.launch(claudeChat());
      page = app.page;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      equal(await page.eval(background), '#161916', 'the saved background');
      equal(await page.eval(frame), 'rgb(25, 29, 25)', 'the saved frame');
      equal(await page.eval(density), 0.8, 'the saved density');
      // An unfocused offscreen window reopened on the same profile only takes keys after a click, like a real one.
      await page.click(await page.labelled('composer.message'));
      await page.press('Control+,');
      await page.waitVisible(await page.named('heading', 'set.general'));
      await page.click(await page.named('button', 'set.nav.access'));
      equal(await page.isChecked(hooks), true, 'the saved choice');
    },
  },
  {
    name: 'every look fits the new conversation at 720x480, 1100x700, 1280x800 and 1440x900 and draws its own effect',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      for (const [id, beam, loom, flow] of LOOKS) {
        await openAppearance(page);
        await pickLook(page, id);
        await backToChat(page);
        for (const [width, height] of [[720, 480], [1100, 700], [1280, 800], [1440, 900]] as const) {
          await page.cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          const seen = await page.eval<Seen>(S1);
          const at = `${id} at ${width}x${height}`;
          ensure(seen.page, `${at}: the page scrolls sideways`);
          ensure(seen.past.length === 0, `${at}: these stick out past the right edge: ${seen.past.join(', ')}`);
          const [loomRoom, flowRoom] = [width >= 1200, width >= 1400];
          ensure(seen.beam === beam && seen.dust === beam, `${at}: the projector beam and its dust: ${JSON.stringify(seen)}`);
          equal(seen.loom, loom && loomRoom, `${at}: the loom`);
          equal(seen.flow, flow && flowRoom, `${at}: the flow line`);
          ensure(seen.collide.length === 0, `${at}: these lie over the greeting: ${seen.collide.join(', ')}`);
          ensure(seen.heading, `${at}: the heading is wider than 9vw in its font size`);
          if (width === 1100) {
            // A draft typed in the composer stays there and sends nothing.
            await page.fill(css('.composer textarea'), 'A draft');
            equal(await page.eval("document.querySelector('.composer textarea').value.length > 0"), true, `${at}: the draft in the composer`);
            equal(await page.count(css('article')), 0, `${at}: nothing was sent`);
          }
          if (width >= 1280) await ctx.shot(app, width === 1440 ? `s1-${id}` : `s1-${id}-${width}`);
        }
        await page.cdp.call('Emulation.clearDeviceMetricsOverride');
      }
    },
  },
  {
    name: 'after the six looks were applied in turn, Faber stays within its memory budget',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await openAppearance(page);
      for (const [id] of LOOKS) await pickLook(page, id);
      await backToChat(page);
      // Each look drew with its own families, so by now the page has downloaded every face.
      const loaded = await page.eval<string[]>(`[...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/['"]/g, '')))].sort()`);
      for (const family of FAMILIES) ensure(loaded.includes(family), `${family} was never loaded; loaded: ${loaded.join(', ')}`);
      await pause(3);
      const mb = await ctx.memoryMb(app);
      ctx.notes.push(`after the six looks: ${mb.toFixed(0)} MB`);
      ensure(mb <= BUDGET_MB, `${mb.toFixed(0)} MB is over the ${BUDGET_MB} MB budget`);
    },
  },
  {
    name: 'a new project session shows the black hole, which moves only in a shown and focused window, within the memory budget',
    async run(ctx) {
      startSettings(ctx, 'en');
      seedProject(ctx, 'Demo');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      const size = (width: number, height: number) => page.cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      // The art lives only right of the column of words and needs room there.
      await size(1920, 1080);
      await systemMotion(page, false);
      const live = "document.querySelector('canvas.amb-hole')?.dataset.live";
      const hide = (on: boolean) => page.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
      await hide(false);
      await focus(page, true);
      await page.click((await page.named('button', 'area.projects')).exact());
      const demo = css('.prow .item').hasText('Demo');
      await page.waitVisible(demo);
      await page.click(demo);
      const title = css('.welcome-grid.project h1.hello').hasText('Demo');
      await page.waitVisible(title);
      // Dark Room's first screen of a project is still, as board 2-05 draws it: no black hole.
      equal(await page.count(css('canvas.amb-hole')), 0, "Dark Room's project session shows no black hole");
      // Workshop, with its token switched on here, runs the same scene.
      await openAppearance(page);
      await pickLook(page, 'oficina');
      await page.click(await page.named('button', 'set.back'));
      await page.waitVisible(title);
      // The settings screen may have moved the focus: the hidden window says so again here.
      await hide(false);
      await focus(page, true);
      // The room beside the centred column reaches the hole's 400 px only in a wide window.
      await size(2600, 1200);
      await pause(0.6);
      // The layer keeps a pixel of width taken off until the hole has measured itself.
      await page.eval("(() => { document.documentElement.style.setProperty('--amb-hole', 'block'); document.querySelector('.ambient:has(.amb-hole)').style.right = '1px'; return true; })()");
      await page.waitFor('the black hole to run in a shown, focused window', `${live} === 'on'`);
      await page.eval("document.querySelector('.ambient:has(.amb-hole)').style.right = ''; true");
      // The entrance plays once, and then it ends.
      const intro = "document.querySelector('canvas.amb-hole')?.dataset.intro";
      equal(await page.eval(intro), 'on', 'a new session opens with the entrance');
      await pause(0.95);
      await ctx.shot(app, 'project-hole-spark');
      await pause(0.6);
      await ctx.shot(app, 'project-hole-entrance');
      await page.waitFor('the entrance to end', `${intro} === undefined`);
      const pixels = await page.eval<number>("(() => { const c = document.querySelector('canvas.amb-hole'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; return n; })()");
      ensure(pixels > 5000, `the black hole should be drawn, ${pixels} lit pixels`);
      await hide(true);
      const hidden = await page.eval(live);
      await hide(false);
      equal(hidden, 'off', 'the black hole stops while the window is hidden');
      await focus(page, false);
      equal(await page.eval(live), 'off', 'the black hole stops while another app has the focus');
      const [away] = await sixSeconds(ctx, app);
      await focus(page, true);
      // The same window with the hole switched off, so the readings below are the hole's own.
      await page.eval("window.__hole = document.documentElement.style.getPropertyValue('--amb-hole'); document.documentElement.style.setProperty('--amb-hole', 'none'); document.querySelector('.ambient:has(.amb-hole)').style.right = '1px'");
      await page.waitFor('the black hole to rest when the look turns it off', `${live} === 'off'`);
      const [base] = await sixSeconds(ctx, app);
      await page.eval("document.documentElement.style.setProperty('--amb-hole', window.__hole || 'block'); document.querySelector('.ambient:has(.amb-hole)').style.right = ''");
      await page.waitFor('the black hole to run again', `${live} === 'on'`);
      const [running, runningMb] = await sixSeconds(ctx, app);
      await page.eval("(() => { const area = document.querySelector('.work'); const box = area.getBoundingClientRect(); window.__ripples = setInterval(() => area.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: box.left + box.width * 0.6, clientY: box.top + box.height * 0.3 })), 400); })()");
      const [ripple, rippleMb] = await sixSeconds(ctx, app);
      await page.eval('clearInterval(window.__ripples)');
      await focus(page, false);
      ctx.notes.push(`black hole, one core and memory: without it ${base.toFixed(1)}%, unfocused ${away.toFixed(1)}%, running ${running.toFixed(1)}% ${runningMb.toFixed(0)} MB, rippling ${ripple.toFixed(1)}% ${rippleMb.toFixed(0)} MB`);
      // How it sits on a full HD screen and on a small one.
      for (const [width, height] of [[1920, 1040], [1280, 800]] as const) {
        await setSize(page, width, height);
        await pause(0.6);
        await ctx.shot(app, `project-hole-${width}`);
      }
      const most = Math.max(rippleMb, runningMb);
      ensure(most <= BUDGET_MB, `${most.toFixed(0)} MB is over the ${BUDGET_MB} MB budget`);
    },
  },
];
