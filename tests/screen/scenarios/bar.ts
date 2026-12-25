// The top bar is the window's title bar, and Windows keeps its mouse from the page. So what opens over it must say it is no
// title bar, and a press on it must still close what a press outside closes. The DevTools mouse goes around Windows: here
// Windows itself is asked (../driver/mouse.ps1). With the real mouse: tests/node/desktop/bar.proof.mjs.
import type { Ctx } from '../driver/app.ts';
import { ask, claudeChat, ensure, equal, eventually, QUESTION, type Scenario, startSettings } from '../driver/helpers.ts';
import { type Mouse, mouseOver } from '../driver/mouse.ts';
import { css, type Page } from '../driver/page.ts';

type Spot = { x: number; y: number; bar: boolean; what: string };

/** Points along the bar with what is drawn on top there: empty bar, which drags, or anything else, which is clicked. The edge that
 * resizes the window and the backdrop of a dialog are left out. */
const SPOTS = `(() => {
  const spots = [];
  const at = (x, y) => document.elementFromPoint(x, y);
  for (const y of [14, 22, 34]) for (let x = 14; x < innerWidth - 14; x += 18) {
    const el = at(x, y);
    if (!el || [at(x - 3, y), at(x + 3, y), at(x, y - 3), at(x, y + 3)].some((near) => near !== el)) continue;
    const dialog = el.closest('dialog')?.getBoundingClientRect();
    if (dialog && (y < dialog.top || x < dialog.left || x > dialog.right)) continue;
    spots.push({ x, y, bar: el.matches('[data-tauri-drag-region]'), what: el.tagName + '.' + el.className });
  }
  return spots;
})()`;

/** Windows drags by the empty bar and by nothing else. `over`: something of this selector does lie over the bar now. */
async function agrees(page: Page, mouse: Mouse, what: string, over?: string): Promise<Spot[]> {
  let spots: Spot[] = [];
  let wrong: Spot[] = [];
  await eventually(`Windows and the page to agree on the bar with ${what}`, 5_000, async () => {
    spots = await page.eval<Spot[]>(SPOTS);
    const hits = await mouse.hit(spots.map(({ x, y }) => [x, y] as const));
    wrong = spots.filter(({ bar }, i) => hits[i] !== (bar ? 2 : 1));
    return spots.length > 0 && wrong.length === 0;
  }).catch((error: Error) => {
    throw new Error(`${error.message}: ${wrong.length} of ${spots.length} points, as ${JSON.stringify(wrong[0])}`);
  });
  if (over) ensure(await page.eval(`${SPOTS}.some(({ x, y }) => document.elementFromPoint(x, y).closest(${JSON.stringify(over)}))`), `${what} does not reach the bar, so this proves nothing`);
  return spots;
}

/** Opens a chat's own right-click menu where the person's mouse would be: over the bar when they click near the top. */
const chatMenu = (page: Page, x: number, y: number) => page.eval(`document.querySelector('.list .crow').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: ${x}, clientY: ${y} }))`);

/** Everything, with the bar pressed the way `press` does it. `real` goes on with the page as it was left. */
export async function overTheBar(ctx: Ctx, press: (mouse: Mouse, x: number, y: number) => Promise<unknown>, real?: (page: Page, mouse: Mouse, empty: Spot) => Promise<void>): Promise<void> {
  startSettings(ctx, 'en');
  const app = await ctx.launch(claudeChat());
  const { page } = app;
  const mouse = await mouseOver(app.pid);
  try {
    await ask(page, QUESTION);
    await page.waitVisible(css('.list .crow .item').hasText(QUESTION));
    const plain = await agrees(page, mouse, 'nothing over it');
    const free = plain.filter(({ bar, y }) => bar && y === 22);
    const empty = free[free.length >> 1]!;
    ensure(empty, 'the bar has room to drag it by');

    await chatMenu(page, 300, 10);
    await page.waitVisible(css('.cmenu'));
    await agrees(page, mouse, 'a right-click menu', '.cmenu');
    await ctx.shot(app, 'bar-menu');
    await page.press('Escape');
    await page.waitGone(css('.cmenu'));

    // The model list and a dialog reach the bar in a low window: here they are only moved or grown to it.
    await page.click(css('.composer .model-chip'));
    await page.waitVisible(css('.model-menu'));
    await agrees(page, mouse, 'the list of models under it');
    await page.eval("document.head.insertAdjacentHTML('beforeend', '<style id=low>.model-menu { top: 8px !important } dialog { height: 100dvh }</style>')");
    await agrees(page, mouse, 'the list of models', '.model-menu');
    await page.press('Escape');
    await page.waitGone(css('.model-menu'));
    await page.click(css('.side-foot [data-restore=settings]'));
    await page.click(await page.named('button', 'set.nav.about'));
    await page.click(await page.named('button', 'report.action'));
    await page.waitVisible(css('dialog'));
    await agrees(page, mouse, 'a dialog', 'dialog');
    await page.press('Escape');
    await page.waitGone(css('dialog'));
    await page.eval("document.getElementById('low').remove()");
    await page.press('Escape');
    await page.waitVisible(css('.composer .model-chip'));
    // What opens under the bar leaves it to be dragged.
    await page.press('Control+K');
    await page.waitVisible(css('.pal-scrim'));
    await agrees(page, mouse, 'the palette under it');
    await page.press('Escape');
    await page.waitGone(css('.pal-scrim'));

    const closes = async (what: string, open: () => Promise<unknown>, panel: string) => {
      await open();
      await page.waitVisible(css(panel));
      await page.eval("window.__held = document.activeElement; true");
      await press(mouse, empty.x, empty.y);
      await page.waitGone(css(panel)).catch(() => { throw new Error(`a press on the bar leaves ${what} open`); });
    };
    await closes('a right-click menu', () => chatMenu(page, 300, 300), '.cmenu');
    await closes('the list of models', () => page.click(css('.composer .model-chip')), '.model-menu');
    await closes('the menu of permissions', () => page.click(css('.composer .permission-chip button')), '.st-menu');
    if (await page.count(css('.ctx'))) await closes('the context reading', () => page.click(css('.ctx')), '.ctx-panel');
    else ctx.notes.push('no context reading');
    // A press on the bar is no press on the page: the words being typed keep the focus.
    await page.click(css('.composer textarea'));
    await press(mouse, empty.x, empty.y);
    equal(await page.eval("document.activeElement === document.querySelector('.composer textarea')"), true, 'the message box keeps the focus');
    await real?.(page, mouse, empty);
  } finally {
    mouse.close();
  }
}

export const scenarios: Scenario[] = process.platform !== 'win32' ? [] : [
  {
    name: 'what opens over the top bar is clicked, and a press on the bar closes it',
    async run(ctx) {
      // Rust's window had no title bar of Windows: it is no reference for this one.
      if (ctx.target.kind === 'program') return;
      await overTheBar(ctx, (mouse, x, y) => mouse.do('middle', x, y));
    },
  },
];
