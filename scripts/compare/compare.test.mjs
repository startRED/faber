// The comparator must not hide a difference: each rule forgives its own case and nothing beside it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { alike } from './alike.mjs';
import { differences, judge, openAlike, openAsRust, unexplained } from './differ.mjs';
import { ROOT } from './engine.mjs';
import { load, Replay, Threads, TITLE } from './fake-cli.mjs';
import { eachLine } from './lines.mjs';
import { folded, Normal } from './normal.mjs';
import { cases } from './run.mjs';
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

test("Faber's own program is one, whether it is Rust's file or Node on its script, and another script is another", () => {
  const server = (command, ...args) => ({ name: 'faber', command, args });
  const flag = '--faber-conversation-mcp';
  const script = path.join(ROOT, 'src/cli/main.ts');
  const rust = seen(1, { ...server('x', flag, '5000'), command: '<engine>' });
  assert.deepEqual(seen(2, server(process.execPath, script, flag, '6000')), rust);
  assert.notDeepEqual(seen(2, server(process.execPath, path.join(ROOT, 'other.ts'), flag, '6000')), rust);
  assert.notDeepEqual(seen(2, server(process.execPath, script, 'status')), rust);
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

test('the last bits of a long number are forgiven, on their own and inside a file, and nothing before them', () => {
  assert.ok(same({ costUsd: 0.0011591900000000005 }, { costUsd: 0.0011591900000000003 }));
  assert.ok(same({ file: '{"total":0.0011591900000000005,"n":2}' }, { file: '{"total":0.0011591900000000003,"n":2}' }));
  assert.ok(!same({ costUsd: 0.0011591905 }, { costUsd: 0.0011591903 }));
  assert.ok(!same({ file: '{"total":0.0011591900000000005,"n":2}' }, { file: '{"total":0.0011591900000000003,"n":3}' }));
  assert.ok(!same({ n: 1 }, { n: 2 }));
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

test('every settings event counts but for the switch the reference turns late, and only sizes that depend on the moment are forgiven', () => {
  const settings = (...all) => alike({ says: { everywhere: all.map((one) => ({ kind: 'settings', settings: one })) } });
  const [off, on, next] = [{ previews: false, autostart: false }, { autostart: true, previews: false }, { previews: true, autostart: false }];
  assert.equal(differences(settings(off, on, next), settings(off, on, off, next)).length, 0);
  assert.notEqual(differences(settings(off, next), settings(next)).length, 0);
  assert.notEqual(differences(settings(off, next), settings(next, off)).length, 0);
  const ran = (vendor, state) => alike({ says: { chat: [{ kind: 'background <id 9>', item: { vendor, state } }, { kind: 'running', item: null }] } });
  assert.deepEqual(ran('codex', 'done'), alike({ says: { chat: [{ kind: 'running', item: null }] } }), 'whether the list was drawn in time is chance');
  assert.notDeepEqual(ran('claude', 'done'), ran('claude', 'running'));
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

test('a saved point that Rust alone left open is accepted, and nothing else about it', () => {
  const point = (sealed, entry, saved = 6) => ({ id: '<id 4>', messageId: '<id 3>', turnId: '<id 5>', coverage: { saved }, sealed, cursor: { entry, turn: null } });
  const [open, closed] = [point(false, null), point(true, '<cursor 1>')];
  const found = (a, b) => differences(a, openAsRust(a, b)).map(({ where }) => where);
  assert.deepEqual(found({ steps: [{ ok: [open] }] }, { steps: [{ ok: [closed] }] }), []);
  assert.deepEqual(found({ rewind: closed }, { rewind: open }), ['/rewind/sealed', '/rewind/cursor/entry'], 'never one that is open here alone');
  assert.deepEqual(found({ rewind: open }, { rewind: point(true, '<cursor 1>', 5) }), ['/rewind/coverage/saved']);
  const record = (info, after, more = '') => `${JSON.stringify({ info, conversation: '<id 1>', before: { files: {} }, after }).slice(0, -1)},"at":<time>,"writers":["turn:<id 5>"${more ? ',"session:<pid>"],"review_shared":false' : ']'},"unknown_author":false}`;
  const [a, b] = [record(open, null), record(closed, { files: { 'a "}': { bytes: 1 } } }, 'more')];
  assert.equal(openAsRust(a, b), a);
  assert.deepEqual(found({ file: a }, { file: b.replace('"conversation":"<id 1>"', '"conversation":"<id 2>"') }), ['/file']);
  assert.deepEqual(found({ file: b }, { file: a }), ['/file']);
  const page = (info) => JSON.stringify({ messages: [{ id: 'q', rewind: info }, { id: 'a', rewind: { ...info, id: '<id 9>' } }] }, null, 2);
  assert.equal(openAsRust(page(open), page(closed)), page(open));
});

test('a recording that opens by taking a thread up again answers any conversation that takes up its own', () => {
  const entries = load('codex/resume.jsonl');
  const threads = new Threads(entries, new Replay(entries, true));
  const say = (msg) => {
    const its = threads.of(msg);
    const out = its.feed(msg);
    assert.deepEqual(its.mismatches, []);
    return out;
  };
  say({ id: 1, method: 'initialize', params: {} });
  say({ method: 'initialized' });
  // Two conversations of one engine, whose requests have numbers of their own.
  for (const [id, threadId] of [[7, 'mine'], [9, 'another']]) {
    say({ id: `u${id}`, method: 'thread/unsubscribe', params: { threadId } });
    const opened = say({ id, method: 'thread/resume', params: { threadId } });
    assert.equal(opened.find((out) => out.id === id)?.result.thread.id, threadId);
    const told = say({ id: id + 1, method: 'turn/start', params: { threadId, input: [{ type: 'text', text: 'Go on.' }] } });
    assert.ok(told.some((out) => out.method === 'turn/completed' && out.params.threadId === threadId));
  }
});

test('what a helper was told may come before or after its first page, and only there', () => {
  const play = (name, told, title = 'One') => alike({ steps: [], says: {}, calls: [], files: { [name]: JSON.stringify({ message: '<id 5>', tool: { id: 'call', input: { title }, ...(told && { told: [{ id: '<id 7>', text: told }] }) } }) } });
  const [page, chat] = ['data/child-transcripts/<id 1>/0123abcd/call.json', 'data/results/one.json'];
  assert.equal(differences(play(page, 'Look again'), play(page)).length, 0);
  assert.notEqual(differences(play(page, 'Look again', 'Two'), play(page)).length, 0);
  assert.notEqual(differences(play(chat, 'Look again'), play(chat)).length, 0);
});

test('where the other engine goes on, the point that Rust left open may be on either side, and nowhere else', () => {
  const point = (sealed, entry, saved = 6) => ({ rewind: { id: '<id 4>', coverage: { saved }, sealed, cursor: { entry, turn: null } } });
  const [open, closed] = [point(false, null), point(true, '<cursor 1>')];
  const found = (a, b, changes) => differences(...openAlike(a, b, changes)).map(({ where }) => where);
  assert.deepEqual(found([open, closed], [closed, open], true), []);
  assert.deepEqual(found([open, closed], [closed, open], false), ['/1/rewind/sealed', '/1/rewind/cursor/entry']);
  assert.deepEqual(found([open, closed], [closed, point(false, null, 5)], true), ['/1/rewind/coverage/saved']);
  assert.deepEqual(found([closed], [point(true, '<cursor 2>')], true), ['/0/rewind/cursor/entry']);
});

test('a point that Rust alone left open is accepted in the record of its chat too, once both records have one form', () => {
  const point = (sealed, entry, saved = 6) => ({ id: '<id 4>', coverage: { saved }, sealed, cursor: { entry, turn: null } });
  const chat = (info, space) => ({ steps: [], says: {}, calls: [], files: { 'data/conversations/<id 1>.json': JSON.stringify({ id: '<id 1>', title: 'One', messages: [{ id: '<id 3>', role: 'user', rewind: info }] }, null, space) } });
  const found = (rust, ts) => {
    const [a, own] = [rust, ts].map(alike);
    return differences(a, openAsRust(a, own)).map(({ where }) => where.replace(/^.*\.json/, ''));
  };
  assert.deepEqual(found(chat(point(false, null)), chat(point(true, '<cursor 1>'), 2)), []);
  assert.deepEqual(found(chat(point(false, null)), chat(point(true, '<cursor 1>', 5), 2)), ['/messages/0/rewind/coverage/saved']);
  assert.deepEqual(found(chat(point(true, '<cursor 1>')), chat(point(false, null), 2)), ['/messages/0/rewind/sealed', '/messages/0/rewind/cursor/entry']);
});

test('a preview that Rust alone fills because the AI waits is accepted, and any other is not', () => {
  const file = (path, action, conflict = false) => ({ path, action, conflict, unavailable: false });
  const preview = (files, running = []) => ({
    files, running, coverage: { saved: 2 }, conflicts: files.filter((one) => one.conflict).length,
    ...Object.fromEntries([['replace', 'replacements'], ['recreate', 'recreations'], ['remove', 'removals']].map(([action, count]) => [count, files.filter((one) => one.action === action).length])),
  });
  const waits = [{ conversationId: '<id 1>', unknown: true, writers: ['process-tree:<pid>'] }];
  const [rust, ts] = [preview([file('a', 'replace', true), file('b', 'replace', true)], waits), preview([file('a', 'replace'), file('made', 'remove')])];
  const found = (a, b) => differences(a, openAsRust(a, b)).length;
  assert.equal(found(rust, ts), 0);
  assert.equal(found(preview([], waits), preview([])), 0);
  assert.notEqual(found(ts, rust), 0, 'never the other way round');
  assert.notEqual(found({ ...rust, running: [{ ...waits[0], writers: ['turn', 'process-tree:<pid>'] }] }, ts), 0, 'something else runs');
  assert.notEqual(found(rust, { ...ts, coverage: { saved: 1 } }), 0);
  assert.notEqual(found(rust, { ...ts, removals: 0 }), 0, 'its own count is wrong');
  assert.notEqual(found(rust, preview([file('a', 'recreate')])), 0);
  assert.notEqual(found(rust, preview([file('a', 'replace'), file('c', 'replace')])), 0, 'a file Rust did not save');
  assert.notEqual(found(preview([file('a', 'replace', true), file('gone', 'recreate', true)], waits), preview([file('a', 'replace')])), 0, 'a file that has to come back');
});

test('what Rust takes its console for is accepted: another author, and a stop sent to an AI that only waits', () => {
  const found = (a, b) => differences(a, openAsRust(a, b)).length;
  const record = (unknown, id = 1) => `{"info":{"id":"<id ${id}>"},"writers":["turn:<id 5>"],"unknown_author":${unknown}}`;
  assert.equal(found(record(true), record(false)), 0);
  assert.notEqual(found(record(false), record(true)), 0, 'never the other way round');
  assert.notEqual(found(record(true), record(false, 2)), 0);
  const wrote = (...names) => `{"info":{"id":"<id 1>"},"writers":${JSON.stringify(names)},"unknown_author":false,"review_shared":false}`;
  assert.equal(found(wrote('process-tree:<pid>', 'turn:<id 5>'), wrote('turn:<id 5>')), 0);
  assert.notEqual(found(wrote('turn:<id 5>'), wrote('process-tree:<pid>', 'turn:<id 5>')), 0, 'never the other way round');
  assert.notEqual(found(wrote('process-tree:<pid>', 'task:<id 6>', 'turn:<id 5>'), wrote('turn:<id 5>')), 0, 'another writer is missing');
  const [words, stop] = [{ type: 'user', text: 'Hi' }, { type: 'control_request', request_id: 'faber-1', request: { subtype: 'interrupt' } }];
  const idle = 'sent control_request interrupt, recorded (no input expected)';
  const call = (sent, ...mismatches) => ({ calls: [{ sent, ...(mismatches.length ? { mismatches } : {}) }] });
  assert.equal(found(call([words, stop], idle), call([words])), 0);
  assert.equal(found(call([words, stop], 'x', idle), call([words], 'x')), 0);
  assert.notEqual(found(call([words, stop]), call([words])), 0, 'the AI was at work');
  assert.notEqual(found(call([words]), call([words, stop], idle)), 0, 'never the other way round');
  assert.notEqual(found(call([words, stop], idle), call([])), 0, 'something else was not sent');
  assert.notEqual(found(call([words, stop], idle, 'x'), call([words])), 0);
  assert.notEqual(found(call([words, { ...stop, request: { subtype: 'set_model' } }], idle), call([words])), 0);
});

test('the point of a line handed to a turn under way may know how full the AI is where Rust copied too early to', () => {
  const found = (a, b) => differences(a, openAsRust(a, b)).length;
  const record = (context, unknown = true, sessions = '{"claude":"<id 6>"}') =>
    `{"info":{"id":"<id 1>"},"saved":{"messages":[],"sessions":${sessions},"plan":null,"context":${context},"summary":null,"queued":[]},"writers":["turn:<id 5>"],"unknown_author":${unknown}}`;
  const [none, full] = ['null', '{"used":3120,"window":1000000}'];
  assert.equal(found(record(none), record(full)), 0);
  assert.notEqual(found(record(full), record(none)), 0, 'never the other way round');
  assert.notEqual(found(record(full), record('{"used":3121,"window":1000000}')), 0, 'another gauge');
  assert.equal(found(record(none), record(full, false)), 0, 'a message right after a Stop, whose author is known here');
  assert.notEqual(found(record(none, false), record(full, false)), 0, 'the point of a turn of its own');
  assert.notEqual(found(record(none), record(full, true, '{}')), 0, 'the rest of the point is compared');
});

test('a point caught between its reading and its closing knows more than one Rust never read', () => {
  const point = (entry, more = {}) => ({ id: '<id 4>', sealed: false, cursor: { entry, turn: null }, ...more });
  const found = (a, b) => differences(a, openAsRust(a, b)).length;
  assert.equal(found([point(null)], [point('<cursor 1>')]), 0);
  assert.notEqual(found([point('<cursor 1>')], [point(null)]), 0, 'never the other way round');
  assert.notEqual(found([point('<cursor 1>')], [point('<cursor 2>')]), 0, 'another place');
  assert.notEqual(found([point(null)], [point('<cursor 1>', { id: '<id 5>' })]), 0);
});

test('the ledger lists the same answers in any order, and another cost is another cost', () => {
  const ledger = (...costs) => ({ files: { 'data/budget.json': JSON.stringify({ claude: { spans: costs.map((cost) => ({ start: 1, cost })), work: costs.map((cost) => ({ start: 1, cost })), own: costs[0] === undefined ? 0 : 7 } }) } });
  const found = (a, b) => differences(alike(a), alike(b)).length;
  assert.equal(found(ledger(0.5, 0), ledger(0, 0.5)), 0);
  assert.notEqual(found(ledger(0.5, 0), ledger(0, 0.6)), 0);
  assert.notEqual(found(ledger(0.5, 0), ledger(0.5)), 0);
});

test('a message with no state that is told twice still has none', () => {
  const told = (status) => ({ event: { type: 'message', conversationId: 'c', message: { id: 'q', role: 'user', text: 'Hi', ...(status && { status }) } } });
  const states = (...said) => folded(said).c[0].states;
  assert.deepEqual(states(told(), told()), [null]);
  assert.deepEqual(states(told('streaming'), told('done'), told('done')), ['streaming', 'done']);
});

test('the place of the AI in a saved point moves no other id', () => {
  const [one, two, three] = [1, 2, 3].map((n) => `${n}`.repeat(8) + '-1111-4111-8111-111111111111');
  const said = (sealed, entry) => {
    const normal = new Normal('F:/w/world', Date.now());
    const info = { id: one, sealed, cursor: { entry, turn: null } };
    return [normal.value({ rewind: info }), normal.text(JSON.stringify({ rewind: info })), normal.value({ id: two })];
  };
  assert.deepEqual(said(true, three)[2], said(false, null)[2]);
  assert.equal(said(true, three)[0].rewind.cursor.entry, '<cursor 1>');
  assert.match(said(true, three)[1], /"entry":"<cursor 1>"/);
});

test('a row that only chance shows moves the number of no later id, and any other row does', () => {
  const played = (row, last) => alike({ steps: [], says: { '<id 1>': [{ kind: 'running', item: null }, ...(row ? [row] : [])] }, calls: [{ name: `faber-<id ${last}>` }], files: {} });
  const row = (vendor) => ({ kind: 'background <id 2>', item: { id: '<id 2>', vendor } });
  assert.equal(differences(played(row('codex'), 3), played(undefined, 2)).length, 0);
  assert.notEqual(differences(played(row('codex'), 2), played(undefined, 3)).length, 0, 'an id that stands elsewhere too keeps its number');
  assert.notEqual(differences(played(row('claude'), 3), played(undefined, 2)).length, 0);
});

test('a saved point tells whether a CLI had started programs, not how many', () => {
  const writers = (...names) => new Normal('F:/w/world', Date.now()).text(JSON.stringify({ writers: names }));
  assert.equal(writers('process-tree:12', 'process-tree:345', 'turn:x'), writers('process-tree:6', 'turn:x'));
  assert.notEqual(writers('process-tree:12', 'turn:x'), writers('turn:x'));
});

test('an accepted difference covers its place alone', () => {
  const accepted = [{ name: /^chats/, place: /^\/steps\/1\//, used: 0 }];
  assert.deepEqual(unexplained('chats/a', [{ where: '/steps/1/ok' }, { where: '/steps/2/ok' }], accepted), [{ where: '/steps/2/ok' }]);
  assert.equal(unexplained('turns/a', [{ where: '/steps/1/ok' }], accepted).length, 1);
});

test('a folder number is left out on a disk whose number is short, and a date is not one', () => {
  const rules = new Normal("F:/w/world", Date.now());
  assert.equal(rules.text('{"root":"cc43b5e-40000-2908"}'), '{"root":"<folder number>"}');
  assert.equal(rules.text('{"day":"2026-12-25"}'), '{"day":"2026-12-25"}');
});

test('no stored answer was read between the first answer of a chat and the name that follows it', async () => {
  const golden = path.join(ROOT, 'tests/compare/golden');
  const text = (digest) => readFileSync(path.join(golden, 'texts', `${digest}.txt`), 'utf8');
  const named = [];
  const early = [];
  const look = (name, value) => {
    if (typeof value?.$text === 'string') return look(name, text(value.$text));
    if (typeof value?.$value === 'string') return look(name, JSON.parse(text(value.$value)));
    // The file of a chat is one text, with its times hidden.
    if (typeof value === 'string' && value.startsWith('{"id":') && value.includes('"messages":')) return look(name, JSON.parse(value.replace(/:<[\w ]+>/g, ':0')));
    if (!value || typeof value !== 'object') return;
    if (value.titledByFaber && Array.isArray(value.messages) && !value.branchOf && !value.startedBy) {
      const [asked, answered] = value.messages.map((message) => (message.$value ? JSON.parse(text(message.$value)) : message));
      if (value.title === TITLE) named.push(name);
      else if (answered?.status === 'done' && answered.vendor !== 'gemini' && asked.text.startsWith(value.title)) early.push(name);
    }
    for (const held of Object.values(value)) look(name, held);
  };
  for (const { name } of await cases()) {
    const { steps, files } = JSON.parse(readFileSync(path.join(golden, `${name.replaceAll('/', '--')}.json`), 'utf8'));
    look(name, [steps, files]);
  }
  assert.ok(new Set(named).size > 20, `${new Set(named).size} cases have a named chat`);
  assert.deepEqual([...new Set(early)], [], 'these cases need `titled` before they read the chat');
});
