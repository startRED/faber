// A queued return behind a permission that Faber's closing left unanswered. Ported from `engine/tests/resume_cut.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { RESUME_WAIT } from '../../../src/engine/install_gate.ts';
import type { QueuedTurn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('resume-hold');
let desks = 0;
const desk = (options: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), settings: { permissions: 'ask' }, ...options });
const restart = async (d: Desk): Promise<Desk> => {
  await d.engine.stop();
  for (const c of d.s.conversations.loaded()) await d.s.conversations.saved(c.id);
  return desk({ disk: d.disk, start: d.clock.now() });
};
const start = async (d: Desk, id: string): Promise<void> => {
  await d.waits.resumeCut({ updated: [], leaders: new Set() });
  await d.s.conversations.open(id);
  await d.waits.resumeQueued(id);
  d.clock.tick(RESUME_WAIT);
  for (let n = 0; n < 4; n += 1) await settled();
};

test('a return behind a permission that closing left unanswered waits across restarts until the person sends it, and their own messages pass it', async () => {
  let d = await desk();
  const { id } = await d.working('project');
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'wait-1-2', text: 'Look.', choice: { vendor: 'claude' }, at: 1, wake: { why: 'wake.wait' } } as QueuedTurn]));
  await d.asks(id, 'q', 'Write', { file_path: 'notes.txt', content: 'x' });
  assert.deepEqual(d.waiting(id), ['q']);
  for (let run = 0; run < 2; run += 1) {
    d = await restart(d);
    await start(d, id);
    const c = d.s.conversations.get(id);
    assert.deepEqual([c?.messages.length, c?.queued?.map((q) => q.id), d.commands.length], [2, ['wait-1-2'], 0], `run ${run}`);
    assert.deepEqual(d.lastOf(id).permissions ?? [], []);
  }
  for (const text of ['My new request', 'Next step for my new request']) {
    await d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude' } } as never);
    await settled();
  }
  d.done(id);
  await settled();
  await settled();
  const c = d.s.conversations.get(id);
  assert.equal(c?.messages.length, 6, 'the unrelated message was held with the return');
  assert.equal(c?.messages[4]?.text, 'Next step for my new request');
  assert.deepEqual(c?.queued?.map((q) => q.id), ['wait-1-2'], 'other work still does not send the held return');
  await d.call('send_queued', { id, turnId: 'wait-1-2', cut: false });
  assert.equal(d.s.conversations.get(id)?.queued?.[0]?.wake?.waitRestart, undefined, "the person's Send now releases the old hold");
});
