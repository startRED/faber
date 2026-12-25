// The top bar under a person's own mouse, in Faber's real window with its real engine: Windows gets the clicks, as from a hand.
// It moves the mouse and takes the focus, so it runs on a hosted machine: `node tests/node/desktop/bar.proof.mjs`. Needs the
// test screen (`vite build --mode test --outDir ../dist-test`). Without the mouse, asking Windows only: the screen scenario
// of tests/screen/scenarios/bar.ts, which this one goes on from.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { Ctx } from '../../screen/driver/app.ts';
import { css } from '../../screen/driver/page.ts';
import { overTheBar } from '../../screen/scenarios/bar.ts';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('only on a hosted machine: it takes the mouse');
/** Faber seen, as a person has it; its data stays its own. */
function seen() {
  const ctx = new Ctx({ kind: 'electron', main: 'src/desktop/main.ts' }, '.faber/verify/screen/shots');
  const own = ctx.sandbox.env.bind(ctx.sandbox);
  ctx.sandbox.env = (...args) => {
    const { FABER_HIDDEN: _, ...env } = own(...args);
    return env;
  };
  return ctx;
}
const until = async (what, look) => {
  for (const over = performance.now() + 5000; !(await look()); await wait(50)) if (performance.now() > over) throw new Error(`never happened: ${what}`);
};

for (const button of ['left', 'right']) {
  const ctx = seen();
  let error;
  try {
    await overTheBar(ctx, async (mouse, x, y) => {
      // Two presses in the same place within half a second are a double click to Windows.
      await wait(600);
      await mouse.do(button, x, y);
      if (button === 'left') return;
      // The right button still opens Windows' own menu of the window.
      await until('the system menu', async () => (await mouse.window()).systemMenu);
      await mouse.do('escape');
      await until('the system menu went', async () => !(await mouse.window()).systemMenu);
    }, button === 'right' ? undefined : async (page, mouse, empty) => {
      // An item that lies over the bar, under a real click.
      const from = await mouse.window();
      await page.eval("document.querySelector('.list .crow').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 300, clientY: 10 }))");
      await page.waitVisible(css('.cmenu'));
      await wait(500);
      const item = await page.eval("(() => { const r = document.querySelector('.cmenu [role=menuitem]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
      assert.ok(item.y < 44, 'the first item lies over the bar');
      await mouse.do('left', item.x, item.y);
      await page.waitVisible(css('.list .crow input.rename'));
      assert.deepEqual(await mouse.window(), from, 'the window did not move');
      await page.press('Escape');
      console.log('an item over the bar is clicked: ok');

      // The browser's own list of a drop-down closes too.
      await page.click(css('.side-foot [data-restore=settings]'));
      const box = await page.eval("(async () => { const select = document.createElement('select'); select.innerHTML = '<option>a<option>b'; select.style.cssText = 'position:fixed;left:300px;top:300px;width:120px;height:32px;z-index:99'; select.id = 'drop'; document.body.append(select); await new Promise(requestAnimationFrame); return CSS.supports('selector(select:open)'); })()");
      assert.equal(box, true, 'the page can tell an open list');
      await mouse.do('left', 360, 316);
      await until('the list opened', () => page.eval("document.querySelector('#drop').matches(':open')"));
      await mouse.do('left', empty.x, empty.y);
      await until('the list closed', () => page.eval("!document.querySelector('#drop').matches(':open')"));
      await page.eval("document.querySelector('#drop').remove()");
      await page.press('Escape');
      await wait(500);
      console.log('a drop-down list closes: ok');

      // The bar is still the title bar.
      await mouse.do('drag', empty.x, empty.y, empty.x + 60, empty.y + 45);
      const moved = await mouse.window();
      assert.ok(Math.abs(moved.left - from.left - 60) < 12 && Math.abs(moved.top - from.top - 45) < 12, `dragging moves the window: ${JSON.stringify([from, moved])}`);
      assert.deepEqual([moved.width, moved.height], [from.width, from.height]);
      await mouse.do('double', empty.x, empty.y);
      await until('a double click maximizes', async () => (await mouse.window()).maximized);
      await wait(700);
      await mouse.do('double', empty.x, empty.y);
      await until('and back', async () => !(await mouse.window()).maximized);
      await wait(700);
      // Against the top edge of the screen: Windows' own snapping.
      const now = await mouse.window();
      await mouse.do('drag', empty.x, empty.y, empty.x, empty.y - now.top - 60);
      await until('snapping to the top maximizes', async () => (await mouse.window()).maximized);
      await wait(700);
      await mouse.do('double', empty.x, empty.y);
      await until('and back', async () => !(await mouse.window()).maximized);
      await wait(700);
      console.log('drag, double click and snapping: ok');
      const button = async (key) => page.eval(`(() => { const r = [...document.querySelectorAll('header.top button')].find((one) => one.getAttribute('aria-label') === ${JSON.stringify(await page.textOf(key))}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      await mouse.do('left', ...(await button('window.maximize')));
      await until('the maximize button', async () => (await mouse.window()).maximized);
      await wait(700);
      await mouse.do('left', ...(await button('window.restore')));
      await until('the restore button', async () => !(await mouse.window()).maximized);
      console.log('the window buttons: ok');
    });
    console.log(`everything closes with the ${button} button on the bar: ok`);
  } catch (thrown) {
    error = thrown;
    console.log(ctx.diagnosis());
    await ctx.failureShot('bar-proof');
  }
  for (const problem of await ctx.finish()) console.log(problem);
  if (error) throw error;
}
process.exit(0);
