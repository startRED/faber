// What a command left running printed lives on the screen only: the conversation's file never holds it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type BackgroundUpdate, sessionFrom } from '../../../src/contract/driver.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

test('what a Codex background command printed is never saved, and a finished command cannot be stopped', async () => {
  const d = await openDesk({ folder: temporaryFolder('printed'), vendor: 'codex' });
  const { id, turn } = await d.working();
  const stops: string[] = [];
  const session = sessionFrom((command) => void (command.kind === 'stopBackground' && (stops.push(command.id), command.ack.send('delivered'))));
  const hear = (update: BackgroundUpdate): void => d.background.heard(id, turn.sid, 'codex', session, update);
  hear({ kind: 'start', id: 'pty-1', command: 'node long-task.js', stoppable: false, turnEnded: false });
  hear({ kind: 'output', id: 'pty-1', text: 'started\ntransient-only-tail\n', capture: 'snapshot', sourceTruncated: false });
  hear({ kind: 'end', id: 'pty-1', state: 'done' });
  const [row] = d.background.list().items;
  assert.deepEqual([row!.state, row!.output.includes('transient-only-tail'), row!.stoppable], ['done', true, false]);
  d.done(id);
  await settled();
  await d.s.conversations.saved(id);
  const saved = JSON.stringify(d.disk.get(id));
  assert.ok(!saved.includes('transient-only-tail') && !saved.includes(row!.id), saved);
  assert.equal(await keyOf(d.background.handlers.stop_background({ id: row!.id })), 'error.backgroundGone');
  assert.deepEqual(stops, []);
});
