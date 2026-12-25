// Ported from testkit/src/screen/app.rs: what the idle app costs, read from the system's process list.
import { css, type Page } from '../driver/page.ts';
import type { Ctx, Opened } from '../driver/app.ts';
import { claudeChat, ensure, equal, focus, openAppearance, pause, type Scenario, startSettings, systemMotion, useLook } from '../driver/helpers.ts';

/** The product limit is 500 MB; this check fails at 400 MB (R125), a safety net and not a goal. */
const BUDGET_MB = 400;

async function pickLook(page: Page, id: string): Promise<void> {
  await page.click(await page.named('button', `look.${id}.name`));
  if ((await page.eval('document.documentElement.dataset.base')) !== id) await useLook(page);
  await page.waitFor(`the ${id} look`, `document.documentElement.dataset.base === '${id}'`);
}

/** The loom's processor cost, focused and not: a note, never a verdict. */
async function loomCost(ctx: Ctx, app: Opened): Promise<void> {
  const spent: number[] = [];
  for (const focused of [true, false]) {
    await focus(app.page, focused);
    const before = await ctx.cpuMs(app);
    await pause(6);
    spent.push(((await ctx.cpuMs(app)) - before) / 60);
  }
  ctx.notes.push(`Workshop loom, processor of one core: focused ${spent[0]?.toFixed(1)}%, unfocused ${spent[1]?.toFixed(1)}%`);
}

async function idleMemory(ctx: Ctx, reduce: boolean): Promise<void> {
  startSettings(ctx, 'en');
  const app = await ctx.launch(claudeChat());
  const { page } = app;
  // A machine that turns animations off (a CI runner does) must not change what this scenario is about.
  await systemMotion(page, reduce);
  await page.waitFor('the emulated motion preference to reach the screen', `document.documentElement.dataset.motion === '${reduce ? 'reduced' : 'full'}'`);
  const title = await page.named('heading', 'empty.chatTitle');
  await page.waitVisible(title);
  // Dark Room's new conversation is still (2-04); Workshop keeps its loom there, the moving part this scenario measures.
  equal(await page.count(css('.amb-beam .dust')), 0, 'the Dark Room new conversation shows no dust');
  await openAppearance(page);
  await pickLook(page, 'oficina');
  await page.click(await page.named('button', 'set.back'));
  await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
  await page.cdp.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.waitFor('the loom to be drawn', "getComputedStyle(document.querySelector('.amb-loom')).display !== 'none'");
  const states = "[...new Set(getComputedStyle(document.querySelector('.loom-shuttle')).animationPlayState.split(', '))].join(', ')";
  const place = "document.querySelector('.loom-shuttle').getBoundingClientRect().x";
  const hide = (on: boolean) => page.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
  // The test window stays hidden and never takes the focus; this scenario sets both explicitly.
  await hide(false);
  await focus(page, true);
  if (reduce) {
    equal(await page.eval("getComputedStyle(document.querySelector('.loom-shuttle')).animationName"), 'none', 'the loom stands still under reduced motion');
  } else {
    equal(await page.eval(states), 'running', 'the loom crosses in a visible, focused window');
    const first = await page.eval(place);
    await pause(0.5);
    const then = await page.eval(place);
    ensure(first !== then, `the loom should move over half a second, stayed at ${then}`);
    await hide(true);
    const stopped = await page.eval(states);
    await hide(false);
    equal(stopped, 'paused', 'the loom stops while the window is hidden');
    await focus(page, false);
    const blurred = await page.eval(states);
    await focus(page, true);
    equal(blurred, 'paused', 'the loom stops while another app has the focus');
    await loomCost(ctx, app);
  }
  await pause(10);
  const mb = await ctx.memoryMb(app);
  ctx.notes.push(`idle on the new conversation with the loom (${reduce ? 'reduced' : 'full'} motion): ${mb.toFixed(0)} MB`);
  ensure(mb <= BUDGET_MB, `${mb.toFixed(0)} MB is over the ${BUDGET_MB} MB budget`);
}

export const scenarios: Scenario[] = [
  { name: 'with no CLI running, Faber stays within its memory budget', run: (ctx) => idleMemory(ctx, false) },
  { name: 'with reduced motion on, the dust stays off and Faber stays within its memory budget', run: (ctx) => idleMemory(ctx, true) },
];
