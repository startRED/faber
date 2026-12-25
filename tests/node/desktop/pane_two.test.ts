import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paneBrowser } from '../../../src/host/pane/agent.ts';
import { clearConversation, forgetCookies, park, place, showPage } from '../../../src/host/pane/person.ts';
import { A, B, makeWorld } from './pane-world.ts';

const box = { x: 0, y: 0, width: 400, height: 300 };

test('forgetting sign-ins also closes the agent’s page behind, which ran signed in', async () => {
  const world = makeWorld();
  await world.wait(showPage(world.pane, 'c', A));
  world.tabs.get('c')!.tabs.push({ id: 't2', url: '' });
  await world.open('c', 't2', B);
  await world.wait(forgetCookies(world.pane, 'c'));
  assert.equal(world.logged('close behind'), 1);
  // The page on view opens again on a profile that was never signed in.
  assert.equal(world.logged('close main'), 1);
  assert.equal(new Set(world.profiles('main')).size, 2);
});

for (const [name, forget] of [['forgetting sign-ins', forgetCookies], ['clearing the browsing data', clearConversation]] as const) {
  test(`${name} also closes the page of an agent that works alone, in developer mode, and only that conversation's`, async () => {
    const world = makeWorld();
    world.settings.extensionDevMode = true;
    await world.wait(showPage(world.pane, 'person', A));
    await world.open('c', 't1', B);
    await world.wait(forget(world.pane, 'other'));
    assert.deepEqual([world.logged('clear behind'), world.logged('close behind')], [0, 0]);
    await world.wait(forget(world.pane, 'c'));
    assert.deepEqual([world.logged('clear behind'), world.logged('close behind'), world.logged('close main')], [1, 1, 0]);
    await world.open('c', 't1', B);
    assert.equal(new Set(world.profiles('behind')).size, 2, 'the site meets a profile it never saw');
  });
}

test('two conversations keep their own pending edit and their own interval between live pictures', async () => {
  const world = makeWorld();
  world.page.followReload = true;
  const browser = paneBrowser(world.pane);
  const [first, second] = ['http://localhost:4321/', 'http://localhost:4322/'];
  assert.equal(await world.wait(showPage(world.pane, 'first', first)), true);
  park(world.pane, 7, 0);
  browser.projectEdited('first');
  assert.equal(await world.wait(showPage(world.pane, 'second', second)), true);
  browser.projectEdited('second');
  assert.equal(await world.wait(place(world.pane, 7, 1, box)), true);
  await world.pass(3_000);
  assert.equal(await world.wait(showPage(world.pane, 'first', first)), true);
  assert.equal(await world.wait(place(world.pane, 7, 2, box)), true);
  await world.pass(3_000);
  assert.deepEqual(world.livePictures.map((picture) => picture.conversation), ['second', 'first']);
  const reloads = world.callsOf('Page.reload').length;
  assert.equal(reloads, 2);
  browser.projectEdited('first');
  browser.clearLiveReload('first');
  await world.pass(9_000);
  assert.equal(world.callsOf('Page.reload').length, reloads);
  assert.ok(world.pane.reloads.has('second') && !world.pane.reloads.has('first'));
});
