// Ported from testkit/src/screen/menus.rs (R123): the browser's own menu never shows, and Faber's short menus open where
// they help.
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, startSettings } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

/** A point near the left edge of `.main` whose element, up to `.main`, holds no text of its own and is no field, button,
 * link, paragraph or focusable row: the empty margin beside the thread. */
const EMPTY_SPOT = `(() => {
  const m = document.querySelector('.main'); const r = m.getBoundingClientRect();
  const own = (n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
  const busy = 'p,li,button,a,input,textarea,select,[contenteditable],[tabindex],img,svg';
  for (const fy of [0.1, 0.25, 0.4, 0.55, 0.7]) for (const dx of [6, 16]) {
    const x = r.left + dx, y = r.top + r.height * fy, el = document.elementFromPoint(x, y);
    if (!el || !m.contains(el)) continue;
    let ok = true;
    for (let n = el; n; n = n.parentElement) { if (own(n) || n.matches(busy)) { ok = false; break; } if (n === m) break; }
    if (ok) return { x, y };
  }
  return null;
})()`;

const menuWords = (page: Page) => page.eval<string>("JSON.stringify([...document.querySelectorAll('.cmenu:not(.leaving) [role=menuitem]')].map((b) => b.textContent))");
const menuGone = (page: Page) => page.waitFor('the menu to leave', "!document.querySelector('.cmenu')");

export const scenarios: Scenario[] = [
  {
    name: "right-click opens Faber's short menus on a chat and a text field, and nothing anywhere else",
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await ask(page, QUESTION);
      await page.waitVisible(css('.list .crow .item').hasText(QUESTION));
      // What the page decided about every right-click after Faber's own handlers: the browser's menu is stopped in all of them.
      await page.eval("window.__rc = []; window.addEventListener('contextmenu', (e) => window.__rc.push(e.defaultPrevented)); true");
      const item = (words: string) => css('.cmenu [role=menuitem]').hasText(words);
      const openMenu = async () => {
        await page.rightClick(css('.list .crow'));
        await page.waitVisible(css('.cmenu'));
      };

      // A chat in the sidebar: Rename, Pin, Export, Move to group, Archive, Delete.
      await openMenu();
      const [rename, pin, exportIt, move, archive, remove] = await Promise.all(
        ['menu.rename', 'menu.pin', 'menu.export', 'menu.moveToGroup', 'menu.archive', 'menu.delete'].map((key) => page.textOf(key)),
      );
      equal(await menuWords(page), JSON.stringify([rename, pin, exportIt, move, archive, remove]), 'the menu of a chat');
      // The animation has settled when the shot is taken.
      await pause(0.4);
      await ctx.shot(app, 'chat-menu');
      await page.press('Escape');
      await menuGone(page);

      // Rename turns the row into a text box that keeps what is typed.
      await openMenu();
      await page.click(item(rename!));
      const box = css('.list .crow input.rename');
      await page.waitVisible(box);
      await page.fill(box, 'The blue sky');
      await page.press('Enter');
      await page.waitVisible(css('.list .crow .item').hasText('The blue sky'));

      // Archive takes the open chat off the list, and one line with Unarchive takes the composer's place until it comes back.
      await openMenu();
      await page.click(item(archive!));
      await page.waitVisible(css('.archived-bar'));
      await page.waitGone(css('.list .crow'));
      equal(await page.count(css('.dock .composer')), 0, 'composers of an archived chat');
      await menuGone(page);
      await ctx.shot(app, 'archived');
      await page.click(css('.archived-bar button').hasText(await page.textOf('menu.unarchive')));
      await page.waitVisible(css('.list .crow .item').hasText('The blue sky'));
      await page.waitVisible(css('.dock .composer'));

      // The title bar, the sidebar footer and an empty spot of the main area show nothing at all.
      for (const place of ['header.top', '.side-foot']) {
        await page.rightClick(css(place));
        await pause(0.15);
        equal(await page.count(css('.cmenu')), 0, `menus after a right-click on ${place}`);
      }
      // The middle of the main area holds the thread now, whose messages and Faber rows have menus of their own.
      const spot = await page.eval<{ x: number; y: number } | null>(EMPTY_SPOT);
      ensure(spot, 'no empty spot in .main to right-click: every probe landed on text, a field or a button');
      await page.cdp.clickAt(spot.x, spot.y, 'right');
      await pause(0.15);
      equal(await page.count(css('.cmenu')), 0, 'menus after a right-click on an empty spot of .main');

      // A text field: Cut, Copy, Paste, Select all, working through the real clipboard.
      const composer = await page.labelled('composer.message');
      await page.fill(composer, 'hello world');
      await page.rightClick(composer);
      await page.waitVisible(css('.cmenu'));
      const words = await Promise.all(['menu.cut', 'menu.copy', 'menu.paste', 'menu.selectAll'].map((key) => page.textOf(key)));
      equal(await menuWords(page), JSON.stringify(words), 'the menu of a text field');
      await pause(0.4);
      await ctx.shot(app, 'text-menu');
      await page.click(item(words[3]!));
      await page.rightClick(composer);
      await page.waitVisible(css('.cmenu'));
      await page.click(item(words[1]!));
      // The cursor goes after the copied text, so Paste adds to it instead of replacing it.
      await page.eval("(() => { const t = document.querySelector('.composer textarea'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); })()");
      await page.rightClick(composer);
      await page.waitVisible(css('.cmenu'));
      await page.click(item(words[2]!));
      await page.waitFor('the pasted text', "document.querySelector('.composer textarea').value === 'hello worldhello world'");

      const seen = await page.eval<boolean[]>('window.__rc');
      ensure(seen.length > 0 && seen.every((stopped) => stopped === true), `every right-click must be stopped, saw ${JSON.stringify(seen)}`);
    },
  },
];
