// What the person was told is done is on the disk by then: a Faber that is ended right after an answer loses nothing of it.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { startHost } from '../../../src/host/run.ts';
import type { Conversation, QueuedTurn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('answered');
mkdirSync(join(root, 'home'));
// No CLI of this PC is found or started, and nothing of the person's is read.
for (const name of ['USERPROFILE', 'APPDATA', 'HOME', 'LOCALAPPDATA']) process.env[name] = join(root, 'home');
process.env['PATH'] = '';

const ID = '11111111-1111-4111-8111-111111111111';
const item = (n: number): QueuedTurn => ({ id: `item-${n}`, text: `Later ${n}`, at: n, held: true, choice: { vendor: 'claude' } });

test('a command that changes a conversation answers once the change is on the disk', async () => {
  const dataDir = join(root, 'data');
  const file = join(dataDir, 'conversations', `${ID}.json`);
  mkdirSync(join(dataDir, 'conversations'), { recursive: true });
  writeFileSync(file, JSON.stringify({
    id: ID, title: 'Old', area: 'chat', createdAt: 1, updatedAt: 1, ended: { at: 1, kind: 'done', workMs: 1 }, queued: [0, 1, 2, 3].map(item),
    messages: [{ id: 'q', role: 'user', text: 'Hi', at: 1 }, { id: 'a', role: 'assistant', text: 'Hello', at: 2, status: 'done', parked: [{ toolUseId: 'p', kind: 'command', tool: 'Bash', label: 'rm x', at: 2 }] }],
  }));
  const saved = (): Conversation => JSON.parse(readFileSync(file, 'utf8')) as Conversation;
  const host = await startHost(
    { dataDir, test: true, version: '3.1.0', commit: 'abc123', installedDataDir: null },
    { claude: { definitions: () => [], shorten: async () => undefined } },
    { shell: (async () => false) as never, tell: () => {} } as never,
  );
  const queue = (): readonly string[] => (saved().queued ?? []).map((q) => `${q.id.slice(-1)}${q.after ? ' after' : ''} ${q.text}`);
  const steps: readonly [string, object, () => unknown, unknown][] = [
    ['rename', { title: 'New' }, () => saved().title, 'New'],
    ['pin', { on: true }, () => typeof saved().pinnedAt, 'number'],
    ['pin', { on: false }, () => typeof saved().pinnedAt, 'undefined'],
    ['seen', {}, () => saved().ended, undefined],
    ['parked_seen', { turnId: 'a' }, () => saved().messages[1]?.parkedSeen, true],
    ['edit_queued', { turnId: 'item-0', text: 'Other words' }, () => queue()[0], '0 Other words'],
    ['move_queued', { turnId: 'item-1', up: true }, () => queue().map((q) => q[0]), ['1', '0', '2', '3']],
    ['time_queued', { turnId: 'item-2', after: true }, () => queue()[2], '2 after Later 2'],
    ['remove_queued', { turnId: 'item-3' }, () => queue().length, 3],
    ['set_choice', { choice: { vendor: 'codex' } }, () => saved().choice?.vendor, 'codex'],
  ];
  try {
    const early: string[] = [];
    for (const [command, args, found, wanted] of steps) {
      await host.dispatch({ kind: 'screen' }, command, { id: ID, ...args } as never);
      const now = found();
      if (JSON.stringify(now) !== JSON.stringify(wanted)) early.push(`${command}: ${JSON.stringify(now)}`);
    }
    // An AI marks its own conversation, which no argument names.
    await host.dispatch({ kind: 'agent', conversation: ID }, 'mark_waiting', { note: 'A build' } as never);
    if (saved().waitingOn?.note !== 'A build') early.push(`mark_waiting: ${JSON.stringify(saved().waitingOn)}`);
    assert.deepEqual(early, []);
  } finally {
    await host.stop();
  }
});
