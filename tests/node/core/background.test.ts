import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as b from '../../../src/core/background.ts';
import type { BackgroundState } from '../../../src/shared/model.ts';

const commands = () => {
  let next = 0;
  return new b.Commands<string>(() => `id${++next}`);
};
type C = ReturnType<typeof commands>;
const start = (c: C, conv: string, sid: number, id: string, turnEnded = false) =>
  c.update(conv, sid, 'codex', 's', { kind: 'start', id, command: `run ${id}`, stoppable: true, turnEnded }, 123);
const output = (c: C, id: string, text: string, replace: boolean) =>
  c.update('one', 1, 'codex', 's', { kind: 'output', id, text, capture: replace ? 'snapshot' : 'delta', sourceTruncated: false }, 124);
const end = (c: C, conv: string, sid: number, id: string, state: BackgroundState, now: number) =>
  c.update(conv, sid, 'codex', 's', { kind: 'end', id, state }, now);
const log = (text: string, capture: b.Capture, sourceTruncated = false): b.Update => ({ kind: 'output', id: 'build', text, capture, sourceTruncated });

test('a running page is scoped, limited and skips forgotten commands', () => {
  const c = commands();
  start(c, 'one', 1, 'first');
  start(c, 'two', 2, 'unrelated');
  start(c, 'one', 1, 'second');
  const page = c.running('one', null, 1);
  assert.equal(page.length, 1);
  assert.equal(page[0]?.command, 'run second');
  assert.deepEqual(c.running('two', page[0]?.id ?? '', 1), []);
  c.forgetFinished('one');
  assert.deepEqual(c.running('one', null, 2), []);
  assert.ok(c.runningIn('one'));
});

test('a command that finishes after its reply stays readable by its public id', () => {
  const c = commands();
  start(c, 'one', 1, 'build');
  const id = c.list().items[0]?.id ?? '';
  const found = () => c.recent('one', id, 1)[0] as b.CommandRecord;
  output(c, 'build', 'intermediate log\n', false);
  c.endTurn('one', 1);
  end(c, 'one', 1, 'build', 'failed', 125);
  assert.deepEqual(c.list().items, []);
  assert.deepEqual([found().state, found().ended, found().output, found().terminalOutput], ['failed', 125, 'intermediate log\n', false]);
  c.lateUpdate('two', 1, log('final log\n', 'terminal'));
  c.lateUpdate('one', 2, log('final log\n', 'terminal'));
  assert.equal(found().output, 'intermediate log\n');
  c.lateUpdate('one', 1, log('final log\n', 'snapshot', true));
  assert.ok(found().outputTruncated);
  c.lateUpdate('one', 1, log('final log\n', 'terminal'));
  assert.deepEqual([found().output, found().terminalOutput, found().outputTruncated, found().ended], ['final log\n', true, false, 125]);
  assert.deepEqual(c.recent('two', id, 1), []);
  output(c, 'build', '', false);
  assert.ok(found().terminalOutput);
  output(c, 'build', 'late progress\n', false);
  assert.deepEqual([found().output, found().terminalOutput], ['final log\nlate progress\n', false]);
  c.lateUpdate('one', 1, log('final log\n', 'terminal'));
  output(c, 'build', 'final log\n', true);
  assert.equal(found().terminalOutput, false);
});

test('a process exit leaves an unknown state and marks a clipped capture', () => {
  const c = commands();
  c.update('one', 1, 'claude', 's', { kind: 'start', id: 'build', command: 'x'.repeat(513), stoppable: true, turnEnded: false }, 123);
  output(c, 'build', 'line\n'.repeat(b.MAX_LINES + 1), true);
  output(c, 'build', 'last\n', false);
  assert.ok(c.exited('one', 1, 126));
  assert.deepEqual(c.list().items, []);
  const done = c.recent('one', null, 1)[0] as b.CommandRecord;
  assert.deepEqual([done.state, done.ended, done.command, done.outputTruncated, done.terminalOutput], [null, 126, null, true, false]);
  assert.ok(Buffer.byteLength(done.output) <= b.MAX_BYTES && done.output.trimEnd().split('\n').length <= b.MAX_LINES);
  c.lateUpdate(null, 1, { kind: 'end', id: 'build', state: 'done' });
  assert.equal(c.recent('one', null, 1)[0]?.state, 'done');
});

test('forgetting results keeps an old command from coming back', () => {
  const c = commands();
  start(c, 'one', 1, 'prior');
  end(c, 'one', 1, 'prior', 'done', 124);
  start(c, 'one', 1, 'current');
  c.forgetFinished('one');
  assert.equal(c.finishedVersion(), 1);
  assert.deepEqual(c.recent('one', null, 1), []);
  assert.ok(c.runningIn('one'));
  c.exited('one', 1, 125);
  assert.deepEqual(c.recent('one', null, 1), []);
});

test('finished commands are kept across conversations in the order they ended', () => {
  const c = commands();
  for (let i = 0; i <= 32; i++) {
    const conv = i === 0 ? 'two' : 'one';
    start(c, conv, 1, `${i}`);
    c.endTurn(conv, 1);
    end(c, conv, 1, `${i}`, 'done', 200 + i);
  }
  assert.deepEqual(c.recent('two', null, 1), []);
  const recent = c.recent('one', null, 33);
  assert.deepEqual([recent.length, recent[0]?.ended, recent.at(-1)?.ended], [32, 232, 201]);
});

test('the tail keeps twenty lines, eight KiB of UTF-8 and whole characters', () => {
  const all = Array.from({ length: 30 }, (_, i) => `line ${i}\n`);
  assert.equal(b.tail(all.join('')), all.slice(10).join(''));
  assert.equal(b.tail(all.join('').trimEnd()), all.slice(10).join('').trimEnd());
  const wide = b.tail('界'.repeat(b.MAX_BYTES));
  assert.equal(Buffer.byteLength(wide), 8190);
  const astral = b.tail(`a${'🦀'.repeat(b.MAX_BYTES)}`);
  assert.equal(Buffer.byteLength(astral), b.MAX_BYTES);
  assert.ok(astral.isWellFormed());
  assert.equal(b.tail(`${'é'.repeat(5000)}x`).length, 4096);
  assert.equal(b.tail(''), '');
  assert.equal(b.tail('\n'), '\n');
});

test('output handles chunked newlines, replacement and huge deltas', () => {
  const c = commands();
  start(c, 'one', 1, 'a');
  const now = () => c.list().items[0]?.output ?? '';
  output(c, 'a', 'first', false);
  output(c, 'a', ' line\nsec', false);
  output(c, 'a', 'ond\n', false);
  assert.equal(now(), 'first line\nsecond\n');
  output(c, 'a', 'replacement\n', true);
  assert.equal(now(), 'replacement\n');
  output(c, 'a', '🦀'.repeat(b.MAX_BYTES), false);
  assert.equal(Buffer.byteLength(now()), b.MAX_BYTES);
  output(c, 'a', '\nlast', false);
  assert.ok(Buffer.byteLength(now()) <= b.MAX_BYTES && now().endsWith('\nlast'));
  output(c, 'a', Array.from({ length: 40 }, (_, i) => `${i}\n`).join(''), false);
  assert.equal(now(), Array.from({ length: 20 }, (_, i) => `${i + 20}\n`).join(''));
});

test('the limit is per conversation and drops the oldest finished first', () => {
  const c = commands();
  for (let i = 0; i < b.MAX_COMMANDS; i++) assert.ok(start(c, 'one', 1, `${i}`));
  assert.equal(start(c, 'one', 1, 'overflow'), false);
  assert.ok(start(c, 'two', 1, 'other'));
  for (const id of ['7', '3']) assert.ok(end(c, 'one', 1, id, 'done', 125));
  assert.ok(start(c, 'one', 1, 'replacement'));
  const items = c.list().items;
  assert.equal(items.filter((r) => r.conversationId === 'one').length, b.MAX_COMMANDS);
  assert.ok(!items.some((r) => r.command === 'run 3'));
  assert.ok(items.some((r) => r.command === 'run 7') && items.some((r) => r.command === 'run 0'));
  assert.equal(items.at(-1)?.command, 'run replacement');
});

test('session ids are isolated and finished rows leave at turn end', () => {
  const c = commands();
  for (const [conv, sid] of [['one', 1], ['one', 2], ['two', 1]] as const) start(c, conv, sid, 'same');
  output(c, 'same', 'only first', false);
  const items = c.list().items;
  assert.equal(items.filter((r) => r.output === 'only first').length, 1);
  const id = items[0]?.id ?? '';
  assert.deepEqual(c.stop(id), ['s', 'same']);
  assert.ok(end(c, 'one', 1, 'same', 'stopped', 125));
  assert.equal(c.stop(id), null);
  assert.ok(c.endTurn('one', 1));
  assert.equal(c.list().items.length, 2);
  assert.equal(c.endTurn('one', 2), false);
  assert.ok(end(c, 'one', 2, 'same', 'done', 126));
  assert.equal(c.list().items.length, 1);
  assert.equal(c.exited('one', 1, 124), false);
  assert.ok(c.exited('two', 1, 124));
  assert.deepEqual(c.list().items, []);
});

test('a late start keeps its original turn end while another turn runs', () => {
  const c = commands();
  assert.ok(start(c, 'one', 1, 'late', true));
  assert.equal(c.list().items[0]?.state, 'running');
  assert.equal(start(c, 'one', 1, 'late'), false);
  assert.ok(start(c, 'one', 1, 'next'));
  assert.ok(end(c, 'one', 1, 'late', 'done', 124));
  assert.deepEqual(c.list().items.map((r) => r.command), ['run next']);
  assert.ok(end(c, 'one', 1, 'next', 'done', 125));
  assert.equal(c.list().items.length, 1);
  assert.ok(c.endTurn('one', 1));
  assert.deepEqual(c.list().items, []);
});
