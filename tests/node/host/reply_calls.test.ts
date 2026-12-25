import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { replyCalls, shellOver } from '../../../src/host/electron.ts';
import { createLink } from '../../../src/desktop/link.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { Fail } from '../../../src/shared/failure.ts';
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

test('what the desktop refused reaches the engine as a refusal, and a defect of it as a defect', async () => {
  const answers: Record<string, () => unknown> = {
    openLink: () => { throw new Error('error.link.open'); },
    updateCheck: () => Promise.reject({ key: 'error.update.failed', detail: 'offline' }),
    pickFolder: () => { throw new Error('something broke'); },
    reveal: () => 'shown',
  };
  const engine = createLink((frame) => void desktop.heard(frame), {});
  const desktop = createLink((frame) => void engine.heard(frame), answers);
  const shell = shellOver(engine.call as never) as unknown as (name: string, args: unknown) => Promise<unknown>;
  const said = (name: string): Promise<unknown> => shell(name, null).then((ok) => ok, (e: unknown) => (e instanceof Fail ? [e.key, e.detail] : String(e)));
  assert.deepEqual(await said('openLink'), ['error.link.open', undefined]);
  assert.deepEqual(await said('updateCheck'), ['error.update.failed', 'offline']);
  assert.equal(await said('pickFolder'), 'Error: something broke');
  assert.equal(await said('reveal'), 'shown');
});
