// Every command of the browser, asked as the screen asks it: through the module, over the real store, with a main process that
// plays the views and one page. The rules themselves are proved in tests/node/desktop/pane*.test.ts.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { AllHandlers } from '../../../src/contract/handlers.ts';
import type { PaneNews, PaneView } from '../../../src/contract/pane.ts';
import type { Message, SiteTabs } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld } from './window-world.ts';

const root = temporaryFolder('browser-commands');
// The person's own Firefox is never looked at.
process.env.APPDATA = join(root, 'roaming');
process.env.LOCALAPPDATA = join(root, 'local');
const [A, B] = ['https://example.org/a', 'https://example.org/b'];

let worlds = 0;
async function pane(t: TestContext, options = {}) {
  const world = await windowWorld(join(root, `w${++worlds}`), options);
  t.after(() => world.engine.stop());
  const { s, ask, answers } = world;
  const open = new Map<PaneView, number>();
  let url = 'about:blank';
  const news = (what: PaneNews['what'], view: PaneView = 'main') => s.browser.heard({ view, opening: open.get(view) ?? -1, what });
  const calls: [string, Record<string, unknown>][] = [];
  Object.assign(answers, {
    paneBlockedHosts: () => {}, panePlace: () => {}, paneClear: () => {},
    paneOpen: ({ view, opening }: { view: PaneView; opening: number }) => void open.set(view, opening),
    paneClose: ({ view }: { view: PaneView }) => void open.delete(view),
    paneLoad({ view, url: to }: { view: PaneView; url: string }) {
      url = to;
      news({ kind: 'started', url }, view);
      news({ kind: 'finished', url }, view);
    },
    paneCall({ method, params }: { method: string; params: Record<string, unknown> }) {
      calls.push([method, params]);
      if (method === 'Faber.extensionLoad') return { id: 'loaded' };
      if (method === 'Page.getNavigationHistory') return { currentIndex: 1, entries: [{ id: 1, url: A }, { id: 2, url }, { id: 3, url: B }] };
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', url } } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 };
      return method === 'Runtime.evaluate' ? { result: { value: null } } : {};
    },
  });
  await world.engine.start();
  const { id } = s.conversations.create({ area: 'chat', title: 'Docs', messages: [{ id: 'm', role: 'user', text: 'x', at: 1 } as Message] });
  const shown = async () => {
    // A screen that just loaded says so first: boxes of an earlier one no longer count.
    await ask('site_park', { load: 1, boxId: 0 });
    await ask('site_open', { id, url: A });
    assert.equal(await ask('site_place', { load: 1, boxId: 1, x: 10, y: 20, width: 600, height: 400 }), true);
  };
  return { ...world, id, calls, news, shown, methods: () => calls.map(([method]) => method) };
}
type World = Awaited<ReturnType<typeof pane>>;
type Named = Extract<keyof AllHandlers, `site_${string}` | `cookie_${string}`>;

const firefox = () => {
  const profile = join(process.env.APPDATA!, 'Mozilla', 'Firefox', 'Profiles', 'abc.default');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(process.env.APPDATA!, 'Mozilla', 'Firefox', 'profiles.ini'), '[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/abc.default\nDefault=1\n');
  const db = new DatabaseSync(join(profile, 'cookies.sqlite'));
  db.exec("CREATE TABLE IF NOT EXISTS moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT DEFAULT '', name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER); DELETE FROM moz_cookies;");
  db.prepare("INSERT INTO moz_cookies (name, value, host, path, expiry, isSecure, isHttpOnly, sameSite) VALUES ('sid', 'secret-value', '.example.org', '/', ?, 1, 1, 1)").run(Math.floor(Date.now() / 1000) + 86_400);
  db.close();
};
/** Brings the fixture's sign-ins into the conversation. */
const signedIn = async (w: World): Promise<void> => {
  firefox();
  const [profile] = (await w.ask('cookie_profiles', {})) as { id: string }[];
  const { ticket, sites } = (await w.ask('cookie_sites', { profile: profile!.id })) as { ticket: string; sites: { name: string }[] };
  assert.deepEqual(sites.map((site) => site.name), ['example.org']);
  assert.equal(await w.ask('cookie_import', { id: w.id, ticket, sites: ['example.org'] }), 1);
};
const extension = (): string => {
  const folder = join(root, `extension-${worlds}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Fixture', version: '1.0' }));
  return folder;
};
const developer = (w: World) => w.s.store.settings.change((now) => ({ ...now, extensionDevMode: true }));

const cases: { [N in Named]?: (w: World) => Promise<void> } = {
  async site_open(w) {
    assert.equal(await w.ask('site_open', { id: w.id, url: A }), true);
    assert.equal(((await w.ask('site_tabs', { id: w.id })) as SiteTabs).tabs[0]?.url, A);
  },
  async site_place(w) {
    await w.shown();
    assert.deepEqual(w.asked.findLast(([name]) => name === 'panePlace')?.[1], { view: 'main', place: { x: 10, y: 20, width: 600, height: 400 }, round: 0 });
  },
  async site_park(w) {
    await w.shown();
    await w.ask('site_park', { load: 1, boxId: 1 });
    assert.deepEqual(w.asked.findLast(([name]) => name === 'panePlace')?.[1], { view: 'main', place: 'parked' });
  },
  async site_round(w) {
    await w.shown();
    const before = w.calls.length;
    await w.ask('site_round', { radius: 12, color: [1, 2, 3] });
    assert.ok(w.calls.slice(before).some(([, params]) => JSON.stringify(params).includes('12')), w.methods().join());
  },
  async site_size(w) {
    const { now, sizes } = (await w.ask('site_size', { pick: false })) as { now: string | null; sizes: { name: string; screen: string }[] };
    assert.equal(now, null);
    const phone = sizes.find((size) => size.screen === 'phone')!;
    assert.equal(((await w.ask('site_size', { pick: true, size: phone.name })) as { now: string }).now, phone.name);
    assert.equal(((await w.ask('site_size', { pick: true })) as { now: null }).now, null);
  },
  async site_go(w) {
    await w.shown();
    assert.equal(await w.ask('site_go', { id: w.id, url: B }), true);
    assert.equal(((await w.ask('site_tabs', { id: w.id })) as SiteTabs).tabs[0]?.url, B);
    assert.equal(await w.ask('site_go', { id: w.id, url: `${B}?${'x'.repeat(4000)}` }), false, 'longer than a tab keeps');
  },
  async site_step(w) {
    await w.shown();
    assert.equal(await w.ask('site_step', { id: w.id, step: 'reload' }), true);
    assert.equal(w.methods().at(-1), 'Page.reload');
    assert.equal(await w.ask('site_step', { id: 'another', step: 'reload' }), false);
  },
  async site_history(w) {
    await w.shown();
    assert.deepEqual(await w.ask('site_history', { id: w.id }), [true, true]);
    assert.deepEqual(await w.ask('site_history', { id: 'another' }), [false, false]);
  },
  async site_tab(w) {
    await w.shown();
    const { tabs, tab } = (await w.ask('site_tab', { id: w.id, step: 'new' })) as { tabs: SiteTabs; tab: string };
    assert.deepEqual([tabs.tabs.length, tabs.front], [2, tab]);
    assert.equal(await w.ask('site_tab', { id: w.id, step: 'close' }), null, 'names no tab');
    assert.equal(await w.ask('site_tab', { id: w.id, step: 'explode', tab }), null);
  },
  async site_pick(w) {
    await w.shown();
    await w.ask('site_pick', { id: w.id, on: false });
    assert.notEqual(((await w.ask('site_pick', { id: 'another', on: true })) as { state?: string }).state, 'waiting');
  },
  async site_errors(w) {
    await w.shown();
    w.news({ kind: 'devtools', method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: broken' } } } });
    assert.match(JSON.stringify(await w.ask('site_errors', { id: w.id })), /broken/);
    assert.deepEqual(await w.ask('site_errors', { id: 'another' }), []);
  },
  async site_clear(w) {
    await w.shown();
    await w.ask('site_clear', { id: w.id });
    assert.equal(await w.ask('site_tabs', { id: w.id }), null);
  },
  async site_extensions(w) {
    assert.deepEqual(await w.ask('site_extensions', {}), []);
  },
  async site_extension_add(w) {
    await developer(w);
    w.answers.pickFolder = () => ({ path: null });
    assert.equal(await w.ask('site_extension_add', {}), null);
    const folder = extension();
    w.answers.pickFolder = () => ({ path: folder });
    await w.ask('site_extension_add', {});
    assert.match(JSON.stringify(await w.ask('site_extensions', {})), /Fixture/);
    assert.equal(w.s.store.settings.now().browserExtensions?.length, 1, 'kept in the settings');
  },
  async site_extension_set(w) {
    await developer(w);
    const folder = extension();
    w.answers.pickFolder = () => ({ path: folder });
    await w.ask('site_extension_add', {});
    const kept = () => w.s.store.settings.now().browserExtensions ?? [];
    await w.ask('site_extension_set', { folder: kept()[0]!.folder, step: 'off' });
    assert.equal(kept()[0]?.enabled, false);
    await w.ask('site_extension_set', { folder: kept()[0]!.folder, step: 'remove' });
    assert.deepEqual(kept(), []);
  },
  async site_extension_profile_delete(w) {
    await developer(w);
    await assert.rejects(w.ask('site_extension_profile_delete', {}), 'developer mode is on');
    await w.s.store.settings.change((now) => ({ ...now, extensionDevMode: false }));
    await w.ask('site_extension_profile_delete', {});
  },
  async cookie_profiles(w) {
    firefox();
    assert.deepEqual(await w.ask('cookie_profiles', {}), [{ id: 'firefox/abc.default', name: 'default', lastUsed: true }]);
  },
  async cookie_sites(w) {
    firefox();
    await assert.rejects(w.ask('cookie_sites', { profile: 'firefox/other' }));
    const answer = JSON.stringify(await w.ask('cookie_sites', { profile: 'firefox/abc.default' }));
    assert.match(answer, /example\.org/);
    assert.doesNotMatch(answer, /secret-value/, 'a value never reaches the screen');
  },
  async cookie_import(w) {
    await w.shown();
    await assert.rejects(w.ask('cookie_import', { id: w.id, ticket: 'made-up', sites: ['example.org'] }));
    await signedIn(w);
    assert.ok(w.methods().includes('Network.setCookies'));
  },
  async cookie_held(w) {
    await w.shown();
    assert.deepEqual(await w.ask('cookie_held', { id: w.id }), []);
    await signedIn(w);
    assert.deepEqual(await w.ask('cookie_held', { id: w.id }), ['example.org']);
    assert.deepEqual(await w.ask('cookie_held', { id: 'another' }), []);
  },
  async cookie_forget(w) {
    await w.shown();
    await signedIn(w);
    await w.ask('cookie_forget', { id: w.id });
    assert.deepEqual(await w.ask('cookie_held', { id: w.id }), []);
  },
};

for (const [name, run] of Object.entries(cases)) test(name, async (t) => run(await pane(t)));

test('test_site_probe: a view that is not there is not shown, and one that is says where', async (t) => {
  const w = await pane(t, { test: true });
  assert.deepEqual(await w.ask('test_site_probe', { capture: false }), { shown: false });
  await w.shown();
  const other = w.answers.paneCall!;
  w.answers.paneCall = ((call: { method: string; params: unknown }) =>
    call.method === 'Faber.testProbe' ? { x: 10, asked: call.params } : other(call as never)) as never;
  assert.deepEqual(await w.ask('test_site_probe', { capture: false, quick: true }), { shown: true, owner: w.id, x: 10, asked: { capture: false, quick: true } });
});

test('test_site_refuse_once: only the next address does not open', async (t) => {
  const w = await pane(t, { test: true });
  await w.shown();
  await w.ask('test_site_refuse_once', {});
  assert.equal(await w.ask('site_go', { id: w.id, url: B }), false);
  assert.equal(await w.ask('site_go', { id: w.id, url: B }), true);
});

test('test_app_control: only a run nobody sees has it', async (t) => {
  const w = await pane(t, { test: true });
  const before = process.env.FABER_HIDDEN;
  t.after(() => (before === undefined ? delete process.env.FABER_HIDDEN : (process.env.FABER_HIDDEN = before)));
  delete process.env.FABER_HIDDEN;
  const open = () => w.ask('test_app_control', { input: { url: B, steps: [] } });
  await assert.rejects(open, (error: Error) => JSON.stringify(error).includes('hidden') || error.message.includes('hidden'));
  assert.deepEqual(w.calls, [], 'nothing was asked of a view');
  process.env.FABER_HIDDEN = '1';
  const app = { action: 'read', app: 'faber-test' };
  w.answers.paneAppControl = (({ conversation, input }: { conversation: string; input: unknown }) => {
    assert.deepEqual(input, app);
    return { title: 'Faber', text: `did ${conversation.includes('app-control-proof')}`, picture: Buffer.from('png').toString('base64') };
  }) as never;
  const did = (await w.ask('test_app_control', { input: app })) as { text: string };
  assert.match(did.text, /did true/);
  await w.shown();
  assert.equal(await w.ask('test_app_control', { input: 'crash' }), null);
  assert.equal(w.methods().at(-1), 'Faber.testCrash');
});

test('the test commands are not there in a run of the person', async (t) => {
  const { engine } = await pane(t);
  for (const name of ['test_site_probe', 'test_site_refuse_once', 'test_app_control'] as const) assert.equal(engine.handlers[name], undefined);
});
