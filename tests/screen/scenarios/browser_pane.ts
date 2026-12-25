// Ported from testkit/src/screen/browser_pane.rs: the browser beside a conversation, with real input, the native page's own
// bounds and captures of it.
import type { Ctx, Opened } from '../driver/app.ts';
import { ensure, noCli, type Scenario } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { goTo, openBrowser, type Site, startSite, waitPage } from '../driver/site.ts';

/** Starts the fixture and the app with the browser pane open, and closes the fixture however the scenario ends. */
async function withBrowser(ctx: Ctx, language: string, run: (app: Opened, site: Site) => Promise<void>): Promise<void> {
  const site = await startSite();
  try {
    const app = await openBrowser(ctx, language, noCli());
    await run(app, site);
    await ctx.close(app);
  } finally {
    site.close();
  }
}

async function tabs(ctx: Ctx, app: Opened, site: Site): Promise<void> {
  const { page } = app;
  const waitTabs = (count: number) => page.waitFor('the real browser tab count', `document.querySelectorAll('.site-tab').length===${count}`);
  const at = (name: string) => waitPage(page, site, name);
  const address = css('.site-address');
  await goTo(page, site.url('/one'));
  await at('one');
  await page.click(css('.site-new'));
  await waitTabs(2);
  await goTo(page, site.url('/two'));
  await at('two');
  await page.click(css('.site-tab:first-child .site-tab-go'));
  await at('one');
  await page.pressOn(address, 'Control+Tab');
  await at('two');
  await page.click(css('.site-tab.front .site-tab-close'));
  await waitTabs(1);
  await at('one');
  await page.pressOn(address, 'Control+t');
  await waitTabs(2);
  await goTo(page, site.url('/two'));
  await at('two');
  await page.pressOn(address, 'Control+Shift+Tab');
  await at('one');
  await page.pressOn(address, 'Control+Tab');
  await at('two');
  await page.rightClick(css('.site-tab.front .site-tab-go'));
  const closeOthers = await page.named('menuitem', 'site.closeOthers');
  await page.click(closeOthers);
  await waitTabs(1);
  await at('two');
  await page.pressOn(address, 'Control+t');
  await waitTabs(2);
  await goTo(page, site.url('/one'));
  await at('one');
  await page.pressOn(address, 'Control+w');
  await waitTabs(1);
  await at('two');
  await page.pressOn(address, 'Control+Shift+t');
  await waitTabs(2);
  await at('one');
  await page.waitVisible(css('.site-tab.front .site-tab-go'));
  const middle = await page.eval<{ x: number; y: number }>("(() => { const r=document.querySelector('.site-tab.front .site-tab-go').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()");
  for (const [type, buttons] of [['mousePressed', 4], ['mouseReleased', 0]] as const) {
    await page.cdp.call('Input.dispatchMouseEvent', { type, button: 'middle', buttons, clickCount: 1, x: middle.x, y: middle.y });
  }
  await waitTabs(1);
  await at('two');
  // The overflow menu uses retained titles; wait for this native page title before moving it into the background.
  await page.waitVisible(css('.site-tab.front .site-tab-go').hasText('Native fixture two'));
  for (let count = 2; count <= 12; count++) {
    await page.click(css('.site-new'));
    await waitTabs(count);
    const load = site.count('/one') + 1;
    await goTo(page, site.url('/one'));
    await waitPage(page, site, 'one', load);
  }
  await page.click(await page.named('button', 'site.allTabs'));
  await page.click(css('[role=menuitem]').hasText('Native fixture two'));
  await at('two');
  await page.waitVisible(css('#dock-tab-browser[aria-selected=true]'));
  await ctx.shot(app, 'control-browser-tabs-overflow');
  await page.rightClick(css('.site-tab.front .site-tab-go'));
  await page.click(closeOthers);
  await waitTabs(1);
  await at('two');
  await page.click(css('.site-tab.front .site-tab-close'));
  await page.waitGone(address);
  await page.waitFor('the last tab to release the native page', "window.__faberInvoke('test_site_probe',{capture:false,quick:true}).then(p=>p.shown===false && p.width == null)");
  ensure(ctx.records().length === 0, 'the browser-tab control walk started a CLI');
}

export const scenarios: Scenario[] = [
  {
    name: 'control walk: native browser tabs switch, reopen, overflow and close',
    run: (ctx) => withBrowser(ctx, 'en', (app, site) => tabs(ctx, app, site)),
  },
];
