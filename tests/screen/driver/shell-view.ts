// Where the parts of the shell are, and the checks that hold at every width (testkit/src/screen/shell.rs).
import { ensure, equal } from './helpers.ts';
import { css, type Page } from './page.ts';

/** Each part's box and whether it is drawn, and what sticks out past the right edge. */
const SHELL = `(() => {
  const box = (selector) => {
    const e = document.querySelector(selector);
    if (!e) return null;
    const b = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom, shown: s.display !== 'none' && s.visibility !== 'hidden' };
  };
  // Whether a control can be used: the element on top at its centre is the control itself, nothing clips it away, and no
  // dialog has made it inert.
  const reach = (selector, scroll) => {
    const e = document.querySelector(selector);
    if (!e) return null;
    if (scroll) e.scrollIntoView({ block: 'nearest' });
    const b = e.getBoundingClientRect();
    const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    let clipped = false;
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const r = p.getBoundingClientRect();
      if (b.x < r.x - 0.5 || b.right > r.right + 0.5 || b.y < r.y - 0.5 || b.bottom > r.bottom + 0.5) clipped = true;
    }
    return { hit: !!top && e.contains(top), inert: !!e.closest('[inert]'), clipped };
  };
  const past = [...document.querySelectorAll('header.top *, .shell *')]
    .filter((e) => { const s = getComputedStyle(e); return !e.closest('.ambient, .scrim') && s.display !== 'none' && s.position !== 'fixed' && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > innerWidth + 0.5; })
    .map((e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || e.tagName));
  return {
    page: document.documentElement.scrollWidth <= innerWidth,
    past,
    title: box('header.top'),
    side: box('.side'),
    topbar: box('.topbar'),
    // The new conversation has no top bar (board 2-04): its way to the running column is the tray at the foot of the sidebar.
    // The footer is the way to the column on a new chat (board 1-03: its running rows show only when something runs).
    run: box('.run-btn') || box('.side-foot'),
    view: { w: innerWidth, h: innerHeight },
    main: box('.main'),
    col: box('.thread .col'),
    docked: box('.shell > .runcol'),
    over: box('.work > .runcol'),
    composer: box('.dock .composer') || box('.composer'),
    reach: {
      composer: reach(document.querySelector('.dock .composer') ? '.dock .composer' : '.composer', true),
      run: reach('.run-btn') || reach('.side-foot'),
      close: reach('.runcol .dock-close'),
    },
    modal: (document.querySelector('.runcol') || {}).getAttribute ? document.querySelector('.runcol').getAttribute('aria-modal') : null,
    focusIn: !!document.activeElement && !!document.activeElement.closest('.runcol'),
  };
})()`;

type Box = { x: number; y: number; w: number; h: number; r: number; b: number; shown: boolean };
type Reach = { hit: boolean; inert: boolean; clipped: boolean };
export type Shell = {
  page: boolean; past: string[]; title: Box; side: Box | null; topbar: Box | null; run: Box | null; view: { w: number; h: number };
  main: Box | null; col: Box | null; docked: Box | null; over: Box | null; composer: Box | null;
  reach: { composer: Reach | null; run: Reach | null; close: Reach | null }; modal: string | null; focusIn: boolean;
};

export const shell = (page: Page): Promise<Shell> => page.eval<Shell>(SHELL);

/** The window width from which the column sits beside the stage: the 264 px sidebar, the column's 300 px minimum and the
 * stage's 440 px with its 9 px gap and the 2 px of the window's outline (`dockable` in ui/layout.ts). */
export const DOCKS_FROM = 1015;

export async function runButton(page: Page): Promise<void> {
  const button = css('.run-btn');
  // The new conversation has no top bar (board 2-04): its column opens and closes with the shortcut, and by the tray.
  if ((await page.count(button)) === 0) await page.press('Control+.');
  else await page.click(button);
}

/** Closes the column the way the width allows: the button beside the stage, its own close button over it. */
export async function closeColumn(page: Page, width: number): Promise<void> {
  if (width >= DOCKS_FROM) await runButton(page);
  else await page.click(await page.named('button', 'run.close'));
  // A retained exit is inert before its content is released; the next layout starts after removal.
  await page.waitCount(css('.runcol'), 0);
}

/** Nothing sticks out, the bars have their heights, the sidebar sits where the width says, and the composer and the run
 * button are there and can be used. `modal`: a dialog is open over them, so they are out of reach on purpose. */
export function checkShell(at: string, seen: Shell, width: number, modal: boolean): void {
  ensure(seen.page, `${at}: the page scrolls sideways`);
  ensure(seen.past.length === 0, `${at}: these stick out past the right edge: ${seen.past.join(', ')}`);
  equal(seen.title.h, 44, `${at}: the title bar`);
  // Only the new conversation has no top bar, as the board draws it; every other screen has one at its height.
  const greeting = seen.topbar === null;
  if (greeting) ensure(seen.col === null, `${at}: a conversation without a top bar`);
  else equal(seen.topbar?.h, seen.col === null ? 52 : seen.view.h <= 540 ? 40 : 48, `${at}: the top bar`);
  if (width >= 900) equal(seen.side?.w, 264, `${at}: the sidebar`);
  else ensure(!seen.side?.shown, `${at}: the sidebar should be behind its button`);
  for (const part of ['composer', 'run'] as const) {
    // The tray that opens the column is in the sidebar, which sits behind its button under 900 px.
    if (part === 'run' && greeting && width < 900) continue;
    const box = seen[part];
    ensure(box, `${at}: the ${part} is missing`);
    ensure(box.x >= -0.5 && box.r <= seen.view.w + 0.5 && box.b <= seen.view.h + 0.5, `${at}: the ${part} is cut off: ${JSON.stringify(box)}`);
    const reach = seen.reach[part];
    if (modal) ensure(reach?.inert, `${at}: a modal dialog is open, so the ${part} should be inert: ${JSON.stringify(reach)}`);
    else ensure(reach && !reach.inert && reach.hit && !reach.clipped, `${at}: the ${part} cannot be used (inert, covered or clipped): ${JSON.stringify(reach)}`);
  }
  const close = seen.reach.close;
  ensure(close === null || (close.hit && !close.clipped && !close.inert), `${at}: the column's close button cannot be used: ${JSON.stringify(close)}`);
  ensure(seen.col === null || seen.col.w <= 760.5, `${at}: the reading column is ${seen.col?.w}`);
}
