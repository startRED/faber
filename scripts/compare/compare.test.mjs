// The comparator must not hide a difference: each rule forgives its own case and nothing beside it.
import assert from 'node:assert/strict';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { alike } from './alike.mjs';
import { differences, judge, unexplained } from './differ.mjs';
import { ROOT } from './engine.mjs';
import { eachLine } from './lines.mjs';
import { folded, Normal } from './normal.mjs';
import { table } from './table.mjs';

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

test('line ends are forgiven in guides and seeded conversations, never in a project', () => {
  const at = (name, text) => ({ files: { [name]: text } });
  const parted = (name, b = 'a\nb') => differences(at(name, 'a\r\nb'), at(name, b)).length;
  assert.equal(parted('data/guide-plugin/skills/guide/SKILL.md'), 0);
  assert.equal(parted('data/conversations/work.json'), 0);
  assert.equal(parted('data/conversations/work.json', 'a\nc'), 1);
  assert.equal(parted('repo/index.html'), 1);
});

test('what each engine writes in its own way is one form, and any other difference stays', () => {
  const same = (name, a, b) => differences(...[a, b].map((text) => alike({ files: text === undefined ? {} : { [name]: typeof text === 'string' ? text : JSON.stringify(text) } }))).length === 0;
  const record = { id: 'c', title: 'Bread', messages: [{ id: 'm', text: 'Hi', took: 5 }] };
  const file = 'data/conversations/c.json';
  assert.ok(same(file, '{"id":"c","title":"Bread","sessions":{},"messages":[{"id":"m","text":"Hi","took":<took>}]}', JSON.stringify({ ...record, fromTheFuture: [1] }, null, 2)));
  assert.ok(!same(file, record, { ...record, sessions: { claude: 's' } }));
  assert.ok(!same(file, record, { ...record, messages: [] }));
  assert.ok(!same(file, record, undefined), 'a conversation with words has to be on the disk');
  assert.ok(same(file, { id: 'c', title: '', messages: [] }, undefined));
  assert.ok(same('data/budget.json', { claude: { spans: [], since: 0, plan: null } }, undefined));
  assert.ok(!same('data/budget.json', { claude: { spans: [{ usd: 1 }], since: 0 } }, undefined));
  assert.ok(!same('data/budget.json', '{"claude":', undefined), 'a damaged ledger is no empty one');
  const row = (title, count) => ({ file: 'c.json', index: { message_count: count, row: { title } } });
  assert.ok(same('data/conversation-list.json', { build: 'a', rows: [row('Bread', 1), row('', 0)] }, { build: 'b', rows: [row('Bread', 1)] }));
  assert.ok(!same('data/conversation-list.json', { build: 'a', rows: [row('Bread', 1)] }, { build: 'a', rows: [] }));
  assert.ok(same('data/budget.json', { claude: { spent: 0.0011172999999999999 } }, { claude: { spent: 0.0011173 } }));
  assert.ok(!same('data/budget.json', { claude: { spent: 0.0011173 } }, { claude: { spent: 0.0011174 } }));
  assert.ok(!same('data/settings.json', { userName: 'Ana' }, { userName: 'Bia' }));
});

test('the settings are what the last event says, and only sizes that depend on the moment are forgiven', () => {
  const settings = (...names) => alike({ says: { everywhere: names.map((userName) => ({ kind: 'settings', settings: { userName } })) } });
  assert.equal(differences(settings('Ana', 'Bia'), settings('Bia')).length, 0);
  assert.equal(differences(settings('Ana', 'Bia'), settings('Bia', 'Ana')).length, 1);
  const usage = (conversations, copies = 0) => alike({ steps: [{ command: 'storage_usage', ok: { byKind: { conversations, copies } } }] });
  assert.equal(differences(usage(3395), usage(3677)).length, 0);
  assert.equal(differences(usage(3395), usage(0)).length, 1);
  assert.equal(differences(usage(3395, 1), usage(3395)).length, 1);
  const typed = (...ok) => alike({ steps: [{ command: 'prompt_history', ok }] });
  assert.equal(differences(typed('Hi', 'Go'), typed('Go', 'Hi')).length, 0);
  assert.equal(differences(typed('Hi', 'Go'), typed('Go')).length, 1);
  const report = (system, shell) => alike({ steps: [{ command: 'problem_report', ok: { environment: `Operating system: windows ${system}\nShell: ${shell}`, url: `Operating+system%3A+windows+${system}%0AShell` } }] });
  assert.equal(differences(report(1126200, 'a'), report(1126100, 'a')).length, 0);
  assert.equal(differences(report(1126200, 'a'), report(1126200, 'b')).length, 1);
});

test('each command is told by the worst that became of it', () => {
  const tally = new Map();
  const a = { steps: [{ command: 'open', ok: 1 }, { command: 'state', ok: 1 }, { command: 'quota', ok: 1 }, { command: 'open', ok: 1 }, { command: 'asks', ok: 1 }] };
  const b = { steps: [{ command: 'open', ok: 1 }, { command: 'state', ok: 2 }, { command: 'quota', error: 'error.host.unknownCommand' }, { command: 'open', ok: 2 }] };
  judge(tally, a, b, differences(a, b));
  assert.deepEqual(Object.fromEntries([...tally].map(([name, { state }]) => [name, state])), { open: 'different', state: 'different', quota: 'missing', asks: 'unreached' });
  assert.deepEqual(tally.get('open'), { state: 'different', answered: true, why: { case: '', where: '/ok', a: '1', b: '2', after: 'quota' } });
  const page = table({ commands: ['open', 'state', 'quota', 'asks', 'commit', 'none'].map((name) => ({ name })), uncovered: { commit: 'why not' }, testOnly: ['probe'] }, tally.set('commit', { state: 'equal', answered: false }), { cases: 1, equal: 0, host: 'main.ts' });
  for (const line of ['| Different | 2 |', '| Not written yet | 1 |', '| Not reached | 1 |', '| Equal, refusals only | 1 |', '| No case yet | 2 |', '| All | 7 |']) assert.ok(page.includes(line), `${line}\n${page}`);
});

test('a number that moved is forgiven only after a command not written yet', () => {
  const steps = (first, name) => ({ steps: [first, { command: 'open', error: name }] });
  const state = (a, b) => { const tally = new Map(); judge(tally, a, b, differences(a, b)); return tally.get('open').state; };
  const [there, gone] = [{ command: 'quota', ok: 1 }, { command: 'quota', error: { key: 'error.host.notPorted' } }];
  assert.equal(state(steps(there, '<request 9>'), steps(gone, '<request 8>')), 'equal');
  assert.equal(state(steps(there, '<request 9>'), steps(there, '<request 8>')), 'different');
  assert.equal(state(steps(there, '<request 9>'), steps(gone, '<turn 8>')), 'different');
});

test('an accepted difference covers its place alone', () => {
  const accepted = [{ name: /^chats/, place: /^\/steps\/1\//, used: 0 }];
  assert.deepEqual(unexplained('chats/a', [{ where: '/steps/1/ok' }, { where: '/steps/2/ok' }], accepted), [{ where: '/steps/2/ok' }]);
  assert.equal(unexplained('turns/a', [{ where: '/steps/1/ok' }], accepted).length, 1);
});
