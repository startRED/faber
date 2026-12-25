// What a conversation carries from one turn, start or restart to the next.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SessionOpen } from '../../../src/contract/driver.ts';
import { tuningOf } from '../../../src/core/model.ts';
import { pickModel } from '../../../src/core/router.ts';
import { shownPlan } from '../../../src/engine/plans/members.ts';
import { decode } from '../../../src/shared/codec/json.ts';
import { effort } from '../../../src/shared/codec/model.ts';
import { ledger } from '../../../src/shared/codec/store.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { NOTHING } from '../drivers/open_support.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { recordedStart } from './support/recorded_start.ts';

const chat = (text: string, conversationId?: string) => ({ area: 'chat' as const, text, images: [], files: [], choice: { vendor: 'claude' as const }, ...(conversationId ? { conversationId } : {}) });
const done = { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false } as const;

test('a Codex session saved with the old host command tool starts once again and keeps what was said', async () => {
  const kept: Message = { id: 'm', role: 'user', text: 'Earlier words', at: 1 };
  const record = { id: 'old', area: 'chat', title: 'Old', createdAt: 1, updatedAt: 1, messages: [kept], sessions: { claude: 'keep', codex: 'gated' }, tentative: { codex: 'unproven' }, costBase: { codex: { cost: 1 } }, commandGate: true } as unknown as Conversation;
  const d = await openDesk({ folder: temporaryFolder('gate'), disk: new Map([[record.id, record]]) });
  const opened = await d.s.conversations.open('old');
  assert.deepEqual([opened.sessions, opened.tentative?.codex, opened.costBase?.codex, (opened as { commandGate?: boolean }).commandGate], [{ claude: 'keep' }, undefined, undefined, undefined]);
  assert.equal(opened.messages[0]!.text, 'Earlier words');
});

test('the name a conversation started with stays on it when the person renames themselves', async () => {
  const d = await openDesk({ folder: temporaryFolder('name'), settings: { userName: 'Ana' } });
  const id = await d.s.turns.send(chat('Hello'));
  await d.s.store.settings.change((now) => ({ ...now, userName: 'Bia' }));
  await settled();
  d.says(id, done);
  await d.s.turns.send(chat('Again', id));
  await settled();
  assert.equal(d.s.conversations.get(id)!.userName, 'Ana');
  const other = await d.s.turns.send(chat('New one'));
  assert.equal(d.s.conversations.get(other)!.userName, 'Bia');
});

test('a resumed session takes the new reply style and keeps the name the conversation began with', async () => {
  // The tools' part answers the tuning from the settings, as the real one does.
  const tools: NonNullable<DeskOptions['replaced']>['tools'] = (s) => ({ port: { busy: () => false, servers: () => {}, tuning: async () => tuningOf(s.store.settings.now()), standing: async () => ({ all: '' }), own: async () => undefined, delivery: async () => ({ ...NOTHING, release: () => {} }) } as never });
  const { d, id, opened, says } = await recordedStart('claude', { area: 'chat', settings: { userName: 'Ana', replyStyle: 'short' }, replaced: { tools } });
  await until(() => opened.length > 0);
  says(done);
  await settled();
  await d.s.store.settings.change((now) => ({ ...now, userName: 'Bia', replyStyle: 'explained' }));
  d.s.sessions.retire(id, true);
  await d.s.turns.send(chat('Again', id));
  await until(() => opened.length > 1);
  assert.deepEqual(opened.map((o: SessionOpen) => [o.launch.userName, o.launch.tuning.replyStyle]), [['Ana', 'short'], ['Ana', 'explained']]);
});

test('a message waiting for the turn to end starts on the program the CLI was reconnected to meanwhile', async () => {
  const { d, id, opened, says } = await recordedStart('claude', { area: 'chat' });
  await until(() => opened.length > 0);
  d.s.launcher.cli = () => ({ command: 'updated', prefix: [] });
  await d.s.turns.send(chat('Then this', id));
  assert.equal(opened.length, 1);
  says(done);
  await until(() => opened.length > 1);
});

test('after a CLI says it is too old, its process is not used for the next message', async () => {
  const d = await openDesk({ folder: temporaryFolder('old-cli') });
  const id = await d.s.turns.send(chat('Hello'));
  await settled();
  d.says(id, { type: 'reason', key: 'reason.fail.cliTooOld' });
  d.says(id, { ...done, ok: false, reason: 'unsupported' });
  await settled();
  assert.deepEqual(d.retired, [id]);
});

test('what a background subagent says and does after its turn ended is not kept', async () => {
  const d = await openDesk({ folder: temporaryFolder('after-turn') });
  const id = await d.s.turns.send(chat('Hello'));
  await settled();
  d.says(id, { type: 'tool', id: 'a', name: 'Agent', input: { run_in_background: true } });
  d.says(id, done);
  await settled();
  const before = structuredClone(d.lastOf(id));
  d.says(id, { type: 'childWords', parent: 'a', text: 'Still going.' });
  d.says(id, { type: 'tool', id: 'late', name: 'Read', input: {}, parent: 'a' });
  d.says(id, { type: 'toolResult', id: 'late', ok: true, declined: false, text: 'x', parts: [] });
  await settled();
  assert.deepEqual(d.lastOf(id), before);
});

test('in Accept edits, Auto and Plan a request the CLI forwards still reaches the person as a card', async () => {
  for (const permissions of ['acceptEdits', 'auto', 'plan'] as const) {
    const d = await openDesk({ folder: temporaryFolder('card'), settings: { permissions } });
    const { id } = await d.working();
    await d.asks(id, 'r', 'Bash', { command: 'git push' });
    assert.deepEqual([d.waiting(id), d.answers()], [['r'], []], permissions);
  }
});

test('a step whose conversation is gone or cannot be read shows as stopped, never as done', async () => {
  const d = await openDesk({ folder: temporaryFolder('gone-step') });
  const { id } = d.s.conversations.create({ area: 'chat', plan: { at: 1, steps: [{ id: '1', text: 'Piece', state: 'done', conversation: 'nowhere' }] } as never });
  assert.equal(shownPlan(d.s, id)!.steps[0]!.member, 'stopped');
});

test("the Chat's own folder, and a chosen one, are judged again at every turn", async () => {
  const folder = temporaryFolder('relinked');
  const d = await openDesk({ folder });
  const forbidden = join(folder, '.ssh', 'keys');
  const chosen = join(folder, 'chosen');
  mkdirSync(forbidden, { recursive: true });
  mkdirSync(chosen);
  const own = d.s.conversations.create({ area: 'chat' }).id;
  const picked = d.s.conversations.create({ area: 'chat', workingFolder: chosen }).id;
  for (const id of [own, picked]) {
    const at = await d.s.conversations.folder(id);
    rmSync(at, { recursive: true });
    symlinkSync(forbidden, at, 'junction');
    assert.equal(await keyOf(d.s.conversations.folder(id)), 'error.workingFolder', id === own ? 'its own' : 'chosen');
  }
});

test('a Chat folder replaced by a link to any other place is refused', async () => {
  const folder = temporaryFolder('elsewhere');
  const d = await openDesk({ folder });
  const elsewhere = join(folder, 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'a.txt'), 'theirs');
  const { id } = d.s.conversations.create({ area: 'chat' });
  const at = await d.s.conversations.folder(id);
  rmSync(at, { recursive: true });
  symlinkSync(elsewhere, at, 'junction');
  assert.equal(await keyOf(d.s.conversations.folder(id)), 'error.workingFolder');
});

test('a ledger written before Antigravity opens with an empty one', () => {
  const old = decode(ledger, JSON.stringify({ claude: {}, codex: {} }));
  assert.deepEqual([old.gemini.spans, old.gemini.own_spend, old.gemini.readings], [[], {}, {}]);
});

test('an effort picked by hand changes nothing of what Auto picks, and no unknown effort is read', () => {
  const picked = (more: object) => pickModel({ vendor: 'auto', ...more }, ['claude', 'codex'], 'gpt-6-luna');
  for (const chosen of ['high', 'xhigh'] as const) assert.deepEqual(picked({ effort: chosen }), picked({}));
  assert.equal(pickModel({ vendor: 'claude', model: 'haiku', effort: 'xhigh' }, ['claude'], null)!.effort, 'xhigh');
  for (const unknown of ['max', 'unknown']) assert.throws(() => decode(effort, JSON.stringify(unknown)), unknown);
});

test('a start leaves the chat folders nobody owns, with their files and the conversations beside them', async () => {
  const folder = temporaryFolder('orphans');
  const orphan = join(folder, 'chats', 'orphan');
  mkdirSync(orphan, { recursive: true });
  writeFileSync(join(orphan, 'untracked.txt'), 'mine');
  const record = { id: 'kept', area: 'chat', title: 'Kept', createdAt: 1, updatedAt: 1, messages: [], sessions: {} } as unknown as Conversation;
  const disk = new Map([[record.id, record]]);
  await openDesk({ folder, disk });
  await settled();
  assert.equal(readFileSync(join(orphan, 'untracked.txt'), 'utf8'), 'mine');
  assert.ok(disk.has('kept'));
});

test('a follow-up in a temporary chat goes to the session that is open, without saying the history again', async () => {
  const { d, id, opened } = await recordedStart('claude', { area: 'chat', record: { temporary: true } });
  await until(() => opened.length > 0);
  const sent: string[] = [];
  const live = d.s.sessions.live(id)!;
  const send = live.session.send.bind(live.session);
  Object.assign(live, { session: { ...live.session, send: (turn: { text: string }) => (sent.push(turn.text), send(turn as never)) } });
  opened[0]!.sink({ type: 'text', text: 'An answer.' });
  opened[0]!.sink(done);
  await settled();
  await d.s.turns.send(chat('And then?', id));
  await until(() => sent.length > 0);
  assert.equal(opened.length, 1);
  assert.deepEqual(sent, ['And then?']);
});
