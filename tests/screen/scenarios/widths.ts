// Ported from testkit/src/screen/shell.rs: the layout follows the window's width, also with larger text.
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { checkShell, closeColumn, DOCKS_FROM, runButton, shell } from '../driver/shell-view.ts';

const SIZES = [[1440, 900], [1100, 700], [DOCKS_FROM, 700], [DOCKS_FROM - 1, 700], [900, 700], [899, 700], [720, 480]] as const;

export const scenarios: Scenario[] = [
  {
    name: 'the layout follows the width, from 720 to 1440, and the running column fits each one',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await ask(page, QUESTION);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      for (const [width, height] of SIZES) {
        await setSize(page, width, height);
        const at = `${width}x${height}`;
        const closed = await shell(page);
        checkShell(at, closed, width, false);
        ensure(closed.docked === null && closed.over === null, `${at}: the column starts closed`);
        // Opened by the person.
        await runButton(page);
        await page.waitVisible(css('.runcol'));
        await pause(0.45);
        const open = await shell(page);
        checkShell(`${at}, column open`, open, width, width < DOCKS_FROM);
        if (width === 1440) {
          // Nothing runs: the column shows Curioso, 64 px, and his drawing does not move.
          const peek = await page.eval<{ w: number; h: number; still: boolean }>(
            "(() => { const s = document.querySelector('.rc-empty svg'); const r = s.getBoundingClientRect(); return { w: r.width, h: r.height, still: getComputedStyle(s).animationName === 'none' && document.getAnimations().every((a) => !s.contains(a.effect.target)) }; })()");
          ensure(peek.w === 64 && peek.h === 64, `Curioso in the empty column is ${peek.w}x${peek.h}`);
          ensure(peek.still, 'Curioso is still');
        }
        if (width >= DOCKS_FROM) {
          // The room beside the 760 px reading column (the window less the sidebar and 800 px), 360 to 560 px, with the
          // 8 px of frame on each side of the column.
          equal((open.docked?.w ?? NaN) + 16, Math.min(Math.max(360, Math.min(560, width - 264 - 800)), width - 264 - 451), `${at}: the docked column`);
          ensure((open.main?.w ?? 0) >= 439.5, `${at}: the stage is ${open.main?.w} px`);
          ensure(open.modal === null, `${at}: a docked column is not a dialog`);
        } else {
          ensure(open.over, `${at}: the column should lie over the stage`);
          ensure(open.composer && open.over.b <= open.composer.y + 0.5, `${at}: the column reaches the composer: ${JSON.stringify(open.over)}`);
          equal(open.modal, 'true', `${at}: opened by the user, the column is modal`);
          ensure(open.focusIn, `${at}: focus should move into the column`);
        }
        await ctx.shot(app, `shell-${width}-column`);
        await closeColumn(page, width);
        if (width < 900) {
          // The sidebar is a modal dialog behind its button; Esc closes it and focus goes back to the button.
          await page.click(await page.named('button', 'side.show'));
          await page.waitVisible(css('.side.shown'));
          await pause(0.3);
          await ctx.shot(app, `shell-${width}-sidebar`);
          equal(await page.attr(css('.side.shown'), 'aria-modal'), 'true', `${at}: the sidebar overlay is modal`);
          await page.press('Escape');
          await page.waitGone(css('.side.shown'));
          equal(await page.eval("document.activeElement === document.querySelector('.top .side-toggle')"), true, 'focus goes back to the menu button');
        }
      }
      // The window narrows and widens while the column and the sidebar are open: each follows, and the controls work again.
      await setSize(page, 1440, 900);
      await runButton(page);
      await page.waitVisible(css('.shell > .runcol'));
      await setSize(page, 1000, 700);
      await page.waitVisible(css('.work > .runcol'));
      checkShell('1440 narrowed to 1000, column open', await shell(page), 1000, true);
      await setSize(page, 1440, 900);
      await page.waitVisible(css('.shell > .runcol'));
      await closeColumn(page, 1440);
      await setSize(page, 720, 480);
      await page.click(await page.named('button', 'side.show'));
      await page.waitVisible(css('.side.shown'));
      await setSize(page, 1000, 700);
      await page.waitGone(css('.side.shown'));
      checkShell('720 widened to 1000, sidebar was open', await shell(page), 1000, false);
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
    },
  },
  {
    name: 'a larger text size still fits every width',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala', textSize: 18 }, tutorialDone: true });
      const { page } = await ctx.launch(claudeChat());
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      equal(await page.eval('parseFloat(getComputedStyle(document.body).fontSize)'), 18, 'the text size');
      for (const [width, height] of SIZES) {
        await setSize(page, width, height);
        await pause(0.45); // As below: the layout moves for a moment after its size changed.
        const at = `${width}x${height} at 18 px`;
        checkShell(at, await shell(page), width, false);
        await runButton(page);
        await page.waitVisible(css('.runcol'));
        await pause(0.45);
        checkShell(`${at}, column open`, await shell(page), width, width < DOCKS_FROM);
        // The run button and the model chip stay whole in the top bar, and the column's own text fits its width.
        const clipped = await page.eval<unknown[]>(
          "[...document.querySelectorAll('.topbar .right *, .runcol *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.children.length === 0).map((e) => e.className || e.tagName)");
        ensure(clipped.length === 0, `${at}: text spills out of its box: ${JSON.stringify(clipped)}`);
        await closeColumn(page, width);
      }
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
    },
  },
];
