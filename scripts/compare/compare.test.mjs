// The comparator must not hide a difference: each rule forgives its own case and nothing beside it.
import assert from 'node:assert/strict';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { differences, judge, unexplained } from './differ.mjs';
import { ROOT } from './engine.mjs';
import { eachLine } from './lines.mjs';
import { folded, Normal } from './normal.mjs';

const world = (run) => path.join(ROOT, `../compare/00000${run}/chats`);
const ID = ['0b9c1d2e-0000-4000-8000-000000000001', '0b9c1d2e-0000-4000-8000-000000000002', '0b9c1d2e-0000-4000-8000-000000000003'];
const seen = (run, value) => new Normal(world(run), Date.now()).value(value);
const same = (a, b) => differences(seen(1, a), seen(2, b)).length === 0;

test('ids and times of a run are forgiven, which id is which is not', () => {
  const now = Date.now();
  assert.ok(same({ id: ID[0], replyTo: ID[1], at: now }, { id: ID[2], replyTo: ID[0], at: now + 40 }));
  assert.ok(!same({ id: ID[0], replyTo: ID[0] }, { id: ID[0], replyTo: ID[1] }));
  assert.ok(!same({ at: 1700000000000 }, { at: 1700000000001 }), 'a time the case wrote has to stay');
  assert.ok(!same({ at: now }, { at: null }));
});

test('the folder of a run is forgiven however it is written, another folder is not', () => {
  const inside = (run, more) => `${world(run)}${more}`;
  assert.ok(same({ path: inside(1, '\\site') }, { path: inside(2, '\\site') }));
  assert.ok(!same({ path: inside(1, '\\site') }, { path: inside(2, '\\shop') }));
});

test('plain values, missing keys and order all count', () => {
  for (const [a, b] of [[{ a: 1 }, { a: 2 }], [{ a: null }, {}], [{ a: [1, 2] }, { a: [2, 1] }], [{ a: '1' }, { a: 1 }], [{ a: 'x' }, { a: 'x ' }], [[], {}]]) assert.ok(!same(a, b), JSON.stringify([a, b]));
});

test('a line ends at a line feed and nowhere else, whatever the pieces it comes in', async () => {
  const sent = ['{"ok":"one\u2028two\u2029three\u0085four"}', '{"ok":"pão"}', '{"ok":"last"}'];
  for (const size of [1, 7, 4096]) {
    const [stream, heard] = [new PassThrough(), []];
    const over = new Promise((done) => eachLine(stream, (line) => heard.push(line), done));
    const bytes = Buffer.from(sent.join('\n'));
    for (let at = 0; at < bytes.length; at += size) stream.write(bytes.subarray(at, at + size));
    stream.end();
    await over;
    assert.deepEqual(heard, sent);
  }
});

const say = (...events) => folded(events.map((event) => ({ event })));
const words = (text, status = 'streaming', from) => ({ type: 'message', conversationId: 'c', message: { id: 'm', status, text, ...(from === undefined ? {} : { textFrom: from }) } });

test('a reply sent in other pieces is the same reply, and other words are not', () => {
  const once = say(words('One two'), words('One two', 'done'));
  assert.deepEqual(say(words('One'), words(' two', 'streaming', 3), words('One two', 'done')), once);
  assert.notDeepEqual(say(words('One'), words(' three', 'streaming', 3), words('One three', 'done')), once);
  assert.notDeepEqual(say(words('One two')), once, 'a reply that never ends');
  assert.throws(() => say(words('One'), words(' two', 'streaming', 9)), /after the 3 characters/);
});

test('each command is told by the worst that became of it', () => {
  const tally = new Map();
  const a = { steps: [{ command: 'open', ok: 1 }, { command: 'state', ok: 1 }, { command: 'quota', ok: 1 }, { command: 'open', ok: 1 }, { command: 'asks', ok: 1 }] };
  const b = { steps: [{ command: 'open', ok: 1 }, { command: 'state', ok: 2 }, { command: 'quota', error: 'error.host.unknownCommand' }, { command: 'open', ok: 2 }] };
  judge(tally, a, b, differences(a, b));
  assert.deepEqual(Object.fromEntries(tally), { open: 'different', state: 'different', quota: 'missing', asks: 'unreached' });
});

test('an accepted difference covers its place alone', () => {
  const accepted = [{ name: /^chats/, place: /^\/steps\/1\//, used: 0 }];
  assert.deepEqual(unexplained('chats/a', [{ where: '/steps/1/ok' }, { where: '/steps/2/ok' }], accepted), [{ where: '/steps/2/ok' }]);
  assert.equal(unexplained('turns/a', [{ where: '/steps/1/ok' }], accepted).length, 1);
});
