import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as r from '../../../src/core/results.ts';
import type { Conversation, Message, ToolUse, WrapUp } from '../../../src/shared/model.ts';

const conv = (messages: Message[]): Conversation => ({
  id: 'c', title: 't', area: 'project', createdAt: 0, updatedAt: 0, sessions: {}, messages,
});
const person = (at: number): Message => ({ id: `u${at}`, role: 'user', text: 'Do it', at });
const faber = (at: number): Message => ({ ...person(at), wake: { why: 'wake.keepGoing' } });
const reply = (at: number, text: string, over: Partial<Message> = {}): Message => ({
  id: `r${at}`, role: 'assistant', text, at, status: 'done', vendor: 'claude', took: 1000, costUsd: 0.5, inputTokens: 100, outputTokens: 10, ...over,
});
const tool = (id: string, name: string, input: unknown, ok?: boolean, over: Partial<ToolUse> = {}): ToolUse => ({
  id, name, input, ...(ok === undefined ? {} : { ok }), ...over,
});
const edit = (id: string, path: string, ok?: boolean) => tool(id, 'Edit', { file_path: path }, ok);
const box = (done: boolean, over: Partial<WrapUp> = {}): WrapUp => ({ recap: 'ok', done, ...over });

test('edits count distinct files and only a confirmed edit changed something', () => {
  const tools = [edit('a', 'src/a.rs', true), edit('b', 'src/a.rs', true), tool('c', 'Write', { file_path: 'src/b.rs' }, true), edit('d', 'src/c.rs', false), edit('e', 'src/d.rs')];
  const d = r.tally(conv([person(1), reply(2, '', { tools })])).delivered;
  assert.deepEqual([d.files, d.edits], [2, 3]);
});

test('checks, commits and artifacts are counted once each', () => {
  const tools = [
    tool('t1', 'Bash', { command: 'cargo test' }, true, { check: true }),
    tool('t2', 'Bash', { command: 'npm run lint' }, false, { check: true }),
    tool('t3', 'Bash', { command: 'npm test' }, false, { check: true, declined: true }),
  ];
  const m = reply(2, '', { tools, commits: ['t1', 't9'], files: [{ path: 'out/report.pdf', size: 3 }] });
  const d = r.tally(conv([person(1), m])).delivered;
  assert.deepEqual([d.checksRun, d.checksPassed, d.checksFailed, d.commits, d.artifacts], [2, 1, 1, 2, 1]);
});

test('only a reply to the person is an answer and a done box concludes', () => {
  const found = r.tally(conv([person(1), reply(2, 'Here is why.'), faber(3), reply(4, 'Again.'), faber(5), reply(6, 'Done.', { wrapUp: box(true) })]));
  assert.equal(found.delivered.answers, 1);
  assert.ok(found.delivered.concluded);
  assert.equal(r.tally(conv([person(1), reply(2, 'Why.'), faber(3), reply(4, 'Again.')])).delivered.concluded, false);
});

test('cost adds up per vendor and the span is first to last', () => {
  const c = r.tally(conv([person(1000), reply(2000, 'a'), person(5000), reply(9000, 'x', { vendor: 'codex', costUsd: 1.5 })])).cost;
  assert.deepEqual([c.turns, c.workMs, c.spanMs, c.usd, c.inputTokens, c.outputTokens], [2, 2000, 8000, 2, 200, 20]);
  assert.equal(c.byVendor.codex?.usd, 1.5);
  assert.equal(c.byVendor.claude?.turns, 1);
});

test('the dry end counts turns since the last delivery', () => {
  const found = r.tally(conv([
    person(1), reply(2, 'done a', { tools: [edit('a', 'a.rs', true)] }), faber(3), reply(4, 'waiting'), faber(5), reply(6, 'still'), faber(7),
    reply(9, '', { status: 'streaming' }),
  ]));
  assert.deepEqual(found.dry, { turns: 2, byItself: 2, since: 4, workMs: 2000, usd: 1 });
  assert.equal(found.lastDelivery, 2);
  assert.equal(r.tally(conv([person(1), reply(2, 'answer'), faber(3), reply(4, 'waiting')])).dry.turns, 1);
  const open = r.tally(conv([faber(3), reply(4, '', { wrapUp: box(false) })]));
  assert.equal(open.dry.turns, 1);
  assert.equal(open.delivered.concluded, false);
});

test('a reply still streaming counts its spend and work, never a turn', () => {
  const running = reply(2, 'so far', { status: 'streaming', tools: [edit('a', 'a.rs', true)], wrapUp: box(true) });
  const found = r.tally(conv([person(1), running]));
  assert.deepEqual([found.cost.turns, found.delivered.files, found.delivered.answers, found.cost.usd], [0, 1, 0, 0.5]);
  assert.equal(found.delivered.concluded, false);
  assert.equal(found.dry.turns, 0);
});

test('pull requests count once, a silent turn is unpriced and times out of order hold', () => {
  const follow = { repo: 'a/b', number: 7, url: 'https://github.com/a/b/pull/7', state: 'pending', since: 1 } as const;
  const pushed = reply(4, 'Pushed.', { follow });
  const found = r.tally(conv([person(1), reply(2, ''), pushed, { ...pushed, id: 'r5' }]));
  assert.deepEqual([found.delivered.answers, found.delivered.prs], [2, 1]);
  const { costUsd: _, inputTokens: __, outputTokens: ___, ...silent } = reply(2, 'x');
  assert.equal(r.tally(conv([person(1), silent, reply(4, 'y')])).cost.unpriced, 1);
  assert.equal(r.tally(conv([person(1), reply(10_000, 'a'), person(2), reply(1000, 'b')])).cost.spanMs, 10_000);
  assert.deepEqual(r.tally(conv([])), r.newResults());
});

test('a project adds its conversations and lists the most spent first', () => {
  const small = r.tally(conv([person(1), reply(2, '', { tools: [edit('a', 'a.rs', true)] })]));
  const big = r.tally(conv([faber(3), reply(4, 'waiting', { costUsd: 3 })]));
  const p = r.project([['s', 'Small', small], ['b', 'Big', big], ['n', 'Empty', r.newResults()]]);
  assert.deepEqual(p.conversations.map((c) => c.id), ['b', 's']);
  assert.deepEqual([p.total.delivered.files, p.total.cost.turns, p.total.cost.usd, p.total.delivered.concluded], [1, 2, 3.5, false]);
  assert.deepEqual(p.total.dry, big.dry);
});

test('the record line says whether a check ran after the last edit', () => {
  const check = (id: string, ok: boolean, command = 'cargo test') => tool(id, 'Bash', { command }, ok, { check: true });
  const line = (tools: ToolUse[], over: Partial<Message> = {}) => r.recordLine(conv([person(1), reply(2, 'Done.', { tools, ...over })]));
  assert.equal(
    line([edit('a', 'src/a.rs', true), check('b', true), edit('c', 'src/b.rs', true)]),
    "Faber's own record of it: changed 2 files, ran 1 check (1 passed, 0 failed); no check ran after the last edit.",
  );
  assert.equal(
    line([edit('a', 'src/a.rs', true), check('b', false), check('c', true)]),
    "Faber's own record of it: changed 1 file, ran 2 checks (1 passed, 1 failed); the last check passed after the last edit.",
  );
  assert.ok(line([edit('a', 'src/a.rs', true), check('b', false)])?.endsWith('the last check after the last edit FAILED.'));
  assert.equal(line([]), null);
  assert.ok(line([edit('a', 'src/a.rs', true), check('p', true, 'cargo test 2>&1 | tail -20')])?.endsWith('(0 passed, 0 failed); the last check after the last edit has no result.'));
  const labelled = box(false, { proof: { confirmed: 1, total: 3, labelled: true } });
  assert.ok(line([edit('a', 'src/a.rs', true), check('b', true)], { wrapUp: labelled })?.endsWith('after the last edit. Its conclusion is not confirmed: 1 of 3 requirements had a proof.'));
  assert.equal(line([check('a', true)]), "Faber's own record of it: changed no file, ran 1 check (1 passed, 0 failed).");
});

test('local output links are the file targets of links and images', () => {
  const text = '[a](<my f.png>) ![b](sandbox:/mnt/data/x.png) [c](a&amp;b.txt) <http://x.com> [w](https://x) [f](file://y) [h](#top) `[no](no.txt)` [r][k]\n\n[k]: out/r.pdf\n\n<a@b.com>';
  assert.deepEqual(r.localOutputLinks(text), ['my f.png', 'x.png', 'a&b.txt', 'file://y', 'out/r.pdf', 'a@b.com']);
});
