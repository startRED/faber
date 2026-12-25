// A handed-out piece that keeps ending with nothing changed: the lead hears of the next stronger model, and what it costs.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from '../../../src/shared/model.ts';
import { routingDesk } from './support/routing_desk.ts';

const BLOCKED = { wrapUp: { recap: 'Stopped: risky.', outcome: 'blocked' } } as unknown as Partial<Message>;
const piece = async (strongerWhenStuck: boolean, model = 'claude-haiku-5-5') => {
  const d = await routingDesk({ settings: { strongerWhenStuck } });
  const start = (n: number, more: Partial<Message> = BLOCKED) => {
    const before = d.records.get('kid')?.emptyEnds;
    const choice = d.records.get('kid')?.choice ?? { vendor: 'claude' as const, model, effort: 'low' as const };
    d.sent('kid', `Go on ${n}`, { startedBy: 'lead', choice, ...(before && { emptyEnds: before }) });
    Object.assign(d.last('kid'), { status: 'done', vendor: 'claude', model, effort: 'low', ...more });
    return d.port;
  };
  return { ...d, end: (n: number) => start(n).emptyEnd('kid', 'waiting'), start, model: () => d.records.get('kid')?.choice?.model, ends: () => d.records.get('kid')?.emptyEnds?.length ?? 0 };
};

test('the second empty end names the stronger model and its cost, and the lead decides', async () => {
  const d = await piece(false);
  assert.equal(await d.end(0), null, 'one is not a pattern');
  const said = await d.end(1);
  assert.match(said ?? '', /ended 2 times in a row .*The next step up is claude-.* \(about \d+\.\dx the quota a turn costs now\)/);
  assert.equal(d.model(), 'claude-haiku-5-5', 'nothing moves by itself');
  assert.equal(await d.port.emptyEnd('kid', 'waiting') !== null, true);
  assert.equal(d.ends(), 2, 'the same reply never counts twice');
});

test('with the setting on it moves once, with one narrower step', async () => {
  const d = await piece(true);
  await d.end(0);
  assert.match((await d.end(1)) ?? '', /so Faber moved it to claude-/);
  assert.notEqual(d.model(), 'claude-haiku-5-5');
  assert.deepEqual(d.wakes.map((w) => [w.id, w.why]), [['kid', 'wake.stronger']]);
  assert.match(d.wakes[0]?.text ?? '', /only the first step/);
  await d.end(2);
  assert.equal(d.wakes.length, 1, 'a third empty end only reports');
});

test('a move that is refused leaves the piece on its own model', async () => {
  const d = await piece(true);
  d.moves.outOfMoney = true;
  await d.end(0);
  assert.match((await d.end(1)) ?? '', /The next step up is/);
  assert.equal(d.model(), 'claude-haiku-5-5');
});

test('the person\'s Stop neither counts nor clears, Faber\'s own cut counts, a changed file starts again', async () => {
  const d = await piece(false);
  await d.end(0);
  assert.equal(await d.start(1, {}).emptyEnd('kid', 'stopped'), null);
  assert.equal(d.ends(), 1);
  assert.match((await d.start(2, { error: 'reason.silent' }).emptyEnd('kid', 'stopped')) ?? '', /2 times/);
  const edit = { id: 'e', name: 'Edit', input: { file_path: 'a.rs' }, ok: true } as never;
  assert.equal(await d.start(3, { ...BLOCKED, tools: [edit] }).emptyEnd('kid', 'waiting'), null);
  assert.equal(d.ends(), 0);
});

test('a conversation the person started is not a piece', async () => {
  const d = await routingDesk();
  d.sent('mine', 'hello');
  Object.assign(d.last('mine'), { status: 'done', vendor: 'claude', effort: 'low' });
  assert.equal(await d.port.emptyEnd('mine', 'failed'), null);
  assert.equal(d.records.get('mine')?.emptyEnds, undefined);
});
