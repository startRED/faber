import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { paneBrowser } from '../../../src/host/pane/agent.ts';
import { browserPane } from '../../../src/host/pane/commands.ts';
import { addExtension, followMode, setExtension } from '../../../src/host/pane/developer.ts';
import { close, heard } from '../../../src/host/pane/lifecycle.ts';
import type { Request, Step } from '../../../src/core/browser.ts';
import { named, viewportName } from '../../../src/core/screens.ts';
import { clearConversation, forgetCookies, go, history, park, pick, place, setRound, setSize, showPage, step, stepTabs } from '../../../src/host/pane/person.ts';
import { CALL, IDLE } from '../../../src/host/pane/rules.ts';
import { cookieProfiles, cookieSites, heldSites, importCookies } from '../../../src/host/pane/signins.ts';
import { temporaryFolder } from '../temp.ts';
import { A, B, makeWorld, settled, type World } from './pane-world.ts';

const LOCAL = 'http://localhost:4321/';
const box = { x: 0, y: 0, width: 400, height: 300 };
const click = (target: string | number): Extract<Request, { kind: 'click' }> => ({ kind: 'click', target });
/** How many actions of a kind the page ran, probes left out. */
const ran = (world: World, kind: string) => world.callsOf('Runtime.evaluate').filter((p) => String(p.expression).includes(`"kind":"${kind}"`) && !String(p.expression).includes('"probe"')).length;
/** The person has the pane: the screen loaded and its box `id` placed it. */
const take = async (world: World, id = 1, where = box) => {
  if (id === 1) park(world.pane, 7, 0);
  assert.equal(await world.wait(place(world.pane, 7, id, where)), true);
};

test('Stay restores the previous tab and preserves both addresses', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  await world.pass(3_000);
  world.page.stay = true;
  await world.wait(showPage(world.pane, 'c', B));
  world.news({ kind: 'titled' });
  await world.pass(3_000);
  const tabs = world.tabs.get('c')!;
  assert.deepEqual([world.pane.tab, tabs.front, ...tabs.tabs.map((t) => t.url)], ['t1', 't1', A, B]);
  assert.equal(world.callsOf('Page.resetNavigationHistory').length, 0);
});

test('Stay cannot send the strip a stale selection for an existing tab', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  world.tabs.get('c')!.tabs.push({ id: 't2', url: B });
  world.page.stay = true;
  assert.equal(await world.wait(stepTabs(world.pane, 'c', { kind: 'bring', tab: 't2' })), null);
  assert.equal(world.tabs.get('c')!.front, 't1');
});

test('an unanswered Runtime.enable does not block opening', async () => {
  const world = makeWorld();
  world.page.hang = 'Runtime.enable';
  const shown = showPage(world.pane, 'c', A);
  await settled();
  assert.equal(world.urls.get('main'), A);
  assert.ok(await shown);
});

test('the agent opens a page on a private profile and reads it', async () => {
  const world = makeWorld();
  const page = await world.open('c', 't1', A);
  assert.deepEqual([page.url, page.title, page.text], [A, 'Fake page', 'Hello']);
  assert.equal(Buffer.from(page.picture!).toString(), 'jpeg', 'a picture of what is in view');
  assert.equal(world.log.length, 2);
  assert.match(world.log[0]!, /^open main faber-pane-/);
  assert.equal(world.log[1], `load main ${A}`);
  const busy = (on: boolean) => ['faber:site-busy', { conversation: 'c', tab: 't1', busy: on }];
  assert.deepEqual(world.told.filter(([name]) => name !== 'faber:site-tabs'), [busy(true), ['faber:site-loading', true], ['faber:site-loading', false], ['faber:site', A], busy(false)]);
  await world.pass(3_000);
  assert.ok(world.seen.some((s) => s.join() === ['c', 't1', A, 'Fake page'].join()), 'kept in the tab once it settled');
});

test('only web pages open, and a refused address opens no view', async () => {
  const world = makeWorld();
  for (const url of ['file:///C:/x', 'http://tauri.localhost/', 'https://ipc.localhost/x', 'javascript:alert(1)', 'nonsense']) await assert.rejects(world.open('c', 't1', url), url);
  assert.equal(await showPage(world.pane, 'c', 'file:///C:/x'), false);
  assert.equal(await go(world.pane, 'c', 'data:text/html,x'), false);
  assert.deepEqual(world.log, []);
});

test('blocked sites refuse cards, typed addresses and agent loads before any tab or view changes', async () => {
  const world = makeWorld();
  const { handlers } = browserPane(world.pane.home);
  world.settings.blockedHosts = ['bank.example'];
  const call = { outside: false, checkRevoked() {} };
  for (const url of ['https://BANK.example./', 'https://login.bank.example:8443/']) {
    const blocked = { key: 'error.browser.blockedHost' };
    await assert.rejects(async () => handlers.site_open!({ id: 'c', url }, call), blocked);
    await assert.rejects(async () => handlers.site_go!({ id: 'c', url }, call), blocked);
    await assert.rejects(world.open('c', 't1', url), blocked);
  }
  assert.deepEqual([world.log, world.tabs.size], [[], 0]);
  assert.equal(await world.wait(showPage(world.pane, 'c', 'https://evil-bank.example/')), true);
  world.settings.blockedHosts = ['evil-bank.example'];
  const before = world.log.length;
  assert.equal(await showPage(world.pane, 'd', 'https://evil-bank.example/'), false);
  assert.equal(world.log.length, before, 'updated settings count before anything moves');
  assert.equal(world.tabs.has('d'), false);
});

test('a click runs only on a page of the same conversation that was read', async () => {
  const world = makeWorld();
  await assert.rejects(world.wait(world.agent('c', 't1', click('More'))), /^Error: no page of yours is open/);
  await world.open('c', 't1', A);
  await assert.rejects(world.wait(world.agent('d', 't1', { kind: 'read' })), "another conversation's agent never reads it");
  await world.wait(world.agent('c', 't1', click('More')));
  const acted = world.callsOf('Runtime.evaluate').filter((p) => String(p.expression).includes('"kind":"click"') && !String(p.expression).includes('"probe"'));
  assert.equal(acted.length, 1);
  assert.ok(String(acted[0]!.expression).includes(`"at":"${A}"`), 'on the address that was read');
  assert.equal(acted[0]!.contextId, 7, "in the world of Faber's own");
});

test('the agent waits while the person has the pane, and then hears that they used it', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  assert.equal(await place(world.pane, 7, 1, box), false, 'before the screen said it loaded, no box places the pane');
  park(world.pane, 7, 0);
  assert.equal(await place(world.pane, 7, 1, { ...box, x: Number.NaN }), false);
  assert.equal(await place(world.pane, 7, 1, { ...box, width: 0 }), false);
  await take(world, 1, { x: 10, y: 20, width: 800, height: 600 });
  assert.ok(world.log.includes('place main 10 20 800 600'));
  await assert.rejects(world.wait(world.agent('c', 't1', { kind: 'read' })), /the person is using Faber's browser/);
  world.news({ kind: 'started', url: 'https://docs.rs/x?code=1' });
  world.news({ kind: 'finished', url: 'https://docs.rs/x?code=1' });
  park(world.pane, 7, 1);
  assert.equal(world.log.at(-1), 'place main parked');
  const page = await world.wait(world.agent('c', 't1', { kind: 'read' }));
  assert.deepEqual([page.person, page.visited], [true, ['docs.rs']], "by the site's name only");
  const again = await world.wait(world.agent('c', 't1', { kind: 'read' }));
  assert.deepEqual([again.person, again.visited], [false, []], 'and only once');
});

test('a pane nobody uses closes, one on view does not, and the next page is on a new profile', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  await world.pass(IDLE + 10_000);
  assert.equal(world.logged('close main'), 1);
  await assert.rejects(world.wait(world.agent('c', 't1', { kind: 'read' })), 'no page is open any more');
  await world.open('c', 't1', A);
  assert.equal(new Set(world.profiles('main')).size, 2);
  await take(world);
  await world.pass(IDLE * 2);
  assert.equal(world.logged('close main'), 1);
});

test('another conversation gets a pane of its own, once the data of the page before went', async () => {
  const world = makeWorld();
  await world.open('a', 't1', A);
  await world.open('b', 't1', B);
  const at = (start: string) => world.log.findLastIndex((line) => line.startsWith(start));
  assert.ok(at('clear main') > 0 && at('clear main') < at('close main') && at('close main') < at('open main'), world.log.join('\n'));
  assert.equal(new Set(world.profiles('main')).size, 2);
  assert.equal(world.urls.get('main'), B);
});

test("the agent's second tab loads behind, on the profile of the first, and closes with it", async () => {
  const world = makeWorld();
  assert.equal(await world.wait(showPage(world.pane, 'c', A)), true);
  world.tabs.get('c')!.tabs.push({ id: 't2', url: '' });
  assert.equal((await world.open('c', 't2', B)).url, B);
  assert.equal(world.profiles('behind').length, 1);
  assert.deepEqual(world.profiles('main'), world.profiles('behind'), "one conversation's sign-ins are one profile");
  assert.equal(world.urls.get('main'), A, "the person's page stays as it was");
  close(world.pane);
  assert.equal(world.logged('close behind'), 1);
});

test('a view that is gone closes the pane, its late reports change nothing, and the agent hears of it', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const before = world.told.length;
  world.news({ kind: 'gone' });
  world.news({ kind: 'started', url: B });
  world.news({ kind: 'titled' }, 'behind');
  assert.deepEqual([world.logged('close main'), world.told.length], [1, before]);
  const page = await world.open('c', 't1', A);
  assert.deepEqual(page.seen, ["the page's view closed or crashed"]);
});

test('a page that crashed is said to its agent at once, on every call but one that opens a page', async () => {
  const world = makeWorld();
  world.tabs.set('c', { tabs: [{ id: 't1', url: A }, { id: 't2', url: B }], front: 't1' } as never);
  await world.open('c', 't1', A);
  const watching = world.agent('c', 't1', { kind: 'watch', seconds: 60 });
  void watching.catch(() => {});
  await world.pass(1000);
  world.news({ kind: 'gone', crashed: true });
  const crashed = /^Error: the page crashed; open it again with its address$/;
  await assert.rejects(world.wait(watching), crashed);
  await assert.rejects(world.wait(world.agent('c', 't1', { kind: 'read' })), crashed);
  await assert.rejects(world.wait(world.agent('c', 't1', click('Buy'))), crashed);
  assert.equal(world.logged('load main'), 1, 'it is not opened again behind the back of its agent');
  assert.deepEqual((await world.open('c', 't1', A)).seen, []);
  world.news({ kind: 'gone', crashed: true });
  assert.equal((await world.wait(world.agent('c', 't2', { kind: 'read' }))).title, 'Fake page', 'another tab goes on');
});

test('a page that dies while its agent’s call is under way is said to have crashed', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  // The death is heard between the call's start and what it asks of the page.
  world.own['Emulation.setFocusEmulationEnabled'] = () => void world.news({ kind: 'gone', crashed: true });
  await assert.rejects(world.wait(world.agent('c', 't1', { kind: 'read' })), /^Error: the page crashed; open it again with its address$/);
});

test('news of an opening that is over is dropped even while a newer view is open', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const opening = world.pane.made;
  await world.open('d', 't1', A);
  heard(world.pane, { view: 'main', opening, what: { kind: 'started', url: B } });
  assert.equal(world.pane.url, A);
  heard(world.pane, { view: 'main', opening: world.pane.made, what: { kind: 'started', url: B } });
  assert.equal(world.pane.url, B);
});

test('a pane whose first page fails closes instead of waiting blank', async () => {
  const world = makeWorld();
  world.page.failLoad = true;
  await assert.rejects(world.open('c', 't1', A));
  assert.equal(world.logged('close main'), 1);
  world.page.failLoad = false;
  await world.open('c', 't1', A);
  assert.equal(world.logged('open main '), 2);
});

test('a load that never started releases the agent without reading the previous page', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  world.page.dropped = true;
  const before = world.pane.home.clock.steady();
  await assert.rejects(world.open('c', 't1', B), /did not start loading/);
  assert.equal(world.pane.home.clock.steady(), before);
});

test('a page that stops answering closes the pane', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  world.page.hang = 'Page.getFrameTree';
  await assert.rejects(world.wait(world.agent('c', 't1', { kind: 'read' })), { message: 'the page stopped answering' });
  assert.equal(world.logged('close main'), 1);
});

test('an action given up midway closes the pane, a read given up leaves it', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  world.page.hang = 'Runtime.evaluate';
  const giveUp = async (request: Request) => {
    const over = new AbortController();
    const work = world.agent('c', 't1', request, over.signal);
    void work.catch(() => {});
    for (let i = 0; i < 20; i++) await settled();
    over.abort(new Error('given up'));
    await assert.rejects(work, { message: 'given up' });
  };
  await giveUp({ kind: 'read' });
  assert.equal(world.logged('close main'), 0);
  await giveUp(click('More'));
  assert.equal(world.logged('close main'), 1, 'an action still running never meets the hands of the person');
});

test('the screen size is drawn as that screen for the agent and fitted for the person', async () => {
  const world = makeWorld();
  await setSize(world.pane, named('390x844'));
  const page = await world.open('c', 't1', A);
  assert.equal(viewportName(page.size!), '390x844');
  const drawn = () => world.callsOf('Emulation.setDeviceMetricsOverride');
  assert.deepEqual([drawn()[0]!.width, drawn()[0]!.mobile], [390, true]);
  assert.equal(world.callsOf('Emulation.setTouchEmulationEnabled')[0]!.enabled, true);
  await take(world, 1, { x: 0, y: 0, width: 195, height: 422 });
  assert.equal(drawn().at(-1)!.scale, 0.5);
  const sent = drawn().length;
  await world.wait(place(world.pane, 7, 1, { x: 0, y: 0, width: 195, height: 422 }));
  assert.equal(drawn().length, sent, 'the same box again sends nothing');
  await setSize(world.pane, null);
  assert.equal(world.callsOf('Emulation.clearDeviceMetricsOverride').length, 1);
  assert.equal(world.callsOf('Emulation.setTouchEmulationEnabled').at(-1)!.enabled, false);
});

test('the agent looks at several sizes and the page comes back to its own', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const page = await world.wait(world.agent('c', 't1', { kind: 'sizes', sizes: [named('1920x1080')!, named('390x844')!] }));
  assert.deepEqual(page.looks.map((look) => [look.picture !== null, look.turn]), [[true, null], [true, null]]);
  assert.deepEqual(world.callsOf('Emulation.setDeviceMetricsOverride').map((p) => p.width), [1920, 390]);
  assert.equal(world.callsOf('Emulation.clearDeviceMetricsOverride').length, 1);
});

test('the page takes the corners of the card once per change', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const added = () => world.callsOf('Page.addScriptToEvaluateOnNewDocument');
  await setRound(world.pane, 12, [1, 2, 3]);
  await setRound(world.pane, 12, [1, 2, 3]);
  assert.equal(added().length, 1, 'the same corners again send nothing');
  const source = String(added()[0]!.source);
  assert.ok(source.includes('const r = 12;') && source.includes('1, 2, 3') && !source.includes('__R__'));
  await setRound(world.pane, 500, [1, 2, 3]);
  assert.equal(world.callsOf('Page.removeScriptToEvaluateOnNewDocument')[0]!.identifier, 'script0', 'the old script goes first');
  assert.ok(String(added()[1]!.source).includes('const r = 32;'), "no corner is rounder than the card's");
  await setRound(world.pane, Number.NaN, [0, 0, 0]);
  assert.ok(String(added()[2]!.source).includes('const r = 0;'), 'an odd radius is square');
});

test("a pick on the person's page comes back masked, with a picture only when nothing secret is in it", async () => {
  const world = makeWorld();
  const ask = (conversation = 'c', on = true) => world.wait(pick(world.pane, conversation, on));
  assert.deepEqual(await ask(), { ended: true }, 'no page, no pick mode');
  await world.open('c', 't1', A);
  assert.deepEqual(await ask(), { ended: true }, "a page out of sight is not the person's");
  await take(world);
  assert.deepEqual(await ask('d'), { ended: true }, 'only the conversation whose page it is');
  world.page.pick = { ok: true, waiting: true };
  assert.deepEqual(await ask(), { waiting: true });
  assert.equal(world.callsOf('Runtime.evaluate').at(-1)!.awaitPromise, true);
  const picks = (text: string, secret: boolean, near: string[], href: string) => {
    world.page.pick = { ok: true, turn: '', picked: { role: 'button', name: 'Save', text, selector: '#save', secret, near, href, rect: [10, 20, 80, 30], x: 0, y: 100, vw: 800, vh: 600 } };
  };
  picks('Save changes', false, [], `${A}#top`);
  const plain = await ask();
  assert.deepEqual(plain.picked, { role: 'button', name: 'Save', text: 'Save changes', selector: '#save', page: A });
  assert.equal(typeof plain.picture, 'string');
  assert.deepEqual(world.callsOf('Page.captureScreenshot').at(-1)!.clip, { x: 10, y: 120, width: 80, height: 30, scale: 2 });
  const shots = world.callsOf('Page.captureScreenshot').length;
  picks('[hidden]', true, [], A);
  assert.equal((await ask()).picture, null, 'nor a password field');
  picks('Save', false, ['ghp_16C7e42F292c6912E7710c838347Ae178B4a'], A);
  assert.equal((await ask()).picture, null, 'nor a field beside it that holds a key');
  picks('Save', false, [], B);
  const other = await ask();
  assert.ok(other.picked && other.picture === null, "another document than the view's: words, never its pixels");
  assert.equal(world.callsOf('Page.captureScreenshot').length, shots);
  assert.deepEqual(await ask('c', false), { ended: true });
  assert.ok(String(world.callsOf('Runtime.evaluate').at(-1)!.expression).includes('"kind":"unpick"'));
});

test('back, forward and reload work only on the page the person looks at', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  assert.equal(await step(world.pane, 'c', 'back'), false, "a pane out of sight is not the person's to move");
  await take(world);
  assert.deepEqual([await history(world.pane, 'c'), await history(world.pane, 'd')], [[true, true], [false, false]]);
  assert.equal(await step(world.pane, 'd', 'back'), false);
  for (const way of ['back', 'forward', 'reload']) assert.equal(await step(world.pane, 'c', way), true, way);
  assert.equal(await step(world.pane, 'c', 'sideways'), false);
  assert.deepEqual(world.callsOf('Page.navigateToHistoryEntry').map((p) => p.entryId), [10, 12]);
  assert.equal(world.callsOf('Page.reload').length, 1);
});

test('live reload pictures the visible tab, waits while it is parked, and keeps to its interval', async () => {
  const world = makeWorld();
  world.page.followReload = true;
  const browser = paneBrowser(world.pane);
  await world.wait(showPage(world.pane, 'c', LOCAL));
  await take(world);
  browser.projectEdited('other');
  browser.projectEdited('c');
  await world.pass(3_000);
  assert.deepEqual(world.livePictures, [{ conversation: 'c', part: 'current-part', picture: 'jpeg' }]);
  assert.deepEqual([world.callsOf('Page.reload').length, world.logged('open ')], [1, 1], 'in the view that is there');
  assert.deepEqual(world.callsOf('Page.reload'), [{ live: true }], 'the desktop can defer an automatic reload until focus returns');
  park(world.pane, 7, 1);
  browser.projectEdited('c');
  await world.pass(3_000);
  assert.equal(world.callsOf('Page.reload').length, 1);
  await take(world, 2);
  await world.pass(9_000);
  assert.deepEqual([world.callsOf('Page.reload').length, world.livePictures.length], [2, 2], 'the last reload supplies a picture after the interval');
  browser.projectEdited('c');
  browser.clearLiveReload('c');
  await world.pass(4_000);
  assert.equal(world.callsOf('Page.reload').length, 2);
});

test('sign-ins come over to one conversation only, and go when forgotten', async () => {
  const world = makeWorld();
  const { pane } = world;
  await world.wait(showPage(pane, 'c', A));
  assert.deepEqual(await cookieProfiles(pane), [{ id: 'firefox/a', name: 'Default', lastUsed: true }]);
  const { ticket, sites } = await cookieSites(pane, 'firefox/a');
  assert.deepEqual(sites[1], { name: 'other.org', cookies: 1, kind: 'money' }, 'no cookie and no host crosses into the screen');
  await assert.rejects(importCookies(pane, 'c', 'wrong', ['example.com']), { key: 'error.cookies.stale' });
  await assert.rejects(importCookies(pane, 'c', ticket, ['nothing.net']), { key: 'error.cookies.stale' });
  assert.equal(await world.wait(importCookies(pane, 'c', ticket, ['example.com'])), 1);
  assert.deepEqual([heldSites(pane, 'c'), heldSites(pane, 'd')], [['example.com'], []]);
  const set = () => world.callsOf('Network.setCookies');
  assert.equal((set()[0]!.cookies as { domain: string }[])[0]!.domain, '.example.com');
  assert.equal(world.callsOf('Page.reload').length, 1, 'the page on view loads again with them');
  await world.wait(showPage(pane, 'd', B));
  assert.equal(set().length, 1, "another conversation's page never gets them");
  await world.wait(showPage(pane, 'c', A));
  assert.equal(set().length, 2, "its own conversation's next pane does");
});

const profilesOf = (world: World, view: string) => world.log.filter((line) => line.startsWith(`open ${view} `)).map((line) => line.split(' ')[2]);
test('forgetting sign-ins closes both views and opens the page again on a new profile, where it was', async () => {
  const world = makeWorld();
  const { pane } = world;
  await world.wait(showPage(pane, 'c', A));
  await take(world);
  await world.open('c', 't2', B);
  await world.wait(forgetCookies(pane, 'c'));
  const [before, after, ...more] = profilesOf(world, 'main');
  assert.ok(before && after && before !== after && more.length === 0, 'what the old page still sends reaches no page of the new one');
  assert.equal(world.log.filter((line) => line === 'close behind').length, 1);
  assert.deepEqual([pane.open, pane.shown, pane.url, pane.behind?.open], [true, true, A, false]);
  assert.equal(world.log.filter((line) => line.startsWith('place main')).at(-1), 'place main 0 0 400 300');
});

test('accepting a certificate retry reopens the visible page on a fresh profile', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  await take(world);
  world.news({ kind: 'reopen', url: A });
  await settled();
  assert.equal(new Set(world.profiles('main')).size, 2);
  assert.deepEqual([world.pane.shown, world.pane.url, world.pane.tab], [true, A, 't1']);
});

test('a page opened again after forgetting never comes over a column that closed meanwhile', async () => {
  const world = makeWorld();
  const { pane } = world;
  await world.wait(showPage(pane, 'c', A));
  await take(world);
  const forgetting = forgetCookies(pane, 'c');
  while (!world.log.includes('close main')) await Promise.resolve();
  park(pane, 7, 1);
  await world.wait(forgetting);
  assert.deepEqual([pane.open, pane.shown], [true, false]);
});

test('clearing a conversation closes its page and empties its tabs', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  await world.wait(clearConversation(world.pane, 'c'));
  assert.deepEqual([world.logged('clear main'), world.logged('close main'), world.tabs.get('c')], [1, 1, { tabs: [] }]);
  await world.wait(showPage(world.pane, 'd', B));
  await world.wait(clearConversation(world.pane, 'c'));
  assert.equal(world.logged('close main'), 1, "another conversation's page is left as it is");
});

test('closing onto a blank tab releases the old page', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  await stepTabs(world.pane, 'c', { kind: 'new' });
  await world.wait(stepTabs(world.pane, 'c', { kind: 'close', tab: 't1' }));
  assert.equal(world.tabs.get('c')?.front, 't2');
  assert.deepEqual([world.pane.open, world.pane.tab, world.pane.url], [false, null, null]);
});

test('a refused closeOthers never clears the live page', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  await stepTabs(world.pane, 'c', { kind: 'new' });
  world.pane.home.tab = async () => null;
  for (const answer of [true, 'timeout']) {
    world.own['Faber.leave'] = () => answer;
    assert.equal(await world.wait(stepTabs(world.pane, 'c', { kind: 'closeOthers', tab: 't2' })), null);
    assert.deepEqual([world.pane.open, world.pane.url], [true, A]);
  }
  assert.deepEqual(world.callsOf('Faber.leave'), [{}, {}]);
});

test('a late Leave answer releases the pane and keeps the tab', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  const decision = Promise.withResolvers<boolean>();
  world.own['Faber.leave'] = () => decision.promise;
  const closing = stepTabs(world.pane, 'c', { kind: 'close', tab: 't1' });
  await settled();
  await world.pass(CALL);
  decision.resolve(true);
  assert.equal(await closing, null);
  assert.equal(world.tabs.get('c')?.front, 't1');
  assert.ok(world.pane.open);
});

test('a minute reading the Leave question still closes the tab', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  const decision = Promise.withResolvers<boolean>();
  world.own['Faber.leave'] = () => {
    world.news({ kind: 'checkingLeave' });
    return decision.promise;
  };
  const closing = stepTabs(world.pane, 'c', { kind: 'close', tab: 't1' });
  await world.pass(60_000);
  decision.resolve(true);
  assert.equal((await world.wait(closing))?.tabs.tabs.length, 0);
  assert.equal(world.pane.open, false);
});

test('closing the last tab waits for Leave and respects Stay', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  const decision = Promise.withResolvers<boolean>();
  world.own['Faber.leave'] = () => decision.promise;
  const closing = stepTabs(world.pane, 'c', { kind: 'close', tab: 't1' });
  await settled();
  assert.equal(world.tabs.get('c')!.front, 't1');
  decision.resolve(false);
  assert.equal(await closing, null);
  assert.ok(world.pane.open);
  world.own['Faber.leave'] = () => 'timeout';
  await world.wait(stepTabs(world.pane, 'c', { kind: 'close', tab: 't1' }));
  assert.equal(world.pane.open, false);
  assert.equal(world.tabs.get('c')!.tabs.length, 0);
});

test("the person's tab steps show the tab in front, and the last tab closed closes the page", async () => {
  const world = makeWorld();
  const { pane } = world;
  await world.wait(showPage(pane, 'c', A));
  const added = await stepTabs(pane, 'c', { kind: 'new' });
  assert.deepEqual([added?.tab, added?.tabs.front], ['t2', 't2']);
  assert.ok(world.told.some(([name, id]) => name === 'faber:site-tabs' && id === 'c'), 'the strip hears of it');
  await world.wait(go(pane, 'c', B));
  await world.wait(stepTabs(pane, 'c', { kind: 'close', tab: 't2' }));
  assert.equal(world.urls.get('main'), A, 'the tab left in front loads its page again');
  await world.wait(stepTabs(pane, 'c', { kind: 'close', tab: 't1' }));
  assert.equal(pane.open, false);
});

test('the agent hears what the page did once, and a watch waits for news', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const saw = (line: string) => world.news({ kind: 'saw', line });
  saw('request failed: POST example.org/api/save 500');
  saw('request failed: POST example.org/api/save 500');
  saw('a new window was not opened: example.org/x\nrejected');
  const read = () => world.wait(world.agent('c', 't1', { kind: 'read' }));
  const { seen } = await read();
  assert.deepEqual([seen.length, seen[1]!.includes('\n')], [2, false], 'a repeat of the line before is not kept again');
  assert.deepEqual((await read()).seen, [], 'and only once');
  const watching = world.agent('c', 't1', { kind: 'watch', seconds: 20 });
  await world.pass(2_000);
  saw('page error: boom');
  assert.deepEqual((await world.wait(watching)).seen, ['page error: boom']);
  assert.deepEqual((await world.wait(world.agent('c', 't1', { kind: 'watch', seconds: 3 }))).seen, []);
});

test("the page's errors reach the screen a few times a second at most, and start over with a new page", async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const told = () => world.told.filter(([name]) => name === 'faber:site-errors').length;
  for (let n = 0; n < 5; n++) world.news({ kind: 'devtools', method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: `boom ${n}` } } });
  assert.equal(told(), 1);
  await world.pass(600);
  assert.equal(told(), 2, 'the last change is always told');
  assert.equal(world.pane.errors.list().length, 5);
  assert.equal((await world.wait(world.agent('c', 't1', { kind: 'read' }))).seen.length, 5, 'the agent hears them too');
  world.news({ kind: 'started', url: B });
  assert.deepEqual(world.pane.errors.list(), []);
});

/** A flow of steps, each action as the step it is. */
const stepsOf = (...steps: (Step | Request)[]): Request => ({ kind: 'steps', steps: steps.map((s) => (s.kind === 'wait' || s.kind === 'assert' || s.kind === 'act' ? s : { kind: 'act', request: s })) });

test('a flow runs its steps in order, stops at the first that fails and reads once', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const flow = async (...steps: (Step | Request)[]) => (await world.wait(world.agent('c', 't1', stepsOf(...steps)))).steps;
  const first = await flow(click('More'), { kind: 'assert', text: 'hello', absent: false }, { kind: 'assert', text: 'gone', absent: true }, { kind: 'back' });
  assert.deepEqual(first, ['1. click "More" - done', '2. check "hello" is on the page - done', '3. check "gone" is gone - failed: that text is still on the page']);
  assert.deepEqual([ran(world, 'click'), ran(world, 'back')], [1, 0]);
  const chained = await flow({ kind: 'open', url: A }, click('More'), click('Next'));
  assert.ok(chained.length === 3 && chained.every((line) => line.endsWith('done')), chained.join('\n'));
  assert.match((await flow({ kind: 'wait', text: 'never', seconds: 2 }))[0]!, /failed: that text did not appear/);
  const paid = await flow(click('Pay now'), click('More'));
  assert.deepEqual(paid, ['1. click "Pay now" - failed: the page asks for a payment, which only the person does']);
});

test('a flow never goes on after the person took the pane, and a drag ends before they have it', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  park(world.pane, 7, 0);
  const running = world.agent('c', 't1', stepsOf(click('More'), { kind: 'wait', text: null, seconds: 10 }, click('Next')));
  await world.pass(5_000);
  await world.wait(place(world.pane, 7, 1, box));
  park(world.pane, 7, 1);
  assert.match((await world.wait(running)).steps[2]!, /^3\. click .* - failed: the person took over/);
  assert.equal(ran(world, 'click'), 1, 'nothing is clicked on the page they used');
  const sent = () => world.callsOf('Input.dispatchMouseEvent');
  const dragging = world.agent('c', 't1', { kind: 'at', x: 40, y: 50, to: [90, 50] });
  void dragging.catch(() => {});
  while (sent().length < 4) await world.pass(5);
  await world.wait(place(world.pane, 7, 2, box));
  const atPlace = sent().length;
  assert.equal(sent().at(-1)!.type, 'mouseReleased');
  await assert.rejects(world.wait(dragging), 'the agent hears that they took it');
  assert.equal(sent().length, atPlace);
});

test('a picture comes only when asked, and a point is clicked only where there is no control', async () => {
  const world = makeWorld();
  await world.open('c', 't1', A);
  const ask = (request: Request) => world.wait(world.agent('c', 't1', request));
  assert.equal((await ask({ kind: 'read' })).shot, null);
  assert.equal(Buffer.from((await ask({ kind: 'shot', shot: { kind: 'labeled' } })).shot!).toString(), 'jpeg');
  assert.deepEqual([ran(world, 'label'), ran(world, 'unlabel')], [1, 1], 'the numbers go on for the picture and come off again');
  assert.ok((await ask({ kind: 'shot', shot: { kind: 'region', x: 10, y: 20, width: 100, height: 50 } })).shot);
  assert.deepEqual(world.callsOf('Page.captureScreenshot').at(-1)!.clip, { x: 10, y: 20, width: 100, height: 50, scale: 4 });
  const sent = () => world.callsOf('Input.dispatchMouseEvent').length;
  await ask({ kind: 'at', x: 40, y: 50, to: null });
  assert.equal(sent(), 3);
  await ask({ kind: 'at', x: 40, y: 50, to: [90, 50] });
  assert.equal(sent(), 3 + 11);
  await assert.rejects(ask({ kind: 'at', x: 13, y: 5, to: null }), /Buy now.*by its number/);
  assert.equal(sent(), 14, 'a control is refused with nothing sent');
});

test('pictures of a local app use one parked view and leave the page of the person alone', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  const browser = paneBrowser(world.pane);
  const before = world.log.length;
  world.settings.blockedHosts = ['127.0.0.1'];
  assert.equal(Buffer.from((await world.wait(browser.captureLocal(LOCAL)))!).toString(), 'jpeg');
  const lines = world.log.slice(before);
  assert.match(lines[0]!, /^open capture faber-pane-/);
  assert.deepEqual(lines.slice(1), ['capture blocked hosts: 127.0.0.1', `load capture ${LOCAL}`, 'close capture']);
  assert.equal(world.urls.get('main'), A);
  world.settings.blockedHosts = ['localhost'];
  assert.deepEqual([await browser.captureLocal(A), await browser.captureLocal(LOCAL)], [null, null]);
  world.settings.blockedHosts = [];
  world.page.failLoad = true;
  assert.equal(await world.wait(browser.captureLocal(LOCAL)), null);
  assert.equal(world.logged('close capture'), 2);
});

test('developer mode runs the picked extensions in a profile of its own, away from the agent and the sign-ins', async () => {
  const data = temporaryFolder('developer');
  const folder = path.join(data, 'extension');
  await mkdir(folder);
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Mine', version: '1.0', permissions: ['cookies'] }));
  const world = makeWorld(data);
  const { pane } = world;
  const loads: unknown[] = [];
  const drops: unknown[] = [];
  world.own['Faber.extensionLoad'] = (params) => (loads.push(params.folder), { id: `id${loads.length}` });
  world.own['Faber.extensionRemove'] = (params) => void drops.push(params.id);
  world.settings.extensionDevMode = true;
  world.settings.browserExtensions = [{ folder, enabled: true }, { folder: path.join(data, 'off'), enabled: false }];
  assert.equal(await world.wait(showPage(pane, 'c', A)), true);
  assert.deepEqual([world.profiles('main'), loads], [[path.join(data, 'browser-developer-profile')], [folder]]);
  await assert.rejects(cookieSites(pane, 'firefox/a'), { key: 'error.cookies.devMode' });
  await world.open('c', 't1', B);
  assert.match(world.profiles('behind')[0]!, /^faber-pane-/, 'the agent never browses where extensions run');
  assert.equal(world.urls.get('main'), A);
  await setExtension(pane, folder, 'off');
  assert.deepEqual(drops, ['id1']);
  const rows = await addExtension(pane, folder);
  assert.deepEqual(rows[0], { folder, name: 'Mine', version: '1.0', missing: ['cookies'], error: null, enabled: true, reloaded: false });
  assert.equal(loads.length, 2);
  world.settings.extensionDevMode = false;
  followMode(pane);
  assert.equal(pane.open, false, 'the next page opens on the usual private profile');
  await world.wait(showPage(pane, 'c', A));
  assert.match(world.profiles('main')[1]!, /^faber-pane-/);
});

test('an extension turned off or removed while it loads does not stay', async () => {
  const data = temporaryFolder('developer-late');
  const folders = ['one', 'two'].map((name) => path.join(data, name));
  for (const folder of folders) {
    await mkdir(folder);
    await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Mine', version: '1.0' }));
  }
  const world = makeWorld(data);
  const loaded = new Set<unknown>();
  const loads: unknown[] = [];
  world.own['Faber.extensionLoad'] = async ({ folder }) => {
    loads.push(folder);
    // While the first is on its way, the person takes it out and turns the second off.
    if (folder === folders[0]) {
      await setExtension(world.pane, folders[0]!, 'remove');
      await setExtension(world.pane, folders[1]!, 'off');
    }
    loaded.add(folder);
    return { id: folder };
  };
  world.own['Faber.extensionRemove'] = ({ id }) => void loaded.delete(id);
  world.settings.extensionDevMode = true;
  world.settings.browserExtensions = folders.map((folder) => ({ folder, enabled: true }));
  assert.equal(await world.wait(showPage(world.pane, 'c', A)), true);
  assert.deepEqual([[...loaded], loads], [[], [folders[0]]]);
  await setExtension(world.pane, folders[1]!, 'on');
  assert.deepEqual([...loaded], [folders[1]]);
});

test('the window commands answer with the shapes the screen reads', async () => {
  const world = makeWorld();
  const { handlers, news } = browserPane(world.pane.home);
  const call = { outside: false, checkRevoked() {} };
  assert.equal(await handlers.site_tab!({ id: 'c', step: 'bring', tab: null }, call), null, 'a step that names no tab it needs does nothing');
  assert.equal(await handlers.site_tab!({ id: 'c', step: 'nonsense', tab: 't1' }, call), null);
  const size = await handlers.site_size!({ pick: true, size: '390x844' }, call);
  assert.deepEqual([size.now, size.sizes.at(-2)], ['390x844', { name: '390x844', screen: 'phone', width: 390, height: 844 }]);
  assert.equal((await handlers.site_size!({ pick: true, size: null }, call)).now, null);
  assert.equal(await world.wait(Promise.resolve(handlers.site_open!({ id: 'c', url: A }, call))), true);
  // This pane is the first its counter opened.
  news({ view: 'main', opening: 1, what: { kind: 'devtools', method: 'Runtime.exceptionThrown', params: { exceptionDetails: { text: 'boom' } } } });
  assert.deepEqual(await handlers.site_errors!({ id: 'c' }, call), [{ text: 'boom', at: '', network: false }]);
  assert.deepEqual(await handlers.site_errors!({ id: 'd' }, call), []);
  assert.deepEqual(await handlers.site_extensions!({}, call), []);
});
