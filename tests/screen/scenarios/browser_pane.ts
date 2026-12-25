// Ported from testkit/src/screen/browser_pane.rs: the browser beside a conversation, with real input, the native page's own
// bounds and captures of it.
import type { Ctx, Opened } from '../driver/app.ts';
import { ensure, noCli, startSettings, type Scenario } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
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

/** From 2026-12-04 to 2026-12-23 the tool told the agent of pictures, flows, clicks by number and by position, and the
 * shell refused them all: 13 of 26 calls failed, and a click on control 2 went looking for the word "2". */
async function agentActions(ctx: Ctx, page: Page, site: Site): Promise<void> {
  type Answer = { said: string; shot: number };
  const ask = async (input: unknown): Promise<Answer> => {
    const answer = await page.eval<{ said?: string; shot?: number | null }>(`window.__faberInvoke('test_app_control',{input:${JSON.stringify(input)},owner:'agent-proof'}).then(p=>({said:p?.said,shot:p?.shot}),e=>({said:'REFUSED '+(e?.detail??e?.key??e)}))`);
    return { said: answer.said ?? '', shot: answer.shot ?? 0 };
  };
  const has = (said: string, words: string) => ensure(said.includes(words), `the answer lacks ${JSON.stringify(words)}: ${said}`);
  const number = (said: string, control: string) => {
    for (const line of said.split('\n')) {
      const found = /^\[(\d+)\] (.*)$/.exec(line);
      if (found?.[2]?.startsWith(control)) return Number(found[1]);
    }
    throw new Error(`no control ${JSON.stringify(control)} in: ${said}`);
  };
  const agent = site.url('/agent');

  // A flow that begins by opening its page needs none open before it.
  has((await ask({ action: 'steps', steps: [{ action: 'open', url: agent }, { action: 'assert', text: 'Long words of the page' }] })).said,
    '2. check "Long words of the page" is on the page - done');
  const read = (await ask({ url: agent })).said;
  const add = number(read, 'button "Add"');
  const name = number(read, 'textbox "Name"');
  // A control whose words hold every number: only a real number finds the right one.
  ensure(add < 10 && read.includes('button "1 2 3 4 5 6 7 8 9"'), `no control named by the numbers: ${read}`);
  has((await ask({ action: 'click', ref: add })).said, 'added 1');
  const typed = (await ask({ action: 'type', ref: name, text: 'Ana' })).said;
  has(typed, 'hello Ana');
  has(typed, 'only what changed');
  const controls = (await ask({ action: 'controls' })).said;
  ensure(!controls.includes('Long words of the page'), `controls alone came with the page's text: ${controls}`);

  for (const extra of [{}, { ref: add }, { region: { x: 0, y: 0, width: 200, height: 100 } }]) {
    const input = { action: 'shot', ...extra };
    const { said, shot } = await ask(input);
    ensure(shot > 500 && said.includes('The picture you asked for'), `${JSON.stringify(input)}: ${shot} bytes, ${said}`);
  }

  has((await ask({ action: 'click_at', x: 100, y: 500 })).said, 'map 1');
  has((await ask({ action: 'drag', x: 100, y: 500, to_x: 220, to_y: 520 })).said, 'dragged 120');
  has((await ask({ action: 'click_at', x: 40, y: 20 })).said, 'click it by its number');

  const flow = (await ask({ action: 'steps', steps: [
    { action: 'open', url: agent }, { action: 'click', target: 'Later' }, { action: 'wait', text: 'now it is here', seconds: 5 },
    { action: 'assert', text: 'now it is here' }, { action: 'assert', text: 'nowhere on this page' }, { action: 'click', target: 'Add' },
  ] })).said;
  has(flow, '4. check "now it is here" is on the page - done');
  has(flow, '5. check "nowhere on this page" is on the page - failed: that text is not on the page');
  ensure(!flow.includes('6. ') && !flow.includes('added 1'), `the flow went on after a failed step: ${flow}`);

  await ask({ action: 'click', target: 'Break' });
  has((await ask({ action: 'watch', seconds: 5 })).said, 'page error: Error: broke later');
  has((await ask({ action: 'click', target: 'Popup' })).said, 'a new window was not opened: 127.0.0.1');

  // A page that crashed says so at once, and opens again.
  await ask('crash');
  const crashed = Date.now();
  has((await ask({ action: 'read' })).said, 'the page crashed; open it again');
  ensure(Date.now() - crashed < 5000, 'a crashed page is not waited for');
  has((await ask({ url: agent })).said, 'button "Add"');

  // A login is the person's: no action of the agent, no picture, in a flow too.
  const login = (await ask({ action: 'steps', steps: [
    { action: 'open', url: site.url('/agent-login') }, { action: 'assert', text: 'Long words of the page' }, { action: 'click', target: 'Add' },
  ] })).said;
  has(login, 'is on the page - done');
  has(login, 'failed: the page asks for a login');
  const picture = await ask({ action: 'shot' });
  ensure(picture.shot === 0 && picture.said.includes('Your turn'), `a picture of a login: ${picture.shot} bytes, ${picture.said}`);
  has((await ask({ action: 'click_at', x: 100, y: 500 })).said, 'which only the person does');
  ctx.notes.push("read, numbers, controls, type, three kinds of picture, click and drag by position, flow, watch and a login's refusals ran on a native page");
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
    name: 'browser pane: every action the agent is told of works on a real page',
    async run(ctx) {
      startSettings(ctx, 'en');
      const site = await startSite();
      try {
        const app = await ctx.launch(noCli());
        await agentActions(ctx, app.page, site);
        await ctx.close(app);
      } finally {
        site.close();
      }
    },
  },
  {
    name: 'control walk: native browser tabs switch, reopen, overflow and close',
    run: (ctx) => withBrowser(ctx, 'en', (app, site) => tabs(ctx, app, site)),
  },
];
