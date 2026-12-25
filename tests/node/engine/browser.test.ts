import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pictureName } from '../../../src/core/browser.ts';
import { editInCopy } from '../../../src/engine/browser/edits.ts';
import { browserPictures } from '../../../src/engine/browser/pictures.ts';
import { keptTabs } from '../../../src/engine/browser/tabs.ts';
import type { Message, PlanPart } from '../../../src/shared/model.ts';
import { siteTab, siteTabs } from '../../../src/shared/codec/model.ts';
import type { SiteTabs } from '../../../src/shared/model.ts';
import { later, laterKept } from '../later.ts';
import { temporaryFolder } from '../temp.ts';
import { windowWorld, type WindowWorld } from './window-world.ts';

const root = temporaryFolder('browser');
const START = 'https://docs.example.org/start?q=1';
const message: Message = { id: 'm1', role: 'user', text: 'Look at the docs', at: 1 } as Message;
let worlds = 0;
const opened = async (t: TestContext, dir = join(root, `w${++worlds}`)): Promise<WindowWorld & { dir: string }> => {
  const world = await windowWorld(dir);
  t.after(() => world.engine.stop());
  return { ...world, dir };
};
const saved = async ({ s }: WindowWorld, more: object = {}): Promise<string> => {
  const { id } = s.conversations.create({ area: 'chat', title: 'Docs', messages: [message], ...more });
  await s.conversations.saved(id);
  return id;
};
const seen = (world: WindowWorld, id: string, url: string, title: string | null = null) => keptTabs(world.s.conversations).seen(id, null, url, title);

test('site_tabs: the last page comes back after a restart, and leaves with its conversation', async (t) => {
  const first = await opened(t);
  const id = await saved(first);
  assert.equal(await first.ask('site_tabs', { id }), null, 'one that never had a page has no tabs');
  assert.equal(await seen(first, id, START), true);
  assert.equal(await seen(first, id, `${START}#token=x`, 'Getting started'), true);
  assert.equal(await seen(first, id, START, 'Getting started'), false, 'nothing changed');
  assert.equal(await seen(first, id, 'file:///C:/Users/me/notes.txt', 'Notes'), false);
  assert.equal(await seen(first, 'gone', START), false);
  await first.s.conversations.saved(id);

  const again = await opened(t, first.dir);
  assert.deepEqual(await again.ask('site_tabs', { id }), { tabs: [{ id: 't1', url: START, title: 'Getting started' }], front: 't1', next: 1 });
  assert.equal(await again.ask('site_tabs', { id: 'gone' }), null);
  await again.s.conversations.remove(id);
  assert.equal(await again.ask('site_tabs', { id }), null);
});

test('a step changes the kept tabs, one that names no tab changes nothing, and the last page closed leaves none', async (t) => {
  const world = await opened(t);
  const id = await saved(world);
  const tabs = keptTabs(world.s.conversations);
  assert.equal((await tabs.step(id, { kind: 'show', url: START }))?.tab, 't1');
  await tabs.seen(id, 't1', START, null);
  assert.equal((await tabs.step(id, { kind: 'new' }))?.tab, 't2');
  assert.equal(await tabs.step(id, { kind: 'bring', tab: 't9' }), null);
  assert.equal(await tabs.step(id, { kind: 'show', url: 'file:///C:/x' }), null);
  assert.equal(await tabs.step('gone', { kind: 'new' }), null);
  assert.equal(world.s.conversations.get(id)?.browser?.tabs.length, 2);
  assert.equal((await tabs.step(id, { kind: 'close', tab: 't2' }))?.tab, 't1');
  assert.equal(await tabs.step(id, { kind: 'reopen' }), null, 'nothing with a page was closed');
  assert.deepEqual((await tabs.step(id, { kind: 'clear' }))?.tabs.tabs, []);
  assert.equal(world.s.conversations.get(id)?.browser, undefined);
});

test('what a later Faber wrote in the kept tabs stays when one of them changes', async (t) => {
  const world = await opened(t);
  const kept: SiteTabs = { tabs: [later(siteTab, { id: 't1', url: START })], front: 't1', next: 1 };
  const id = await saved(world, { browser: { ...later(siteTabs, kept), tabs: kept.tabs } });
  assert.equal(await seen(world, id, START, 'Getting started'), true);
  assert.equal((await keptTabs(world.s.conversations).step(id, { kind: 'new' }))?.tab, 't2');
  assert.equal(laterKept(siteTabs, world.s.conversations.get(id)?.browser as SiteTabs), 2);
});

test("the agent acts in a tab of its own, never on the person's page", async (t) => {
  const world = await opened(t);
  const id = await saved(world);
  const tabs = keptTabs(world.s.conversations);
  assert.equal(await tabs.agent(id, false), null, 'no page of its own is open');
  assert.equal(world.s.conversations.get(id)?.browser, undefined, 'asking makes no tab');
  await tabs.seen(id, null, 'https://example.org/mine', 'Mine');
  const own = await tabs.agent(id, true);
  assert.equal(own, 't2');
  assert.equal(await tabs.agent(id, false), own);
  assert.equal(world.s.conversations.get(id)?.browser?.front, 't1', "the person's stays in front");
  await tabs.step(id, { kind: 'close', tab: 't2' });
  assert.equal(await tabs.agent(id, false), null);
  assert.equal(await tabs.agent(id, true), 't3');
});

const part = (id: string, state = 'now'): PlanPart => ({ id, area: 'Search', name: 'Find it', state, since: 0, removed: false, pictures: [] }) as PlanPart;
const call = (id: string, input: object, ok = true) => ({ id, name: 'Browser', input, ok });
const withCopy = (dir: string, tools: object[] = []) => ({
  area: 'project', projectId: 'p1', copy: { path: join(dir, 'copy'), branch: 'faber/x', root: dir, sub: '' }, plan: { steps: [], parts: [part('a')], at: 1, partsAt: 1 },
  messages: [message, { id: 'm2', role: 'assistant', text: '', at: 2, tools }],
});

test('site_pictures and site_picture: live pictures share the history, at most one in ten seconds and never the same twice', async (t) => {
  const world = await opened(t);
  const id = await saved(world, withCopy(world.dir, [call('agent', { url: 'http://localhost/' }), call('window', { app: 'faber-test' })]));
  const pictures = browserPictures(world.s);
  const jpeg = (n: number) => Buffer.alloc(100, n);
  assert.equal(await pictures.publish(id, 'agent', 'a', [{ id: 'agent-s1', bytes: jpeg(1) }, { id: 'agent', bytes: jpeg(1) }]), true);
  await pictures.publish(id, 'window', null, [{ id: 'window', bytes: jpeg(4) }]);
  assert.deepEqual(pictures.livePart(id), { part: 'a' });
  assert.equal(await pictures.keepLive(id, 'a', jpeg(1)), false, 'the same picture as the last one');
  assert.equal(await pictures.keepLive(id, 'a', jpeg(2)), true);
  assert.equal(await pictures.keepLive(id, 'a', jpeg(3)), false, 'too soon');
  const history = (await world.ask('site_pictures', { id })) as { call: string }[];
  assert.equal(history.length, 2);
  const live = history.map((p) => p.call).find((c) => c.startsWith('live-'))!;
  assert.ok(history.some((p) => p.call === 'agent'));
  assert.equal(await world.ask('site_picture', { id, call: live }), `data:image/jpeg;base64,${jpeg(2).toString('base64')}`);
  const old = new Date(Date.now() - 11_000);
  utimesSync(join(world.dir, 'attachments', id, pictureName(live)!), old, old);
  assert.equal(await pictures.keepLive(id, null, jpeg(3)), true);
  assert.deepEqual(world.s.conversations.get(id)?.plan?.parts?.[0]?.pictures, ['agent', live]);
  assert.ok(world.told.some((e) => e.type === 'plan') && world.told.some((e) => e.type === 'sitePictures'));
  world.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
  assert.equal(pictures.livePart(id), null);
  assert.equal(await pictures.keepLive(id, null, jpeg(5)), false);
  assert.ok(!readdirSync(world.dir).some((name) => name.startsWith('.picture-')), 'nothing staged is left');
});

test("site_picture reads an answer's pictures by their exact names, and follows no link out", async (t) => {
  const world = await opened(t);
  const id = await saved(world);
  const answers = join(world.dir, 'attachments', id, 'answer-pictures');
  mkdirSync(answers, { recursive: true });
  writeFileSync(join(answers, 'before-m1-1.jpg'), 'x');
  writeFileSync(join(answers, 'after-m1-1.jpg'), Buffer.alloc(2_000_001));
  assert.equal(await world.ask('site_picture', { id, call: 'before-m1-1.jpg' }), 'data:image/jpeg;base64,eA==');
  assert.equal(await world.ask('site_picture', { id, call: 'after-m1-1.jpg' }), null, 'too big');
  for (const name of ['before-../../../settings.jpg', 'before-m1-2.jpg', 'pictures-m1.json', '../x']) assert.equal(await world.ask('site_picture', { id, call: name }), null, name);
  assert.equal(await world.ask('site_picture', { id: '..', call: 'before-m1-1.jpg' }), null);
  const other = await saved(world);
  const outside = join(root, 'outside');
  mkdirSync(join(outside, 'answer-pictures'), { recursive: true });
  writeFileSync(join(outside, 'answer-pictures', 'before-m1-1.jpg'), 'secret');
  symlinkSync(outside, join(world.dir, 'attachments', other), 'junction');
  assert.equal(await world.ask('site_picture', { id: other, call: 'before-m1-1.jpg' }), null);
});

test('a picture for a conversation that was removed leaves no folder behind', async (t) => {
  const world = await opened(t);
  assert.equal(await browserPictures(world.s).publish('gone', 'x', null, [{ id: 'x', bytes: Buffer.from('x') }]), false);
  assert.throws(() => readdirSync(join(world.dir, 'attachments', 'gone')));
});

test("only a file written inside the conversation's copy reloads its page", () => {
  const copy = { path: join(root, 'copy'), branch: 'faber/x' };
  mkdirSync(join(copy.path, 'src'), { recursive: true });
  const reloads = (name: string, input: unknown) => editInCopy(copy, { name, input } as never);
  assert.equal(reloads('Write', { file_path: 'src/index.html', content: 'x' }), true);
  assert.equal(reloads('Write', { file_path: join(copy.path, 'src', 'index.html') }), true);
  assert.equal(reloads('Read', { file_path: 'src/index.html' }), false);
  assert.equal(reloads('Write', { file_path: join(root, 'outside.txt') }), false);
  assert.equal(reloads('fileChange', [{ path: 'app.ts', diff: '-old\n+new' }]), true);
  assert.equal(reloads('fileChange', [{ path: 'removed.ts', kind: { type: 'delete' } }]), true);
  assert.equal(reloads('fileChange', { 'index.html': { update: { unified_diff: '+new' } } }), true);
  assert.equal(reloads('fileChange', { 'index.html': 'text' }), false);
});

test('the pane answers over the main process: blocked hosts go first, a refused address opens nothing, a closed engine closes it', async (t) => {
  const world = await opened(t);
  const id = await saved(world);
  for (const name of ['paneBlockedHosts', 'paneOpen', 'panePlace', 'paneLoad', 'paneClose']) world.answers[name] = () => undefined;
  world.answers.paneCall = () => ({});
  await world.s.store.settings.change((now) => ({ ...now, blockedHosts: ['bank.example'] }));
  await world.engine.start();
  assert.deepEqual(world.asked.find(([name]) => name === 'paneBlockedHosts')?.[1], { hosts: ['bank.example'] });
  await assert.rejects(async () => world.ask('site_open', { id, url: 'https://login.bank.example:8443/' }), /blockedHost/);
  assert.ok(!world.asked.some(([name]) => name === 'paneOpen'));
  assert.equal(await world.ask('site_extensions', {}).then((rows) => (rows as unknown[]).length), 0);
  assert.deepEqual(await world.ask('site_errors', { id }), []);
  assert.ok(readFileSync(join(world.dir, 'settings.json'), 'utf8').includes('bank.example'));
});
