// The person asks to move the installed tools: the command leaves the request and restarts, and the next start moves them.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { storageWith } from '../../../src/engine/storage.ts';
import { openChoice } from '../../../src/host/storage_choice.ts';
import { atStart, moveStatus } from '../../../src/host/storage_choice/storage_move.ts';
import { choiceWith, folder } from './support/chosen.ts';

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

test('a move asked for by the command restarts Faber, and the next start takes the tools to the chosen folder', async (t) => {
  const { data, chosen } = folder(t.name);
  const skill = join('tools', 'plugin', 'skills', 'notes', 'SKILL.md');
  put(join(data, skill), 'notes');
  put(join(data, 'tools', 'installed.json'), '{"notes":"c1"}');
  const asked: string[] = [];
  const s = {
    dataDir: data, test: false, sessions: {}, news: { say: () => {} }, log: () => {}, tools: { busy: () => false },
    local: { working: () => false }, goals: { goalRunning: () => false }, copies: { sweeping: () => false },
    conversations: { loaded: () => [] }, turns: { running: () => ({ revision: 0, items: [] }) },
    shell: async (name: string) => void asked.push(name),
  } as unknown as Services;
  await choiceWith(s, chosen);
  const call = { outside: false, checkRevoked: () => {} };
  assert.equal(await storageWith(() => true)(s).handlers!.storage_move_request!({}, call), true);
  assert.deepEqual(asked, ['relaunch']);
  assert.equal(readFileSync(join(data, skill), 'utf8'), 'notes', 'nothing moves while Faber runs');

  // The next start, as the host opens it.
  const choice = await openChoice(data, false);
  const target = choice.status().folder;
  const steps: unknown[] = [];
  const held = await atStart(data, choice, { storageMove: (step) => void steps.push(step) }, async () => ({ close: () => {} }));
  t.after(() => held.close());
  assert.ok(steps.length > 0, 'the move is shown while it happens');
  assert.equal(readFileSync(join(target, skill), 'utf8'), 'notes');
  assert.equal((await moveStatus(data, choice, true)).pending, false, 'asked once, done once');
  assert.ok(!existsSync(join(data, 'storage-move', 'request.json')));
});
