// How a reply ends when something went wrong under it: a service that never started, and a silence the CLI then broke.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { BOUND } from '../../../src/engine/silence.ts';
import type { QueuedTurn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('reply-ends');
let desks = 0;
const desk = (vendor: 'claude' | 'codex'): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), vendor });
const done = (ok: boolean) => ({ type: 'done', ok, reason: '', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false }) as never;

test('a service that did not start keeps exactly one copy of the message on its way, which can be sent again', async () => {
  const d = await desk('codex');
  const { id, turn } = await d.working();
  const waiting: QueuedTurn = { id: 'behind', text: 'The service has not started yet.', choice: { vendor: 'codex' }, at: 0, sending: true };
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [waiting]));
  d.says(id, { type: 'error', message: 'reason.codexStartupTimeout', fatal: true });
  await settled();
  const c = d.s.conversations.get(id);
  const queued = (c?.queued ?? []).filter((q) => q.id === 'behind');
  assert.equal(queued.length, 1, 'it waits for the person');
  assert.equal(queued.length + (c?.messages.filter((m) => m.id === 'behind').length ?? 0), 1);
  assert.ok(queued.every((q) => !q.sending));
  const failed = c?.messages.find((m) => m.id === turn.reply);
  assert.deepEqual([failed?.error, failed?.halt], ['reason.codexStartupTimeout', undefined]);
});

test('an answer that finishes after Faber asked it to stop for its silence says nothing of it', async () => {
  const d = await desk('claude');
  d.around.automatic.add('watch');
  const { id } = await d.working();
  for (let at = 0; at <= BOUND; at += 30) (d.clock.tick(30_000), await settled());
  assert.equal(d.commands.filter(({ command }) => command.kind === 'interrupt').length, 1);
  d.says(id, done(true));
  await settled();
  const last = d.s.conversations.get(id)?.messages.at(-1);
  assert.deepEqual([last?.status, last?.error], ['done', undefined]);
});
