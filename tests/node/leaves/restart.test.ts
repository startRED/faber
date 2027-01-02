import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { installGate } from '../../../src/engine/install_gate.ts';
import { storageWith } from '../../../src/engine/storage.ts';
import { installing, whileInstalling } from '../../../src/engine/tools/install_hold.ts';
import { choiceWith, folder } from './support/chosen.ts';
import type { Services } from '../../../src/contract/ports.ts';

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
interface Work { busy?: boolean; model?: boolean; goal?: boolean; sweep?: boolean; keeps?: boolean }
const services = (asked: string[], { busy = false, model = false, goal = false, sweep = false, keeps = false }: Work = {}): Services =>
  ({
    local: { working: () => model },
    goals: { goalRunning: () => goal },
    copies: { sweeping: () => sweep },
    sessions: { workWaits: () => false, leftRunning: () => false },
    news: { say: () => {} },
    conversations: { loaded: () => (keeps ? [{ keepGoing: {} }] : []) },
    apps: { running: () => false },
    terminals: { working: () => false },
    turns: { running: () => ({ revision: 0, items: [] }) },
    tools: { busy: () => busy },
    log: () => {},
    shell: async (name: string) => void asked.push(name),
  }) as unknown as Services;

test('an install the person started is counted while it runs, also when it fails', async () => {
  const s = services([]);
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
  const made = (work?: Work): Services => Object.assign(services(asked, work), { dataDir: data, test: false });
  for (const work of ['busy', 'model', 'goal', 'sweep', 'keeps']) assert.equal(await ask(made({ [work]: true })), false, work);
  await whileInstalling(made(), async () => assert.equal(await ask(made()), false));
  assert.ok(!asked.includes('relaunch'));
  assert.equal(await ask(made()), true);
  assert.ok(asked.includes('relaunch'));
});

test('an update waits for a local model at work and for a copy sweep', () => {
  for (const work of ['model', 'sweep']) assert.throws(() => installGate(services([], { [work]: true }), async () => null).admit(), work);
  installGate(services([]), async () => null).admit();
});
