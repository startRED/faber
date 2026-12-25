// How a compaction Faber asked Codex for is told apart from what Codex does by itself, and what counts as done.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, delta, flush, greet, openAs, turnEnded, turnStarted } from './codex-wire.ts';
import type { Heard, Message } from './codex-wire.ts';

const item = (turn: string, method = 'item/completed'): Message => ({ method, params: { threadId: 't', turnId: turn, item: { id: 'summary', type: 'contextCompaction' } } });
const outcomes = (heard: Heard): string[] => heard.of('compactFinished').map(({ outcome }) => outcome);
const asked = async () => {
  const b = bench({ area: 'project', permissions: 'dontAsk' });
  await greet(b.wire);
  const one = await conversation(b, 't', threadOf('dontAsk'));
  one.session.compact();
  b.wire.reply(await b.wire.expect('thread/compact/start'), {});
  b.wire.emit(turnStarted('t', 'compact'));
  return { ...b, ...one };
};
const end = async (w: Awaited<ReturnType<typeof asked>>, status = 'completed'): Promise<void> => {
  w.wire.emit(turnEnded('t', 'compact', status));
  await flush();
};

test('a compaction succeeds only when its item completes: one that started and then failed did not', async () => {
  for (const [completed, status, outcome] of [[true, 'completed', 'applied'], [false, 'failed', 'failed'], [false, 'completed', 'failed']] as const) {
    const w = await asked();
    w.wire.emit(item('compact', 'item/started'));
    if (completed) w.wire.emit(item('compact'));
    await end(w, status);
    assert.deepEqual(outcomes(w.heard), [outcome]);
  }
});

test('the older compacted notice of the same turn counts as applied', async () => {
  const w = await asked();
  w.wire.emit({ method: 'thread/compacted', params: { threadId: 't', turnId: 'compact' } });
  await end(w);
  assert.deepEqual(outcomes(w.heard), ['applied']);
});

test('a compaction turn that finishes without its item is told as unconfirmed, not as done', async () => {
  const w = await asked();
  await end(w);
  assert.deepEqual(outcomes(w.heard), []);
  await w.clock.advance(120_000);
  assert.deepEqual(outcomes(w.heard), ['unconfirmed']);
});

test("a goal turn's own compaction, before its words, does not settle the one Faber asked for", async () => {
  const b = bench({ area: 'project', permissions: 'dontAsk' });
  await greet(b.wire);
  const { session, heard } = await conversation(b, 't', threadOf('dontAsk'));
  session.compact();
  b.wire.reply(await b.wire.expect('thread/compact/start'), {});
  b.wire.emit(turnStarted('t', 'goal'));
  b.wire.emit(item('goal', 'item/started'));
  b.wire.emit(item('goal'));
  b.wire.emit(delta('t', 'goal', 'Going on'));
  b.wire.emit(turnEnded('t', 'goal'));
  await flush();
  assert.deepEqual(outcomes(heard), [], 'the asked one has not run yet');
  b.wire.emit(turnStarted('t', 'compact'));
  b.wire.emit(item('compact'));
  b.wire.emit(turnEnded('t', 'compact'));
  await flush();
  assert.deepEqual(outcomes(heard), ['applied']);
});

test('a compaction asked while the thread still opens is sent once it is open', async () => {
  const b = bench({ area: 'project', permissions: 'dontAsk' });
  await greet(b.wire);
  const session = b.open(threadOf('dontAsk')).session;
  session.compact();
  await flush();
  await openAs(b.wire, 't');
  const sent = await b.wire.expect('thread/compact/start');
  assert.equal(sent['params'].threadId, 't');
});
