import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { storageWith } from '../../../src/engine/storage.ts';
import { installing, whileInstalling } from '../../../src/engine/tools/install_hold.ts';
import { choiceWith, folder } from './support/chosen.ts';
import type { Services } from '../../../src/contract/ports.ts';

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const services = (asked: string[], busy: boolean): Services =>
  ({
    turns: { running: () => ({ revision: 0, items: [] }) },
    tools: { busy: () => busy },
    log: () => {},
    shell: async (name: string) => void asked.push(name),
  }) as unknown as Services;

test('an install the person started is counted while it runs, also when it fails', async () => {
  const s = services([], false);
  await whileInstalling(s, async () => assert.equal(installing(), true));
  await assert.rejects(whileInstalling(s, async () => Promise.reject(new Error('no'))));
  assert.equal(installing(), false);
});

test('a move asked for while something installs waits for the next start instead of restarting', async (t) => {
  const { data, chosen } = folder(t.name);
  put(join(data, 'tools', 'plugin', 'skills', 'notes', 'SKILL.md'), 'notes');
  put(join(data, 'tools', 'installed.json'), '{"notes":"c1"}');
  const ask = async (s: Services): Promise<unknown> => {
    await choiceWith(s, chosen);
    return storageWith(() => true)(s).handlers!.storage_move_request!({}, { outside: false, checkRevoked: () => {} });
  };
  const asked: string[] = [];
  const made = (busy: boolean): Services => Object.assign(services(asked, busy), { dataDir: data, test: false });
  assert.equal(await ask(made(true)), false);
  await whileInstalling(made(false), async () => assert.equal(await ask(made(false)), false));
  assert.ok(!asked.includes('relaunch'));
  assert.equal(await ask(made(false)), true);
  assert.ok(asked.includes('relaunch'));
});
