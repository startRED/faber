import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { replyCalls } from '../../../src/host/electron.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import type { Settings } from '../../../src/shared/model.ts';

const callsWith = (settings: Settings) => {
  const services = { version: '1', news: eventBus<EngineNews>(() => {}), store: { settings: { now: () => settings } } } as unknown as Services;
  return replyCalls(async () => services);
};

test('a drawn page uses the network only where the person left the live web on', async () => {
  assert.equal(await callsWith({}).visualNetwork(null), true);
  assert.equal(await callsWith({ webSearch: 'cached' }).visualNetwork(null), false);
  assert.equal(await callsWith({ webSearch: 'off' }).visualNetwork(null), false);
});

test('the engine answers for the pieces of a reply: one nobody opened is closed', async () => {
  const calls = callsWith({});
  await calls.mediaClear(null);
  assert.deepEqual(await calls.mediaRead({ token: 'nobody', range: null }), { error: 'error.media.closed', length: null });
});
