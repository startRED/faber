// What a person does with the browser beside a conversation, past its tabs: back and forward, a phone's size, clearing it, the
// sign-ins of their own Firefox, and an extension of theirs. Each is read in the page itself, not only on Faber's screen.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Ctx, type Opened, root } from '../driver/app.ts';
import { Cdp } from '../driver/cdp.ts';
import { openSection, openSettings } from '../driver/elements.ts';
import { ensure, equal, eventually, invoke, noCli, type Scenario } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { goTo, openBrowser, PROBE_GONE, probe, type Site, startSite, waitPage } from '../driver/site.ts';

/** Starts the fixture and the app with the browser open, and closes the fixture however the scenario ends. */
async function withBrowser(ctx: Ctx, settings: object, run: (app: Opened, site: Site) => Promise<void>): Promise<void> {
  const site = await startSite();
  try {
    const app = await openBrowser(ctx, 'en', noCli(), settings);
    await run(app, site);
    await ctx.close(app);
  } finally {
    site.close();
  }
}

/** Asks the browser's own page, over a connection that ends with the answer. */
async function inPage<T>(app: Opened, ask: (page: Cdp) => Promise<T>): Promise<T> {
  const page = await Cdp.connect(app.port, 2_000, /^http:\/\/127\.0\.0\.1:/);
  try {
    return await ask(page);
  } finally {
    page.close();
  }
}

async function moves(app: Opened, site: Site): Promise<void> {
  const { page } = app;
  await goTo(page, site.url('/one'));
  await waitPage(page, site, 'one');
  await goTo(page, site.url('/two'));
  await waitPage(page, site, 'two');
  ensure((await probe(page)).page?.text?.includes('storage: synthetic-conversation-one'), 'the site keeps what its first page wrote');
  await page.click(css('.site-back'));
  await waitPage(page, site, 'one');
  await page.click(css('.site-forward'));
  await waitPage(page, site, 'two');
  const loads = site.count('/two');
  await page.click(css('.site-reload'));
  await waitPage(page, site, 'two', loads + 1);

  const { sizes } = await invoke<{ sizes: { name: string; screen: string; width: number; height: number }[] }>(page, 'site_size', { pick: false });
  const phone = sizes.find((size) => size.screen === 'phone')!;
  const label = await page.textOf('site.size', undefined, { screen: await page.textOf('site.screen.phone'), width: String(phone.width), height: String(phone.height) });
  const own = await page.textOf('site.size.own');
  const pick = async (from: string, to: string): Promise<void> => {
    await page.click(css('.site-more'));
    await page.click(css('[role=menuitem]').hasText(await page.textOf('site.screenSize', undefined, { size: from })));
    await page.click(css('[role=menuitem]').hasText(to));
  };
  const wide = (await probe(page)).page?.width;
  await pick(own, label);
  await page.waitFor('the page to be as wide as a phone', `window.__faberInvoke('test_site_probe', {capture:false}).then(p => p.page?.width === ${phone.width})${PROBE_GONE}`);
  await pick(label, own);
  await page.waitFor('the page to have its own width again', `window.__faberInvoke('test_site_probe', {capture:false}).then(p => p.page?.width === ${wide})${PROBE_GONE}`);

  await page.click(css('.site-more'));
  await page.click(await page.named('menuitem', 'site.clear'));
  // A press right after the first is the same gesture, and confirms nothing.
  await new Promise((done) => setTimeout(done, 700));
  await page.click(await page.named('menuitem', 'site.clear.confirm'));
  await page.waitFor('the pane to be empty', "window.__faberInvoke('test_site_probe',{capture:false,quick:true}).then(p=>p.shown===false && p.width == null)");
  if (!(await page.isVisible(css('.site-address')))) await page.click(css('.pane-site'));
  await goTo(page, site.url('/two'));
  await waitPage(page, site, 'two');
  ensure((await probe(page)).page?.text?.includes('storage: absent'), 'nothing of the site is left');
}

/** A Firefox of the scenario's own, with one sign-in. */
function firefox(ctx: Ctx): void {
  const place = path.join(ctx.sandbox.profile, 'AppData/Roaming/Mozilla/Firefox');
  mkdirSync(path.join(place, 'Profiles/abc.default'), { recursive: true });
  writeFileSync(path.join(place, 'profiles.ini'), '[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/abc.default\nDefault=1\n');
  const db = new DatabaseSync(path.join(place, 'Profiles/abc.default/cookies.sqlite'));
  db.exec("CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT DEFAULT '', name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER)");
  db.prepare("INSERT INTO moz_cookies (name, value, host, path, expiry, isSecure, isHttpOnly, sameSite) VALUES ('sid', 'made-up-sign-in', '.example.org', '/', ?, 1, 1, 1)").run(Math.floor(Date.now() / 1000) + 86_400);
  db.close();
}

async function signIns(app: Opened, site: Site): Promise<void> {
  const { page } = app;
  const cookies = (): Promise<string[]> => inPage(app, async (one) => ((await one.call('Network.getCookies', { urls: ['https://example.org/'] })) as { cookies: { name: string; value: string }[] }).cookies.map(({ name, value }) => `${name}=${value}`));
  const dialog = async (): Promise<void> => {
    await page.click(css('.site-more'));
    await page.click(await page.named('menuitem', 'cookies.open'));
    await page.waitVisible(css('dialog.cookies'));
  };
  await goTo(page, site.url('/one'));
  await waitPage(page, site, 'one');
  equal((await cookies()).length, 0, 'sign-ins before');
  await dialog();
  await page.click(await page.named('button', 'cookies.continue'));
  await page.waitVisible(css('.cookies-site').hasText('example.org'));
  await page.click(await page.named('button', 'cookies.bring'));
  await page.waitVisible(css('dialog.cookies [role=status]').hasText(await page.textOf('cookies.brought', undefined, { n: 1 })));
  await page.click(await page.named('button', 'cookies.done'));
  await eventually('the sign-in in the page', 10_000, async () => (await cookies()).join() === 'sid=made-up-sign-in');
  await dialog();
  await page.waitVisible(css('.cookies-held').hasText(await page.textOf('cookies.held', undefined, { n: 1 })));
  await page.click(await page.named('button', 'cookies.forget'));
  await page.waitGone(css('.cookies-held'));
  await page.click(await page.named('button', 'cookies.cancel'));
  await eventually('the sign-in gone from the page', 10_000, async () => (await cookies()).length === 0);
}

const developerProfile = (ctx: Ctx): string => path.join(ctx.sandbox.data, 'browser-developer-profile');

async function extension(ctx: Ctx, app: Opened, site: Site): Promise<void> {
  const { page } = app;
  const marked = (): Promise<boolean> => inPage(app, async (one) => {
    const { result } = (await one.call('Runtime.evaluate', { expression: 'document.documentElement.dataset.fixture', returnByValue: true })) as { result: { value?: string } };
    return result.value === 'on';
  });
  const visit = async (name: 'one' | 'two', on: boolean): Promise<void> => {
    await goTo(page, site.url(`/${name}`));
    await waitPage(page, site, name);
    await eventually(`the extension ${on ? '' : 'not '}to run on /${name}`, 10_000, async () => (await marked()) === on);
  };
  const kept = (): unknown => (JSON.parse(readFileSync(path.join(ctx.sandbox.data, 'settings.json'), 'utf8')) as { browserExtensions?: unknown[] }).browserExtensions ?? [];
  await visit('one', true);
  await page.click(css('.site-extensions'));
  const toggle = css('.site-extensions-list .sw2');
  await page.waitVisible(css('.site-extension-name').hasText('Fixture'));
  await page.click(toggle);
  await eventually('the extension off in settings', 10_000, () => JSON.stringify(kept()).includes('"enabled":false'));
  await visit('two', false);
  await page.click(toggle);
  await eventually('the extension on in settings', 10_000, () => JSON.stringify(kept()).includes('"enabled":true'));
  await visit('one', true);
  await page.click(css('.site-extensions-list .iconbtn'));
  await page.waitVisible(css('.site-extensions-none'));
  equal(JSON.stringify(kept()), '[]', 'the extensions kept');
  await visit('two', false);

  ensure(existsSync(developerProfile(ctx)), 'the developer profile is on disk');
  await page.click(css('.site-extensions-mode .sw2'));
  // The browser took the sidebar's place.
  await page.click(await page.named('button', 'side.show'));
  await openSettings(page);
  await openSection(page, 'set.nav.browser');
  const left = path.join(developerProfile(ctx), '!left.txt');
  writeFileSync(left, 'left');
  await page.click(await page.named('button', 'set.extensionProfileDelete'));
  await page.click(await page.named('button', 'set.extensionProfileDeleteConfirm'));
  await page.waitVisible(css('body').hasText(await page.textOf('set.extensionProfileDeleted')));
  ensure(!existsSync(left), 'what the profile held is gone');
}

export const scenarios: Scenario[] = [
  { name: "browser pane: back, forward, a phone's size, and clearing what the site kept", run: (ctx) => withBrowser(ctx, {}, moves) },
  {
    name: "browser pane: a sign-in of the person's Firefox reaches the page, and is forgotten",
    async run(ctx) {
      firefox(ctx);
      await withBrowser(ctx, {}, signIns);
    },
  },
  {
    name: "browser pane: an extension of the person's runs, stops and leaves with its profile",
    async run(ctx) {
      const folder = path.join(ctx.sandbox.dir, 'extension');
      cpSync(path.join(root, 'tests/node/desktop/fixture-extension'), folder, { recursive: true });
      await withBrowser(ctx, { extensionDevMode: true, browserExtensions: [{ folder, enabled: true }] }, (app, site) => extension(ctx, app, site));
      // Chromium holds the emptied folder until Faber ends: it goes at the next start.
      const again = await ctx.launch(noCli());
      await eventually('the developer profile gone', 15_000, () => !existsSync(developerProfile(ctx)));
      await ctx.close(again);
    },
  },
];
