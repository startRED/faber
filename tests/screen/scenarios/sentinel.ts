// Ported from testkit/src/screen/sentinel.rs: panels in motion, the composer and the end of the thread, garbled text and
// the composition of the main screens. Every detector also meets a planted defect in the live page, and must find it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures, type Opened } from '../driver/app.ts';
import { gitProject } from '../driver/git.ts';
import { ask, claudeChat, ensure, equal, eventually, focus, invoke, pause, QUESTION, type Scenario, selectModel, startSettings, systemMotion, TWO_WRITES } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import * as sx from '../driver/sentinel.ts';

const PROBE = readFileSync(new URL('../driver/probe.js', import.meta.url), 'utf8');

/** One cell of the smoke matrix (spec section 4.2). */
type Config = { width: number; height: number; look: string; language: string; size: number; motion: string };
const config = (width: number, height: number, look: string, language: string, size: number, motion: string): Config => ({ width, height, look, language, size, motion });
const label = (c: Config) => `${c.width}x${c.height} ${c.look} ${c.language} ${c.size}px ${c.motion}`;
const EN_1440 = label(config(1440, 900, 'sala', 'en', 15, 'full'));
/** Three rows of the all-pairs set, one per width, with a different look and language each. */
const ROWS = [config(720, 480, 'sala', 'de', 18, 'full'), config(1100, 700, 'manha', 'pt-BR', 15, 'reduced'), config(1440, 900, 'alto', 'en', 15, 'full')];
const STILL_DONE = "document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity || (!a.pending && a.playState !== 'running'))";
const RESTING = "document.getAnimations().every((a) => a.effect.getTiming().iterations === Infinity || a.playState !== 'running')";

async function viewport(page: Page, width: number, height: number): Promise<void> {
  await page.cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await page.waitFor('the window size', `innerWidth === ${width} && innerHeight === ${height}`);
  // The screen suppresses motion for a quarter of a second after a resize.
  await pause(0.4);
}

/** Applies a configuration as a person would, only faster: the app's own command, a resize and a load. */
async function apply(page: Page, c: Config): Promise<void> {
  await invoke(page, 'save_settings', { patch: { language: c.language, appearance: { base: c.look, textSize: c.size, motion: c.motion } } });
  await viewport(page, c.width, c.height);
  await page.reload();
  await page.waitFor('the settings to show', `document.documentElement.lang === '${c.language}' && document.documentElement.dataset.base === '${c.look}'`);
}

const inject = (page: Page) => page.eval(PROBE);
const rate = (page: Page, playbackRate: number) => page.cdp.call('Animation.setPlaybackRate', { playbackRate });

/** A hidden window that gives no real frames makes every motion result meaningless, so the run fails as an
 * infrastructure error. Then everything is slowed to a quarter. */
async function clockAndSlow(page: Page): Promise<void> {
  // A page that has only just started is busy for its first second, so a stalled clock gets three tries.
  let last = '';
  for (let i = 0; i < 3; i++) {
    const measured = await page.eval<{ frames: number[]; ended: boolean }>('window.__sx.clock()');
    const problem = sx.clockProblem(measured.frames, measured.ended);
    if (!problem) return void (await rate(page, 0.25));
    last = `${problem} (${JSON.stringify(measured)})`;
    await pause(0.5);
  }
  throw new Error(`infrastructure: the hidden window does not give the page a real frame clock: ${last}`);
}

/** Samples these surfaces on every frame while `act` runs, until they rest. */
async function watch(ctx: Ctx, name: string, page: Page, names: string[], act: () => Promise<unknown>): Promise<{ samples: sx.Sample[][]; anims: sx.Anim[]; elsewhere: string[] }> {
  ensure(typeof (await page.eval(`window.__sx.start(${JSON.stringify(names)})`)) === 'number', 'the probe did not start its clock');
  await act();
  const out = await page.eval<sx.Trace>('window.__sx.finish(500, 350, 4000)');
  mkdirSync(ctx.shots, { recursive: true });
  writeFileSync(path.join(ctx.shots, `trace-${name.replace(/[^a-z0-9]/gi, '-')}.json`), JSON.stringify(out));
  const problem = sx.coverageProblem(out, names);
  if (problem) {
    const longest = Math.max(0, ...names.flatMap((n) => (out.samples[n] ?? []).map((row, i, rows) => (i ? row[0]! - rows[i - 1]![0]! : 0))));
    const detail = names.includes('tutorial.card') ? tutorialTiming(out) : { maxGap: { ms: Math.round(longest) } };
    throw new Error(`infrastructure: incomplete sampling for ${name}: ${problem} ${JSON.stringify(detail)}`);
  }
  return { samples: names.map((n) => out.samples[n] ?? []), anims: out.animations ?? [], elsewhere: out.elsewhere ?? [] };
}

export function tutorialTiming(out: sx.Trace | null) {
  const rows = out?.samples?.['tutorial.card'] ?? [];
  const nonpositive = [];
  let maxGap: { ms: number; before: sx.Sample; after: sx.Sample } | undefined;
  for (let i = 1; i < rows.length; i++) {
    const before = rows[i - 1]!;
    const after = rows[i]!;
    const ms = after[0]! - before[0]!;
    if (ms <= 0) nonpositive.push({ i, ms, from: before[0], to: after[0] });
    if (!maxGap || ms > maxGap.ms) maxGap = { ms, before, after };
  }
  const longTasks = out?.longTasks?.filter(({ at, ms }) => maxGap && at < maxGap.after[0]! && at + ms > maxGap.before[0]!);
  return {
    elapsed: out?.elapsed, first: rows[0]?.[0] ?? null, nonpositive, maxGap: maxGap ?? null,
    firstVisible: rows.find((r) => r[1] === 1 && r[6]! > 0)?.[0] ?? null,
    longTasks: out?.longTasksSupported === false ? 'unsupported' : longTasks ?? [], milestones: out?.milestones,
  };
}

const caught = (what: string, found: boolean) => ensure(found, `planted defect not caught: ${what}`);

/** What a watched surface did: a finding on a jump, a note of how many frames it took, an error if nothing happened. */
function judgeMotion(ctx: Ctx, found: sx.Finding[], screen: string, surface: string, what: string, at: string, rows: sx.Sample[]): void {
  const motion = sx.teleport(rows);
  if (motion.kind === 'still') throw new Error(`${surface} ${what}: nothing moved, so there is nothing to judge (the interaction did not happen)`);
  if (motion.kind === 'smooth') ctx.notes.push(`${surface} ${what}: ${motion.frames} frames`);
  else found.push(sx.finding('M1', screen, surface, `.${surface}`, at, `${what}: ${motion.metric}`));
}

/** Opens or closes the running column from the keyboard: a new conversation has no top bar, so no run button either. */
const toggleRunning = (page: Page) => page.press('Control+.');
const tagPanel = (page: Page, selector: string, surface: string) =>
  page.on(css(selector), 'attached', `el.dataset.surface = ${JSON.stringify(surface)}; return {};`);
const click = (page: Page, selector: string) => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('nothing matches'); el.click(); return true; })()`);
const screenOf = (page: Page) => page.eval<string>("document.querySelector('[data-screen]')?.dataset.screen ?? 'unknown'");

async function skipTour(page: Page): Promise<void> {
  await page.waitVisible(css('.coach'));
  await page.press('Escape');
  await page.waitGone(css('.tour'));
}

async function catalogControls(ctx: Ctx): Promise<void> {
  startSettings(ctx, 'pt-BR');
  const { page } = await ctx.launch(claudeChat());
  const found: sx.Finding[] = [];
  const pick = "document.querySelector('[data-motion-catalog] .catalog-pick')";
  for (const mode of ['full', 'reduced', 'none']) {
    await apply(page, config(1280, 800, 'sala', 'pt-BR', 15, mode === 'none' ? 'none' : 'full'));
    await inject(page);
    if (mode === 'full') {
      await systemMotion(page, false);
      await clockAndSlow(page);
    }
    await systemMotion(page, mode === 'reduced');
    await page.click(css('[data-catalog-tab]'));
    await page.click(css('.catalog-subjects [data-catalog-view="code"]'));
    await page.waitFor('Catalog cards', "!!document.querySelector('[data-catalog-card]')");
    await page.waitFor('Catalog to finish arriving', STILL_DONE);
    ensure(await page.eval("matchMedia('(hover: hover)').matches"), 'infrastructure: this pointer cannot qualify Catalog hover motion');
    await page.eval("(() => { const tile = document.querySelector('.catalog-row'); tile.dataset.motionCatalog = 'true'; tile.querySelector('.catalog-pick').dataset.surface = 'catalog-pick'; return true; })()");
    const card = css('[data-motion-catalog] [data-catalog-card]');
    await page.waitVisible(card);
    // The tick waits in the picture's place: it comes with the pointer on it or the keyboard, one Tab after the card.
    const tick = css('[data-motion-catalog] .catalog-pick');
    const away = css('[data-catalog-tab]');
    await page.hover(away);
    await page.on(card, 'attached', 'el.focus(); return {};');
    for (const step of ['hover-in', 'hover-out', 'focus-in', 'focus-out']) {
      const shown = step.endsWith('in') ? 1 : 0;
      const watched = await watch(ctx, `catalog ${mode} ${step}`, page, ['catalog-pick'], async () => {
        if (step === 'hover-in') await page.hover(tick);
        else if (step === 'hover-out') await page.hover(away);
        else await page.press(step === 'focus-in' ? 'Tab' : 'Shift+Tab');
        if (mode !== 'full') equal(await page.eval(`Number(getComputedStyle(${pick}).opacity)`), shown, 'reduced/none controls change opacity immediately');
      });
      if (mode === 'full') judgeMotion(ctx, found, 'catalog', 'catalog-pick', step, mode, watched.samples[0]!);
      equal(await page.eval(`Number(getComputedStyle(${pick}).opacity)`), shown, 'settled Catalog action visibility');
      if (mode !== 'full') ensure(watched.anims.every((a) => !a.target.includes('catalog')), `${mode} Catalog controls must not animate`);
      if (step === 'focus-in') equal(await page.eval(`document.activeElement === ${pick}`), true, 'Tab goes from the card to its tick');
      await page.cdp.screenshot(path.join(ctx.shots, `catalog-${mode}-${step}.png`));
    }
  }
  sx.gate(ctx, 'catalog-controls', found);
}

const PICKER_PROBE = `(() => {
  const el = document.querySelector('[data-picker-probe]');
  const state = () => { const s = getComputedStyle(el, '::picker(select)'); return {
    at: performance.now(), open: el.matches(':open'), display: s.display,
    opacity: s.opacity === '' ? null : Number(s.opacity), transform: s.transform, connected: el.isConnected,
    animations: document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => ({ state:a.playState, pseudo:a.effect?.pseudoElement,
      duration:a.effect?.getTiming().duration, progress:a.effect?.getComputedTiming().progress })) }; };
  window.__pickerProbe = { state, rows: [], running: false,
    start() { this.rows = [state()]; this.running = true; const frame = () => { if (!this.running) return; this.rows.push(state()); requestAnimationFrame(frame); }; requestAnimationFrame(frame); },
    finish() { return new Promise(resolve => setTimeout(() => { this.running = false; this.rows.push(state()); resolve(this.rows); }, 1600)); },
    declared() { const s = getComputedStyle(el, '::picker(select)'); return s.transitionProperty.includes('opacity') && s.transitionDuration.split(', ').some(d => d !== '0s'); } };
  return true;
})()`;

type PickerRow = { at: number; open: boolean; display: string; opacity: number | null; connected: boolean; animations: unknown[] };

async function nativePicker(ctx: Ctx): Promise<void> {
  startSettings(ctx, 'pt-BR');
  const { page } = await ctx.launch(claudeChat());
  const capability = await page.eval<{ supported: boolean }>("({ supported: CSS.supports('appearance', 'base-select'), userAgent: navigator.userAgent })");
  ensure(capability.supported, `infrastructure: this engine cannot qualify the customizable picker: ${JSON.stringify(capability)}`);
  const detached: string[] = [];
  for (const [width, height] of [[720, 480], [1280, 800], [1920, 1080]] as const) {
    for (const mode of ['full', 'reduced', 'none']) {
      await apply(page, config(width, height, 'sala', 'pt-BR', 15, mode === 'none' ? 'none' : 'full'));
      await inject(page);
      if (mode === 'full') {
        await systemMotion(page, false);
        await rate(page, 1);
        await clockAndSlow(page);
      }
      await systemMotion(page, mode === 'reduced');
      await pause(0.3);
      await page.press('Control+,');
      const select = await page.labelled('set.language');
      await page.waitVisible(select);
      await page.waitFor('Settings to finish arriving', STILL_DONE);
      await page.on(select, 'attached', "el.dataset.pickerProbe = 'true'; return {};");
      const before = await page.eval("document.querySelector('[data-picker-probe]').value");
      // The picker is a pseudo-element, so the DOM-surface probe cannot observe it.
      await page.eval(PICKER_PROBE);
      for (const step of ['opens', 'closes']) {
        await page.eval('window.__pickerProbe.start(); true');
        if (step === 'opens') {
          await page.click(select);
          await page.waitFor('the real native picker to open', "document.querySelector('[data-picker-probe]').matches(':open')");
        } else await page.press('Escape');
        const immediate = await page.eval<PickerRow>('window.__pickerProbe.state()');
        const rows = await page.eval<PickerRow[]>('window.__pickerProbe.finish()');
        const evidence = () => JSON.stringify({ mode, step, immediate, rows });
        ensure(rows.length >= 3, `infrastructure: no picker frame clock: ${evidence()}`);
        const last = rows.at(-1)!;
        if (!last.connected) {
          detached.push(`${width} ${mode}: Escape removed Settings instead of only dismissing its picker`);
          break;
        }
        equal(last.open, step === 'opens', 'native picker open state after settling');
        equal(last.display === 'none', step === 'closes', 'native picker display after settling');
        if (mode === 'full') {
          // A page that got no frame for a while can run the whole transition between two samples, so a sighting is
          // demanded only while frames kept coming; a stalled run must still declare the opacity transition.
          const seen = rows.some((r) => r.display !== 'none' && r.opacity !== null && r.opacity > 0 && r.opacity < 1);
          const stalled = rows.slice(1).some((r, i) => r.at - rows[i]!.at > 250);
          ensure(seen || (stalled && (await page.eval('window.__pickerProbe.declared()'))), `the full-motion picker must have a real intermediate opacity: ${evidence()}`);
        } else {
          equal(immediate.display === 'none', step === 'closes', 'reduced/none picker changes display immediately');
          ensure(rows.every((r) => r.animations.length === 0), `${mode} picker must have no animations: ${evidence()}`);
        }
      }
      if (!(await page.eval("!!document.querySelector('[data-picker-probe]')"))) continue;
      equal(await page.eval("document.querySelector('[data-picker-probe]').value"), before, 'Escape preserves the selected language');
      equal(await page.eval("document.activeElement === document.querySelector('[data-picker-probe]')"), true, 'picker returns focus to its select');
      await page.press('Escape');
      await page.waitGone(css('.settings'));
      ctx.notes.push(`native picker ${mode}: real open/close frames and focus recorded`);
    }
  }
  ensure(detached.length === 0, detached.join('; '));
}

async function shortMenus(ctx: Ctx, page: Page, mode: string, found: sx.Finding[]): Promise<void> {
  for (const [selector, surface] of [['.cmenu', 'context-menu'], ['.st-menu', 'permission-menu']] as const) {
    if (selector === '.st-menu') {
      await page.press('Control+,');
      await page.click(await page.named('button', 'set.nav.access'));
      await page.waitVisible(css('#set-permissions-pick'));
      await page.waitFor('Settings to finish arriving', STILL_DONE);
    } else await page.click(css('.composer textarea'));
    for (const step of ['opens', 'closes']) {
      // Slow playback does not slow the wall timer that keeps an exit on screen: judge removal at the real rate.
      await rate(page, mode === 'full' && step === 'opens' ? 0.25 : 1);
      const watched = await watch(ctx, `${mode} ${surface} ${step}`, page, [surface], async () => {
        if (step === 'closes') {
          await page.press('Escape');
          if (mode !== 'full') equal(await page.eval(`document.querySelector(${JSON.stringify(selector)}) === null`), true, 'reduced/none menu leaves immediately after Escape');
          return;
        }
        if (selector === '.cmenu') await page.rightClick(css('.composer textarea'));
        else await page.click(css('#set-permissions-pick'));
        await tagPanel(page, selector, surface);
      });
      if (mode === 'full') judgeMotion(ctx, found, selector === '.cmenu' ? 'chat.new' : 'settings', surface, step, mode, watched.samples[0]!);
      else {
        // Board 8-29, the field's menus: reduced motion keeps a fade of at most 120 ms and none keeps nothing (M6).
        const problems = sx.reducedProblems(mode, watched.anims.filter((a) => a.target.includes(selector)));
        ensure(problems.length === 0, `${mode} ${surface} ${step}: ${problems.join('; ')}`);
      }
      if (step === 'closes') {
        await page.waitGone(css(selector));
        const back = selector === '.cmenu' ? '.composer textarea' : '#set-permissions-pick';
        equal(await page.eval(`document.activeElement === document.querySelector(${JSON.stringify(back)})`), true, 'menu returns focus');
      }
    }
    if (selector === '.st-menu') {
      await page.press('Escape');
      await page.waitGone(css('.settings'));
      // The closed Settings leaves as an 80 ms copy. It must be gone before the playback rate changes below: Chromium can
      // leave an animation that is running at that moment unfinished, and the next watch then never rests.
      await page.waitFor("the closed Settings' copy to leave", "![...document.querySelectorAll('.motion-exit')].some((layer) => layer.shadowRoot?.querySelector('.settings'))", 2000);
    }
  }
  await rate(page, 0.25);
}

/** The recording's deltas need a visible pace for the photographs, rather than all arriving in one frame. */
function pacedChat(ctx: Ctx): string {
  let deltas = 0;
  const paced = readFileSync(path.join(fixtures, 'claude/chat.jsonl'), 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    const entry = JSON.parse(line) as { msg?: { event?: { delta?: { type?: string } } } };
    if (entry.msg?.event?.delta?.type !== 'text_delta') return [line];
    deltas++;
    return [line, '{"dir":"out","msg":{"faber_pause":120}}'];
  });
  ensure(deltas > 1, 'the rehearsal fixture must really stream several text deltas');
  const recording = path.join(ctx.sandbox.dir, 'rehearsal-chat.jsonl');
  writeFileSync(recording, `${paced.join('\n')}\n`);
  return recording;
}

async function motion(ctx: Ctx): Promise<void> {
  // The first run is due, and the tutorial that follows it has a card to watch.
  ctx.writeSettings({ language: 'en' });
  const app = await ctx.launch({ ...claudeChat(), recording: pacedChat(ctx) });
  const { page } = app;
  const found: sx.Finding[] = [];
  await viewport(page, 1440, 900);
  await systemMotion(page, false);
  await inject(page);
  await clockAndSlow(page);

  // The probe sees through the shadow root of an exit copy: a host at half opacity makes its content half visible.
  const seen = await page.eval<{ state: number[]; animations: sx.Anim[] }>(`(async () => { const host = document.createElement('div'); host.className = 'motion-exit'; host.style.opacity = '0.5'; document.body.append(host);
    const child = document.createElement('div'); child.className = 'probe-twin'; child.dataset.surface = 'probe.twin'; child.style.cssText = 'width:10px;height:10px';
    host.attachShadow({ mode: 'open' }).append(child); const state = window.__sx.stateOf('probe.twin');
    window.__sx.start(['probe.twin']); child.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 160 });
    const trace = await window.__sx.finish(); host.remove(); return { state, animations: trace.animations }; })()`);
  ensure(seen.state[0] === 1 && Math.abs((seen.state[5] ?? 0) - 0.5) < 0.01, `the probe must count the opacity of a shadow host (present, then 0.5 opacity wanted): ${JSON.stringify(seen)}`);
  ensure(seen.animations.some((a) => a.target.includes('probe-twin')), 'the probe must record animations inside the exit shadow root');

  await page.eval("setTimeout(() => { const panel = document.createElement('div'); panel.id = 'late-panel'; document.body.append(panel); }, 50); true");
  await tagPanel(page, '#late-panel', 'late');
  equal(await page.eval("(() => { const panel = document.querySelector('#late-panel'); panel?.remove(); return panel?.dataset.surface; })()"), 'late', 'a late panel is tagged once attached');

  const timing = tutorialTiming({
    samples: { 'tutorial.card': [[0, 0], [12, 0], [12, 0], [11, 0], [141, 1, 0, 0, 1, 1, 1]] },
    longTasks: [{ at: 20, ms: 90 }, { at: 160, ms: 60 }],
  });
  caught('tutorial clock duplicates, reversals and a long task in the largest gap',
    timing.first === 0 && timing.firstVisible === 141 && timing.nonpositive.map((d) => d.ms).join() === '0,-1'
    && timing.maxGap?.ms === 130 && timing.maxGap.before[0] === 11 && timing.maxGap.after[0] === 141
    && Array.isArray(timing.longTasks) && timing.longTasks.length === 1 && timing.longTasks[0]?.at === 20);

  // The tutorial card, coming in and moving to the next step.
  await page.waitVisible(await page.named('heading', 'first.start.title'));
  const go = await page.named('button', 'first.continue');
  let screen = await screenOf(page);
  let watched = await watch(ctx, 'tutorial appears', page, ['tutorial.card'], async () => {
    await page.on(go, 'attached', 'el.click(); return {};');
    // The card is drawn once the settings are saved, a moment after the click.
    await page.waitVisible(css('.coach'));
  });
  judgeMotion(ctx, found, screen, 'tutorial.card', 'appears', EN_1440, watched.samples[0]!);
  const next = await page.named('button', 'tour.next');
  watched = await watch(ctx, 'tutorial next', page, ['tutorial.card'], () => page.on(next, 'attached', 'el.click(); return {};'));
  // The next card is a new element at another place: the old one leaves, the new one comes in.
  judgeMotion(ctx, found, 'chat.new', 'tutorial.card', 'changes step', EN_1440, watched.samples[0]!);
  await skipTour(page);
  await page.waitFor('the new conversation', "!!document.querySelector('.composer textarea')");

  // The panels, at the three widths where the shell changes.
  for (const [width, height, shape] of [[1440, 900, 'wide'], [1000, 700, 'mid'], [720, 480, 'narrow']] as const) {
    await viewport(page, width, height);
    const at = label(config(width, height, 'sala', 'en', 15, 'full'));
    screen = await screenOf(page);
    for (const step of ['opens', 'closes']) {
      watched = await watch(ctx, `running ${step} ${width}`, page, ['running'], () => toggleRunning(page));
      judgeMotion(ctx, found, screen, 'running', `${step}, ${shape === 'wide' ? 'running (docked)' : 'running (over the stage)'}`, at, watched.samples[0]!);
    }
    if (shape === 'narrow') {
      for (const step of ['opens', 'closes']) {
        watched = await watch(ctx, `sidebar ${step}`, page, ['sidebar'], () => click(page, step === 'opens' ? '.top .side-toggle' : '.scrim'));
        judgeMotion(ctx, found, screen, 'sidebar', `${step}, over the stage`, at, watched.samples[0]!);
      }
    }
  }

  // Settings, opened and closed by the keyboard.
  await viewport(page, 1440, 900);
  screen = await screenOf(page);
  watched = await watch(ctx, 'settings opens', page, ['settings'], () => page.press('Control+,'));
  judgeMotion(ctx, found, screen, 'settings', 'opens', EN_1440, watched.samples[0]!);
  watched = await watch(ctx, 'settings closes', page, ['settings'], () => page.press('Escape'));
  judgeMotion(ctx, found, 'settings', 'settings', 'closes', EN_1440, watched.samples[0]!);
  await shortMenus(ctx, page, 'full', found);

  // Rehearse the real appearance controls, including the draft and apply boundary, then return to the default look.
  await page.press('Control+,');
  const appearance = await page.named('button', 'set.appearance');
  await watch(ctx, 'appearance opens', page, ['settings'], () => page.click(appearance));
  for (const look of ['manha', 'sala']) {
    await page.click(await page.named('button', `look.${look}.name`));
    const use = await page.named('button', 'set.use');
    await page.waitEnabled(use);
    await watch(ctx, `theme ${look}`, page, ['settings'], async () => {
      await page.click(use);
      await page.waitFor('the chosen look to be applied', `document.documentElement.dataset.base === '${look}'`);
    });
  }
  const closing = await watch(ctx, 'appearance closes', page, ['settings'], () => page.press('Escape'));
  await page.waitGone(css('.settings'));
  const final = closing.samples[0]!.at(-1);
  ensure(final && (final[1]! <= 0.5 || final[6]! <= 0.01), 'Settings and its exit copy must leave before the reply is photographed');

  // A recorded provider reply, not a simulated DOM animation.
  await selectModel(page, 'Claude Haiku');
  await tagPanel(page, '.app', 'rehearsal.app');
  await watch(ctx, 'reply streams', page, ['rehearsal.app'], async () => {
    await ask(page, QUESTION);
    await page.waitFor('the recorded reply to finish', "!!document.querySelector('article.ai .actions') && document.querySelector('article.ai .md')?.textContent.includes('Rayleigh scattering')");
  });

  // M6: with less motion asked for, nothing may travel. Reduced (the system's preference): only quick fades.
  await systemMotion(page, true);
  await pause(0.3);
  await shortMenus(ctx, page, 'reduced', found);
  const reducedAt = label(config(1440, 900, 'sala', 'en', 15, 'reduced'));
  for (const step of ['opens', 'closes']) {
    watched = await watch(ctx, `reduced ${step}`, page, ['running'], () => toggleRunning(page));
    for (const problem of sx.reducedProblems('reduced', watched.anims)) found.push(sx.finding('M6', 'chat.new', 'running', '.running', reducedAt, `${step}: ${problem}`));
    ctx.notes.push(`reduced ${step}: ${watched.anims.length} animations`);
  }

  // The planted twins, in the live page: a 400 ms slide under reduced motion, and a column with no motion at all.
  watched = await watch(ctx, 'planted reduced', page, ['running'], async () => {
    await toggleRunning(page);
    await page.eval("document.querySelector('.runcol').animate([{ transform: 'translateX(40px)' }, { transform: 'none' }], { duration: 400 }); true");
  });
  caught('a 400 ms slide under reduced motion (M6)', sx.reducedProblems('reduced', watched.anims).length > 0);
  await toggleRunning(page);
  await pause(0.6);
  // Motion that moves nothing watched never holds the wait: a 3 s animation outside the column runs 12 s here.
  watched = await watch(ctx, 'planted elsewhere', page, ['running'], async () => {
    await toggleRunning(page);
    await page.eval("(() => { const el = document.createElement('div'); el.className = 'planted-elsewhere'; document.body.append(el); el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 3000 }); return true; })()");
  });
  caught('an animation outside the watched surface (noted, not waited for)', watched.elsewhere.some((e) => e.startsWith('div.planted-elsewhere')));
  await page.eval("document.querySelector('.planted-elsewhere')?.remove(); true");
  await toggleRunning(page);
  await pause(0.6);
  await systemMotion(page, false);
  await pause(0.3);
  await page.eval("Element.prototype.animate = function () { return { finished: Promise.resolve(), cancel() {}, playState: 'finished' }; }; true");
  const planted: sx.Finding[] = [];
  watched = await watch(ctx, 'planted teleport', page, ['running'], () => toggleRunning(page));
  judgeMotion(ctx, planted, 'chat.new', 'running', 'opens with no animation', 'planted', watched.samples[0]!);
  caught('a column with no motion (M1)', planted.some((f) => f.kind === 'M1'));

  // None, the person's own setting: nothing may run at all. The page is loaded again, which removes the planted defect.
  const none = config(1440, 900, 'sala', 'en', 15, 'none');
  await apply(page, none);
  await inject(page);
  await rate(page, 0.25);
  await pause(0.4);
  await shortMenus(ctx, page, 'none', found);
  for (const step of ['opens', 'closes']) {
    watched = await watch(ctx, `none ${step}`, page, ['running'], () => toggleRunning(page));
    for (const problem of sx.reducedProblems('none', watched.anims)) found.push(sx.finding('M6', 'chat.new', 'running', '.running', label(none), `${step}: ${problem}`));
    ctx.notes.push(`none ${step}: ${watched.anims.length} animations`);
  }
  sx.gate(ctx, 'motion', found);
  await ctx.close(app);
}

/** M1 on the permission card. The card arrives as shipped; shown again with its animation taken away, it must be found. */
async function permission(ctx: Ctx): Promise<void> {
  startSettings(ctx, 'en');
  const app = await ctx.launch({ claude: 'fake', codex: 'off', recording: path.join(fixtures, 'claude/tools.jsonl') });
  const { page } = app;
  await invoke(page, 'save_settings', { patch: { permissions: 'ask' } });
  const found: sx.Finding[] = [];
  await viewport(page, 1440, 900);
  // The machine's own motion preference is not under test: pin it, as the motion scenario does.
  await systemMotion(page, false);
  await inject(page);
  await clockAndSlow(page);
  await selectModel(page, 'Claude Haiku');
  let watched = await watch(ctx, 'ask appears', page, ['ask'], async () => {
    await ask(page, TWO_WRITES);
    await page.waitVisible(css('.ask').hasText('a.txt'));
  });
  judgeMotion(ctx, found, 'chat.thread', 'ask', 'appears', EN_1440, watched.samples[0]!);
  await page.eval("(() => { const s = document.createElement('style'); s.id = 'sx-plant'; s.textContent = '.ask { animation: none !important; }'; document.head.append(s); return true; })()");
  // The running column opens by itself next to the card; the twin starts when everything has come to rest.
  await page.waitFor('the running column to open', "!!document.querySelector('aside.runcol')");
  await page.waitFor('the page to rest', RESTING);
  await page.eval("document.querySelectorAll('.ask').forEach((el) => { el.style.display = 'none'; }); true");
  await pause(0.6);
  watched = await watch(ctx, 'ask planted', page, ['ask'], () => page.eval("document.querySelectorAll('.ask').forEach((el) => { el.style.display = ''; }); true"));
  const planted: sx.Finding[] = [];
  judgeMotion(ctx, planted, 'chat.thread', 'ask', 'appears with no animation', 'planted', watched.samples[0]!);
  caught('a permission card with no motion (M1)', planted.some((f) => f.kind === 'M1'));
  sx.gate(ctx, 'permission', found);
  await ctx.close(app);
}

/** Where the last message ends, where the composer starts, and where the scroll area ends. */
const THREAD_END = `(() => {
  const thread = document.querySelector('.thread');
  const col = thread.querySelector('.col');
  let last = col?.lastElementChild;
  while (last && !last.getBoundingClientRect().height) last = last.previousElementSibling;
  if (!last) return null;
  const box = last.getBoundingClientRect();
  const at = document.elementFromPoint(box.left + box.width / 2, Math.min(box.bottom - 2, innerHeight - 1));
  return { covered: !at || !last.contains(at), lastBottom: last.getBoundingClientRect().bottom, composerTop: document.querySelector('.composer').getBoundingClientRect().top,
           areaBottom: thread.getBoundingClientRect().bottom, fromEnd: thread.scrollHeight - thread.scrollTop - thread.clientHeight };
})()`;
/** The composer's field after typing. */
const FIELD = `(() => {
  const f = document.querySelector('.composer textarea');
  const bar = document.querySelector('.composer .send').getBoundingClientRect();
  const card = document.querySelector('.composer').getBoundingClientRect();
  const line = parseFloat(getComputedStyle(f).lineHeight);
  return { height: f.getBoundingClientRect().height, scrollHeight: f.scrollHeight, barGap: card.bottom - bar.bottom, line,
           caret: f.scrollTop + f.clientHeight >= f.scrollHeight - line - 1, min: parseFloat(getComputedStyle(f).minHeight) };
})()`;
type End = { covered: boolean; lastBottom: number; composerTop: number; areaBottom: number; fromEnd: number };
type Field = { height: number; scrollHeight: number; barGap: number; line: number; caret: boolean; min: number };

/** L4 and L5 at the end of the thread. With `follow`, the thread is left where the app keeps it (I5). */
async function threadEnd(page: Page, at: string, follow: boolean, found: sx.Finding[]): Promise<End> {
  if (!follow) {
    await page.eval("(() => { const thread = document.querySelector('.thread'); thread.scrollTop = thread.scrollHeight; return true; })()");
    // The scroll event removes Jump to latest and returns its row to the viewport.
    await page.waitFor('the thread end without Jump to latest', "!document.querySelector('.work > .toend')");
  }
  const end = await page.eval<End | null>(THREAD_END);
  ensure(end, 'the thread has no message');
  const add = (kind: string, metric: string | undefined) => { if (metric) found.push(sx.finding(kind, 'chat.thread', 'thread', '.thread', at, metric)); };
  if (follow && sx.keptProblem(end.fromEnd)) {
    add('I5', sx.keptProblem(end.fromEnd));
    return end;
  }
  add('L4', sx.gapProblem(end.lastBottom, end.composerTop));
  add('L5', sx.cutProblem(end.lastBottom, end.areaBottom, end.covered));
  return end;
}

/** Types 1, 2, 5, 10 and 40 lines into the composer, and judges what the field did (I1, I2, I4, and I5 at ten lines). */
async function typeLines(page: Page, at: string, found: sx.Finding[]): Promise<void> {
  const composer = await page.labelled('composer.message');
  const rows: sx.Typed[] = [];
  // The one-line height is read before anything is typed: a field that keeps its height must not move the yardstick.
  const before = await page.eval<Field>(FIELD);
  let line = before.line || 24;
  const min = before.min || 40;
  for (const lines of [1, 2, 5, 10, 40]) {
    await page.fill(composer, Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n'));
    await pause(0.12);
    const f = await page.eval<Field>(FIELD);
    line = f.line;
    rows.push({ lines, height: f.height, scrollHeight: f.scrollHeight, barGap: f.barGap, caretVisible: f.caret });
    // I5: the composer has grown at the end of the thread; the last message must still clear it.
    if (lines === 10) await threadEnd(page, `${at}, composer at 10 lines`, true, found);
  }
  const stage = await page.eval<number>('innerHeight');
  for (const [kind, metric] of sx.composerProblems(rows, line, stage)) found.push(sx.finding(kind, 'chat.thread', 'composer', '.composer textarea', at, metric));
  // I3: cleared, the field is one line again.
  await page.on(composer, 'attached', "el.focus(); el.select(); document.execCommand('delete'); return {};");
  await pause(0.5);
  const shrink = sx.shrinkProblem((await page.eval<Field>(FIELD)).height, min);
  if (shrink) found.push(sx.finding('I3', 'chat.thread', 'composer', '.composer textarea', at, shrink));
}

/** A conversation long enough to scroll at every size. */
const LONG_TITLE = 'Sentinel thread';

function seedLongThread(ctx: Ctx): void {
  const id = '5f1c0000-0000-4000-8000-0000000000b2';
  const block = 'A **complete answer** with explanatory prose, a list and code.\n\n- First result\n- Second result\n\n```js\nconst result = 42;\n```\n\n';
  const messages = Array.from({ length: 16 }, (_, i) => ({ id: `s-${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: i % 2 === 0 ? 'A question.' : block.repeat(2), at: 0, status: 'done' }));
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, title: LONG_TITLE, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1, messages }));
}

async function composerAndEnd(ctx: Ctx): Promise<void> {
  startSettings(ctx, 'en');
  seedLongThread(ctx);
  const app = await ctx.launch(claudeChat());
  const { page } = app;
  const found: sx.Finding[] = [];
  const title = JSON.stringify(LONG_TITLE);
  // Widest first: the sidebar is there to open the conversation from; the narrower rows find it remembered.
  for (const row of [...ROWS].reverse()) {
    await apply(page, row);
    if (!(await page.eval(`document.querySelector('.crumb b')?.textContent === ${title}`))) await page.click(css('.list .item').hasText(LONG_TITLE));
    await page.waitFor('the long thread to be open', `document.querySelector('.crumb b')?.textContent === ${title} && !!document.querySelector('.col > article.ai')`);
    await pause(0.5);
    await threadEnd(page, label(row), false, found);
    await typeLines(page, label(row), found);
    await threadEnd(page, `${label(row)}, composer cleared`, false, found);
  }

  // The planted twins, on the last page: each must be found by the same code that finds nothing above.
  await viewport(page, 1440, 900);
  const last = `${label(ROWS[0]!)}, resized to 1440x900`;
  const plant = (style: string) => page.eval(`(() => { const s = document.createElement('style'); s.id = 'sx-plant'; s.textContent = ${JSON.stringify(style)}; document.head.append(s); return true; })()`);
  const unplant = () => page.eval("document.getElementById('sx-plant')?.remove(); true");
  await pause(0.3);
  await plant('.composer textarea { height: 60px !important; min-height: 60px !important; max-height: 60px !important; }');
  let twin: sx.Finding[] = [];
  await typeLines(page, last, twin);
  ensure(twin.some((f) => f.kind === 'I1') && twin.some((f) => f.kind === 'I2'), `planted defect not caught: a fixed composer height (I1, I2): ${twin.map((f) => `${f.kind} ${f.metric}`).join(', ')}`);
  await unplant();
  await pause(0.3);
  // A composer that only grows (I3), a send button that follows the text up (I4), a thread that loses its place (I5).
  await page.eval(`(() => { const field = document.querySelector('.composer textarea'), send = document.querySelector('.composer .send'), thread = document.querySelector('.thread');
    window.__sxLoose = () => { field.style.setProperty('min-height', field.getBoundingClientRect().height + 'px', 'important');
      send.style.transform = 'translateY(' + (-field.scrollHeight / 3) + 'px)'; setTimeout(() => { thread.scrollTop = 0; }, 30); };
    document.addEventListener('input', window.__sxLoose, true); return true; })()`);
  twin = [];
  await typeLines(page, last, twin);
  const kinds = twin.map((f) => f.kind);
  for (const kind of ['I3', 'I4', 'I5']) caught(`${kind} by a handler that only grows the field, moves the button and scrolls the thread away (found ${kinds.join()})`, kinds.includes(kind));
  await page.eval("document.removeEventListener('input', window.__sxLoose, true); document.querySelector('.composer textarea').style.removeProperty('min-height'); document.querySelector('.composer .send').style.transform = ''; true");
  await pause(0.3);
  await plant('.thread { padding-bottom: 8px !important; }');
  twin = [];
  const end = await threadEnd(page, last, false, twin);
  ensure(twin.some((f) => f.kind === 'L4'), `planted defect not caught: 8 px under the last message (L4): ${JSON.stringify(end)}`);
  await unplant();
  await plant('.thread { margin-bottom: -80px !important; }');
  twin = [];
  await threadEnd(page, last, false, twin);
  caught('a last item with the composer over it (L5)', twin.some((f) => f.kind === 'L5'));
  await unplant();
  sx.gate(ctx, 'composer', found);
  await ctx.close(app);
}

/** Every rendered text of the page and of the attributes a person reads or hears, run through T1. */
const SCAN = `(() => {
  const bad = [];
  const where = (el) => ({ screen: el.closest('[data-screen]')?.dataset.screen ?? 'unknown', surface: el.closest('[data-surface]')?.dataset.surface ?? '',
    element: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/)[0] : '') });
  const test = (el, text, via) => { const why = window.__faberMojibake(text); if (why) bad.push({ ...where(el), via, why }); };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) { const n = walker.currentNode; if (n.parentElement && !n.parentElement.closest('script,style')) test(n.parentElement, n.nodeValue, 'text'); }
  for (const el of document.querySelectorAll('[aria-label],[title],[placeholder],[alt]'))
    for (const a of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(a)) test(el, el.getAttribute(a), a);
  test(document.documentElement, document.title, 'title');
  return bad;
})()`;

async function scan(page: Page, at: string, found: sx.Finding[]): Promise<void> {
  const bad = await page.eval<Array<{ screen: string; surface: string; element: string; via: string; why: string }>>(SCAN);
  ensure(Array.isArray(bad), 'the text scan returned no list');
  for (const b of bad) found.push(sx.finding('T1', b.screen, b.surface, b.element, at, `${b.via} ${b.why}`));
}

/** A title with every kind of character the app meets. */
const SEEDED_ID = '5f1c0000-0000-4000-8000-0000000000a1';
const TITLE = 'Ação › «pergunta» ß ñ ü — 日本語';

async function text(ctx: Ctx): Promise<void> {
  startSettings(ctx, 'en');
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${SEEDED_ID}.json`), JSON.stringify({
    id: SEEDED_ID, title: TITLE, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
    messages: [{ id: 't-1', role: 'user', text: `Olá › ${TITLE}`, at: 0, status: 'done' }, { id: 't-2', role: 'assistant', text: 'Resposta com acentuação › «ok».', at: 0, status: 'done' }],
  }));
  const app = await ctx.launch(claudeChat());
  const { page } = app;
  const found: sx.Finding[] = [];
  // Each language, with the look, size and motion that the all-pairs set pairs it with: the home, the conversation with
  // its crumb, the running column and Settings, then the narrowest width.
  const sweep = [config(1440, 900, 'sala', 'en', 15, 'full'), config(1440, 900, 'manha', 'pt-BR', 18, 'reduced'), config(1440, 900, 'alto', 'es', 15, 'none'),
    config(1440, 900, 'sala', 'fr', 18, 'full'), config(1440, 900, 'manha', 'de', 18, 'full')];
  for (const c of sweep) {
    await apply(page, c);
    await scan(page, `${label(c)}, home`, found);
    await page.click(css('.list .item').hasText(TITLE));
    await page.waitFor('the crumb to name the conversation', `document.querySelector('.crumb b')?.textContent === ${JSON.stringify(TITLE)}`);
    await scan(page, `${label(c)}, conversation`, found);
    await click(page, '.run-btn');
    await pause(0.5);
    await scan(page, `${label(c)}, running column`, found);
    // Docked, the run button gives way to the column's tabs (board 5-15): the shortcut closes it at every width.
    await toggleRunning(page);
    await page.waitGone(css('.runcol'));
    await page.press('Control+,');
    await page.waitVisible(await page.named('heading', 'set.general'));
    await scan(page, `${label(c)}, settings`, found);
    await page.press('Escape');
    // The narrow window: the same conversation and its crumb, behind the menu button.
    await viewport(page, 720, 480);
    await scan(page, `${label({ ...c, width: 720, height: 480 })}, conversation`, found);
    await viewport(page, 1440, 900);
  }

  // The round trip: a new title goes to the engine, which writes it into the conversation's file; the file is read back as
  // UTF-8, and the screen, loaded again, shows the title whole in the list and in the crumb.
  await apply(page, sweep[0]!);
  const renamed = 'Renomeada › ação «ß» ñ ü — 日本語 ✓';
  await invoke(page, 'rename', { id: SEEDED_ID, title: renamed });
  const file = path.join(folder, `${SEEDED_ID}.json`);
  let stored = '';
  await eventually('the engine to write the new title', 10_000, () => {
    try {
      stored = (JSON.parse(readFileSync(file, 'utf8')) as { title?: string }).title ?? '';
    } catch {
      stored = '';
    }
    return stored === renamed;
  }).catch((error: Error) => { throw new Error(`${error.message}; the file holds the title ${JSON.stringify(stored)}`); });
  await page.reload();
  await page.waitVisible(css('.list .item').hasText(renamed));
  await page.click(css('.list .item').hasText(renamed));
  await page.waitFor('the crumb to show the new title', `document.querySelector('.crumb b')?.textContent === ${JSON.stringify(renamed)}`);
  await scan(page, 'round trip, conversation', found);

  // The planted twin: the garbled crumb that once reached the screen, put back by hand.
  await page.eval("(() => { const s = document.createElement('span'); s.className = 'sep'; s.textContent = '\\u00e2\\u20ac\\u00ba'; document.body.append(s); return true; })()");
  const twin: sx.Finding[] = [];
  await scan(page, 'planted', twin);
  caught('a crumb separator garbled into three characters (T1)', twin.some((f) => f.kind === 'T1'));
  ctx.notes.push(`${found.length} garbled texts in ${sweep.length * 5 + 1} screens`);
  sx.gate(ctx, 'text', found);
  await ctx.close(app);
}

/** The owner's own screens: two projects, conversations in Chat and in each project, a name and Dark Room. */
const OWNED: Array<[title: string, area: string, project?: string]> = [
  ['Quero uma reformulação completa do Iridium', 'project', 'iridium'],
  ['Configure o projeto para atualizar no momento certo', 'project', 'iridium'],
  ['Revisar o teste que falha às vezes', 'project', 'demo'],
  ['Explique a cota em palavras simples', 'chat'],
];

/** A turn that handed work to two conversations, then Faber's own run around it: Keep going's nudge, four reports passed
 * on and a question from another conversation, each answered with nothing to show, and the answer that closed the run. */
function busyMessages(at: number): object[] {
  const faber = (what: string, why: string, sent: string) => ({ kind: 'wake', actor: { who: 'faber' }, what, why, sent, ...(what === 'wake.keepGoing' ? { change: 'keepGoing' } : {}) });
  const started = (id: string, child: string) => ({ id, name: 'Conversation', input: { action: 'start', title: child }, ok: true, output: `{"childId":"${child}"}` });
  const messages: object[] = [
    { id: 'o0-q', role: 'user', text: 'Quero uma reformulação completa do Iridium, com a tela inicial nova e os testes em dia.', at, status: 'done' },
    { id: 'o0-a', role: 'assistant', at: at + 1000, status: 'done', vendor: 'claude', model: 'claude-opus-5-5', effort: 'high',
      text: 'Dividi o trabalho em duas partes, cada uma na sua conversa.', tools: [started('t1', 'o0c1'), started('t2', 'o0c2')] },
  ];
  [
    ['wake.keepGoing', 'act.why.keepGoing', 'Continue de onde parou.'],
    ['wake.childDone', 'act.why.childDone', 'Relatório: a tela inicial nova está pronta.'],
    ['wake.childDone', 'act.why.childDone', 'Relatório: a suíte passou na primeira parte.'],
    ['wake.childDone', 'act.why.childDone', 'Relatório: os testes de tela foram atualizados.'],
    ['wake.childDone', 'act.why.childDone', 'Relatório: nada mais a fazer nesta parte.'],
    ['wake.asked', 'act.why.asked', 'A outra conversa pergunta: posso apagar o tema antigo?'],
  ].forEach(([what, why, sent], n) => {
    const t = at + 60_000 * (n + 1);
    messages.push({ id: `o0-w${n}`, role: 'user', text: sent, at: t, status: 'done', wake: { why: what }, acts: [faber(what!, why!, sent!)] });
    messages.push({ id: `o0-r${n}`, role: 'assistant', at: t + 1000, finishedAt: t + 30_000, status: 'done', vendor: 'claude', model: 'claude-opus-5-5', effort: 'high',
      text: n === 5 ? 'As duas partes terminaram: a tela inicial nova está no ar e a suíte passa. Respondi à outra conversa que o tema antigo pode sair.' : '' });
  });
  return messages;
}

function seedOwner(ctx: Ctx): ReturnType<typeof claudeChat> {
  const git = gitProject(ctx);
  const projects = path.join(ctx.sandbox.data, 'projects.json');
  const list = JSON.parse(readFileSync(projects, 'utf8')) as object[];
  const iridium = path.join(ctx.sandbox.data, 'iridium');
  mkdirSync(iridium, { recursive: true });
  list.push({ id: 'iridium', name: 'Iridium', path: iridium });
  writeFileSync(projects, JSON.stringify(list));
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  const save = (id: string, body: object) => writeFileSync(path.join(folder, `${id}.json`), JSON.stringify(body));
  const now = Date.now();
  OWNED.forEach(([title, area, projectId], i) => {
    const at = now - 3_600_000 * (i + 1);
    // The first message is not the title, so an open conversation does not show its name a third time by itself.
    save(`o${i}`, {
      id: `o${i}`, title, area, sessions: {}, createdAt: at, updatedAt: at,
      messages: i === 0 ? busyMessages(at) : [{ id: `o${i}-q`, role: 'user', text: 'Uma pergunta.', at, status: 'done' }, { id: `o${i}-a`, role: 'assistant', text: 'Uma resposta curta.', at, status: 'done' }],
      ...(projectId ? { projectId } : {}),
      // The conversation the critique opens has an agent that reported its context, so the top bar's meter is in the photo.
      ...(i === 3 ? { context: { used: 150_000, window: 300_000 } } : {}),
    });
  });
  const child = (id: string, title: string, at: number, wait?: object) => save(id, {
    id, title, area: 'project', projectId: 'iridium', startedBy: 'o0', sessions: {}, createdAt: at, updatedAt: at,
    messages: [{ id: `${id}-q`, role: 'user', text: title, at, status: 'done' }, { id: `${id}-a`, role: 'assistant', text: 'Feito.', at, status: 'done', vendor: 'codex', model: 'gpt-6.1-terra' }],
    ...(wait ? { waitingOn: wait } : {}),
  });
  const at = now - 3_600_000 + 60_000;
  child('o0c1', 'Refazer a tela inicial', at);
  child('o0c2', 'Conferir os testes', at, { note: 'rodando a suíte', since: at, until: now + 86_400_000 });
  return { ...claudeChat(), ...git.launch };
}

/** No animation or transition runs, except the endless ones of the look's effects. */
async function rest(page: Page): Promise<void> {
  await pause(0.1);
  await page.waitFor('the page to rest', RESTING);
}

/** The fonts, the lists that animate in, and the black hole's entrance, which lights the scene within three seconds. */
async function settle(page: Page): Promise<void> {
  await page.eval('document.fonts.ready.then(() => true)');
  await pause(3.5);
  await rest(page);
}

/** V1, V2 and V3 on the screen as it is now. For V1 the screen is photographed twice without its letters, with and
 * without its art, and the difference under each text is the light the art adds there. */
async function compose(page: Page, at: string, found: sx.Finding[]): Promise<void> {
  const screen = await screenOf(page);
  const photo = async () => String((await page.cdp.call('Page.captureScreenshot', { format: 'png' })).data);
  if (await page.eval('window.__sx.hasArt()')) {
    await page.eval("window.__sx.hide('text')");
    await pause(0.1);
    const withArt = await photo();
    await page.eval("window.__sx.hide('text art')");
    await pause(0.1);
    const without = await photo();
    await page.eval("window.__sx.hide('')");
    // The letters come back in one step; nothing may still be fading in when the screen is photographed next.
    await rest(page);
    const lit = await page.eval<Array<{ element?: string; text?: string; light?: number }>>(`window.__sx.light(${JSON.stringify(withArt)}, ${JSON.stringify(without)})`);
    for (const [element, metric] of sx.artProblems(lit)) found.push(sx.finding('V1', screen, 'art', element, at, metric));
  }
  // The project title intentionally appears in the breadcrumb, the sidebar and the heading.
  const seen = (await page.eval<Array<[string, string]>>('window.__sx.texts()')).filter(([element]) => element !== 'b.crumb-project');
  const labels = [...OWNED.map(([title]) => title), 'Demo', 'Iridium', ...(await page.eval<string[]>('window.__sx.headings()'))];
  for (const [name, metric] of sx.repeated(seen, labels)) found.push(sx.finding('V2', screen, 'text', name, at, metric));
  for (const [grid, metric] of sx.uneven(await page.eval('window.__sx.columns()'))) found.push(sx.finding('V3', screen, 'columns', grid, at, metric));
}

/** The planted twins, on a project's home: text over lit art, the project's name three more times and uneven columns. */
async function compositionTwins(page: Page): Promise<void> {
  await page.eval(`(() => { const art = document.createElement('div'); art.dataset.sxArt = ''; art.id = 'sx-twin-art';
    art.style.cssText = 'position:fixed;left:700px;top:480px;width:460px;height:64px;background:#fff;z-index:40;pointer-events:none';
    const p = document.createElement('p'); p.id = 'sx-twin-text'; p.textContent = 'Texto legível sobre a arte';
    p.style.cssText = 'position:fixed;left:720px;top:496px;margin:0;font:600 24px/1.3 sans-serif;color:#fff;z-index:41;pointer-events:none';
    document.body.append(art, p);
    for (let i = 0; i < 3; i++) { const s = document.createElement('span'); s.className = 'sx-twin-name'; s.textContent = 'Demo';
      s.style.cssText = 'position:fixed;left:' + (400 + i * 80) + 'px;top:120px;z-index:41'; document.body.append(s); }
    const g = document.createElement('div'); g.id = 'sx-twin-grid';
    g.style.cssText = 'position:fixed;left:400px;top:600px;width:640px;display:grid;grid-template-columns:300px 300px;gap:40px;z-index:41';
    g.innerHTML = '<div><div style="height:160px"></div></div><div><div style="height:200px"></div></div>';
    document.body.append(g); return true; })()`);
  await pause(0.3);
  const twin: sx.Finding[] = [];
  try {
    await compose(page, 'planted', twin);
  } finally {
    await page.eval("document.querySelectorAll('#sx-twin-art, #sx-twin-text, .sx-twin-name, #sx-twin-grid').forEach((el) => el.remove()); true");
  }
  const seen = twin.map((f) => `${f.kind} ${f.element} ${f.metric}`).join(', ');
  caught(`a line of text on lit art (V1), found ${seen}`, twin.some((f) => f.kind === 'V1' && f.element === 'p'));
  caught(`the project's name three more times (V2), found ${seen}`, twin.some((f) => f.kind === 'V2' && f.element === 'demo' && f.metric.includes('span.sx-twin-name')));
  caught(`two columns that end 40 px apart (V3), found ${seen}`, twin.some((f) => f.kind === 'V3' && f.element === 'div' && f.metric.includes('40 px')));
}

async function composition(ctx: Ctx): Promise<void> {
  const app: Opened = await ctx.launch(seedOwner(ctx));
  const { page } = app;
  // The owner's language and name, saved through the app's own command, then the screen again.
  await invoke(page, 'save_settings', { patch: { language: 'pt-BR', userName: 'Erick' } });
  await page.reload();
  await page.waitFor("the owner's language", "document.documentElement.lang === 'pt-BR'");
  await systemMotion(page, false);
  // The effects rest while another app has the focus; the hidden test window never has it on its own.
  await focus(page, true);
  await inject(page);
  const found: sx.Finding[] = [];
  const chat = (await page.named('button', 'area.chat')).exact();
  const projects = (await page.named('button', 'area.projects')).exact();
  const judged = async (at: string, what: string, shot: string) => {
    await settle(page);
    await compose(page, `${at}, ${what}`, found);
    await ctx.shot(app, shot);
  };
  for (const [width, height] of [[1920, 1080], [1280, 800]] as const) {
    await viewport(page, width, height);
    const size = `${width}x${height}`;
    const at = label(config(width, height, 'sala', 'pt-BR', 15, 'full'));
    await page.click(chat);
    // A new conversation, whatever the last turn of the loop left open.
    await page.press('Control+n');
    await page.waitVisible(css('.hello'));
    await judged(at, 'chat home', `critique-chat-home-${size}`);

    await page.click(projects);
    await page.click(css('.prow .item').hasText('Demo'));
    await page.waitVisible(css('.welcome-grid .hello'));
    await judged(at, 'project home', `critique-project-home-${size}`);

    await page.click(chat);
    await page.click(css('.list .item').hasText(OWNED[3]![0]));
    await page.waitVisible(css('.col > article.ai'));
    await judged(at, 'conversation', `critique-conversation-${size}`);

    await page.click(projects);
    await page.click(css('.prow .item').hasText('Iridium'));
    await page.click(css('.item').hasText(OWNED[0]![0]));
    await page.waitVisible(css('.col > article.ai'));
    await judged(at, 'project conversation', `critique-project-conversation-${size}`);

    // The command box over an open project conversation, where it lists the most actions.
    if (width === 1280) {
      await page.press('Control+k');
      // The footer of key hints is decorative (aria-hidden), so it is counted, not asked to be visible.
      await page.waitVisible(css('.pal .pal-row'));
      await page.waitCount(css('.pal .pal-foot'), 1);
      await settle(page);
      await ctx.shot(app, 'palette-open');
      await page.press('Escape');
      await page.waitGone(css('.pal-scrim'));
    }

    await page.press('Control+,');
    await page.waitVisible(await page.named('heading', 'set.general'));
    await judged(at, 'settings', `critique-settings-${size}`);
    await page.press('Escape');
  }
  await viewport(page, 1920, 1080);
  await page.click(projects);
  await page.click(css('.prow .item').hasText('Demo'));
  await page.waitVisible(css('.welcome-grid .hello'));
  await settle(page);
  await compositionTwins(page);
  sx.gate(ctx, 'composition', found);
  await ctx.close(app);
}

export const scenarios: Scenario[] = [
  { name: 'sentinel: panels move through frames, and reduced motion moves nothing', run: motion },
  { name: 'sentinel: catalog card controls fade on hover and keyboard focus', run: catalogControls },
  { name: 'sentinel: the native select picker opens and dismisses through real frames', run: nativePicker },
  { name: 'sentinel: a permission card arrives through frames', run: permission },
  { name: 'sentinel: the composer grows and shrinks, and the end of the thread stays clear', run: composerAndEnd },
  { name: 'sentinel: no text is garbled in five languages, and titles survive the engine\'s files', run: text },
  { name: 'sentinel: the main screens keep their composition, at 1920x1080 and 1280x800', run: composition },
];
