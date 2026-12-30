// Ported from testkit/src/screen/app.rs: a permission button must not move under a held click.
import { askTwoWrites, twoWrites } from '../driver/cards.ts';
import type { Ctx } from '../driver/app.ts';
import { equal, pause, type Scenario, setSize, startSettings, systemMotion } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

async function heldClick(ctx: Ctx, width: number, language: string, reduce: boolean): Promise<void> {
  startSettings(ctx, language);
  const app = await ctx.launch(twoWrites(ctx));
  const { page } = app;
  await setSize(page, width, 900);
  await systemMotion(page, reduce);
  const motion = reduce ? 'reduced' : 'full';
  await page.waitFor('the requested motion mode', `document.documentElement.dataset.motion === '${motion}'`);
  equal(await page.eval('window.innerWidth'), width, 'the held permission test uses its requested viewport');
  // The person goes on typing until the press, however slow the PC is: the column opens by itself 1.5 s after the last key.
  await page.eval("window.heldTyping = setInterval(() => document.querySelector('textarea')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })), 200)");
  await askTwoWrites(page);
  equal(await page.count(css('.runcol')), 0, 'the permission click begins before automatic opening');
  const target = css('article .ask').hasText('a.txt').role('button', await page.textOf('ask.allow')).exact();
  await page.hover(target);
  await page.hover(target);
  const { x, y } = await page.on<{ x: number; y: number }>(target, 'attached', 'const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};');
  const mouse = (type: string, buttons: number) => page.cdp.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
  let columns = -1;
  await mouse('mousePressed', 1);
  await page.eval('clearInterval(window.heldTyping)');
  try {
    // Cross the 1.5 s typing pause and the column's entry motion while the real button stays pressed.
    await pause(2.2);
    columns = await page.count(css('.runcol'));
  } finally {
    await mouse('mouseReleased', 0);
  }
  equal(columns, 0, 'automatic opening must not move a permission button during a held click');
  await page.waitVisible(css('article .ask').hasText('b.txt'));
  await page.waitVisible(css('.runcol .ask').hasText('b.txt'));
  ctx.notes.push(`held permission: viewport ${width}px, locale ${language}, motion ${motion}`);
  // The assertion above covers opening; capture the column after its existing entrance finishes.
  await pause(0.7);
  await ctx.shot(app, `held-permission-${width}-${language}`);
  await page.cdp.call('Emulation.clearDeviceMetricsOverride');
}

export const scenarios: Scenario[] = [
  { name: 'running column: a held permission click waits for release before automatic opening', run: (ctx) => heldClick(ctx, 1440, 'en', false) },
  { name: 'running column: a held permission click works at 720 px in German with reduced motion', run: (ctx) => heldClick(ctx, 720, 'de', true) },
];
