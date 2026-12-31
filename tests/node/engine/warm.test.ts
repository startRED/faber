// What starts while the person types the first message of a new chat, over the real sessions, turns and drivers: only the
// processes are pipes. From `Core::warm`, `warm_launch`, `draft_for` and `warm_router` (engine/src/engine.rs, engine/auto.rs).
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import { ROUTER } from '../../../src/core/route.ts';
import { routerInstructions } from '../../../src/engine/auto/guess.ts';
import type { Routing, Services } from '../../../src/contract/ports.ts';
import type { Choice, Pick, Settings, Vendor } from '../../../src/shared/model.ts';
import { delta, greet, turnEnded, turnStarted } from '../drivers/codex-wire.ts';
import type { Loose } from '../drivers/replay.ts';
import { settled } from './support/desk.ts';
import { until } from './support/local_desk.ts';
import { both, held, type World } from './support/start_world.ts';

const IDLE = 120_000;
const CLAUDE = ['claude'] as const;
const type = (w: World, choice: Choice = { vendor: 'claude' }, more: object = {}): Promise<unknown> => w.d.call('warm', { req: { area: 'chat', choice, ...more } } as never);
const sends = (w: World, text: string, choice: Choice = { vendor: 'claude' }): Promise<string> =>
  w.d.s.turns.send({ area: 'chat', text, images: [], files: [], choice } as never);
const open = (w: World): number => w.agents.filter((agent) => !agent.killed).length;
/** The blank conversations: the world's own is the first. */
const blanks = (w: World): string[] => [...w.d.s.conversations.loaded()].map((c) => c.id).filter((id) => id !== w.id);
const routing = (w: World): { -readonly [K in keyof Routing]: Routing[K] } => w.d.s.routing;
const picks = (w: World, pick: Partial<Pick>): void => {
  routing(w).fallback = () => ({ vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'medium', reason: 'reason.chosen', pace: null, ...pick });
};
const saves = (w: World, patch: Partial<Settings>) => w.d.s.store.settings.change((now) => ({ ...now, ...patch }));

test('warming another project during a copy keeps the first agent in its copy', both(async (w) => {
  const { s, project } = w.d;
  routing(w).snap = () => snap({ billing: 'subscription' });
  const path = join(project, 'copy');
  const other = join(project, 'other');
  await mkdir(path);
  await mkdir(other);
  await s.store.projects.change((all) => [...all, { id: 'other', name: 'Other', path: other }]);
  Object.assign(s.projects, { folder: async (id: string) => id === 'other' ? other : project });
  const copy = { path, branch: 'faber/first', root: project };
  Object.assign(s.copies, {
    async ready(id: string) {
      s.conversations.edit(id, 'projects', (c) => void (c.copy = copy));
      await type(w, { vendor: 'claude' }, { area: 'project', projectId: 'other' });
      return copy;
    },
    folder: () => path,
  });
  const id = await s.turns.send({ area: 'project', projectId: 'p', text: 'Start here', images: [], files: [], choice: { vendor: 'claude' } } as never);
  await until('the agent is asked', () => w.asked().flat().length > 0);
  assert.deepEqual(s.conversations.get(id)?.copy, copy);
  assert.equal(s.sessions.live(id)?.folder, path);
}, CLAUDE));

test("typing in a project gets a copy ready, and the person's own first message begins the conversation it is for", both(async (w) => {
  const { s } = w.d;
  const [prepared, taken]: string[][] = [[], []];
  Object.assign(s.copies, { prepare: async (id: string) => void prepared!.push(id), take: (id: string) => (taken!.push(id), 'ahead') });
  const words = { area: 'project', projectId: 'p', text: 'Start here', images: [], files: [], choice: { vendor: 'claude' } };
  await type(w, { vendor: 'claude' }, { area: 'project', projectId: 'p' });
  await type(w);
  assert.deepEqual(prepared, ['p'], 'a chat needs none');
  assert.notEqual(await s.turns.send(words as never), 'ahead', 'what an agent starts leaves it to the person');
  assert.deepEqual(taken, []);
  assert.equal(await w.d.call('send', { req: words } as never), 'ahead');
  assert.equal(s.conversations.get('ahead')?.messages[0]?.text, 'Start here');
  await type(w, { vendor: 'claude' }, { area: 'project', projectId: 'p', conversationId: 'ahead' });
  assert.deepEqual([prepared, taken], [['p'], ['p']], 'one under way has its own');
}, CLAUDE));

test('the first message of a new chat goes to the process that started while it was typed', both(async (w) => {
  await type(w);
  const [draft] = blanks(w);
  assert.deepEqual([w.agents.length, w.d.disk.size, w.d.s.conversations.listed().length], [1, 0, 0], 'nobody sees it, and nothing is written');
  await type(w);
  assert.deepEqual([w.agents.length, blanks(w).length], [1, 1], 'typing again starts nothing more');
  assert.equal(await sends(w, 'Hello there'), draft);
  await until('the agent is asked', () => w.asked().flat().length > 0);
  assert.deepEqual([w.agents.length, w.asked().length, w.d.disk.get(draft!)?.messages[0]?.text], [1, 1, 'Hello there']);
  await type(w);
  assert.notEqual(blanks(w).at(-1), draft, 'the next new chat is another one');
}, CLAUDE));

test('a first message that could not be saved leaves nothing behind, and the next try goes to the same process', both(async (w) => {
  await type(w);
  const [draft] = blanks(w);
  w.d.failing.saves = true;
  for (const text of ['Hello there', 'Hello again']) await assert.rejects(sends(w, text), { key: 'error.chat.saveFailed' });
  assert.deepEqual([blanks(w), w.agents.length, w.d.s.conversations.listed().length], [[draft], 1, 0], 'one blank conversation and one process, however many tries');
  await assert.rejects(w.d.call('send', { req: { area: 'chat', text: 'Look', images: [], files: [], choice: { vendor: 'claude' } }, access: 'plan' } as never), { key: 'error.chat.saveFailed' });
  assert.equal(w.d.s.conversations.get(draft!)?.access, undefined, 'the level went with the message');
  w.d.failing.saves = false;
  assert.equal(await sends(w, 'Hello there'), draft);
  await until('the agent is asked', () => w.asked().flat().length > 0);
  assert.deepEqual([w.agents.length, w.d.s.conversations.get(draft!)?.messages[0]?.text], [1, 'Hello there']);
}, CLAUDE));

test('what the person never sends leaves no process, also when they typed twice, and the next one starts anew', both(async (w) => {
  await type(w);
  w.d.clock.tick(IDLE - 1);
  await type(w);
  w.d.clock.tick(IDLE - 1);
  await settled();
  assert.equal(open(w), 1, 'the two minutes count from the last time');
  w.d.clock.tick(1);
  await until('it closes', () => open(w) === 0);
  await type(w);
  assert.deepEqual([w.agents.length, blanks(w).length], [2, 1]);
  await w.d.engine.stop();
  await until('closing leaves none', () => open(w) === 0);
}, CLAUDE));

test('another model, level or CLI before the message never answers from the process that was ready', both(async (w) => {
  const changes: Record<string, () => unknown> = {
    model: () => picks(w, { model: 'claude-opus-5-6' }),
    effort: () => picks(w, { effort: 'high' }),
    level: () => saves(w, { permissions: 'plan' }),
  };
  for (const [what, change] of Object.entries(changes)) {
    picks(w, {});
    await saves(w, { permissions: 'dontAsk' });
    await type(w);
    const ready = w.agents.at(-1)!;
    await change();
    const id = await sends(w, `Hello ${what}`);
    await until(what, () => (w.asked().at(-1)?.length ?? 0) > 0);
    const live = w.d.s.sessions.live(id);
    assert.notEqual(w.agents.at(-1), ready, what);
    await until(`${what}: the one that was ready goes`, () => ready.killed);
    if (what === 'model') assert.ok(w.launcher.starts.at(-1)?.args.includes('claude-opus-5-6'), what);
    if (what === 'level') assert.equal(live?.permissions, 'plan');
    w.d.s.sessions.retire(id, true);
  }
}, CLAUDE));

test('a new chat sent with a level of its own never runs at the one it was typed under', both(async (w) => {
  await type(w);
  const [draft] = blanks(w);
  const id = (await w.d.call('send', { req: { area: 'chat', text: 'Only look', images: [], files: [], choice: { vendor: 'claude' } }, access: 'plan' } as never)) as string;
  await until('the agent is asked', () => (w.asked().at(-1)?.length ?? 0) > 0);
  assert.deepEqual([id, w.d.disk.get(id)?.access?.level, w.d.s.sessions.live(id)?.permissions, w.agents.length], [draft, 'plan', 'plan', 2]);
}, CLAUDE));

test('a message sent while the process still starts waits for that one', both(async (w) => {
  const tools = held(w, 'tools');
  const typing = type(w);
  await until('the start waits', tools.reached);
  const sent = sends(w, 'Hello there');
  await settled();
  tools.go();
  await Promise.all([typing, sent]);
  await until('the agent is asked', () => w.asked().flat().length > 0);
  assert.equal(w.agents.length, 1);
}, CLAUDE));

test('a blank chat given up while its process starts opens none, and one already open goes with it', both(async (w) => {
  const { dropDraft } = w.d.s.sessions;
  const tools = held(w, 'tools');
  const typing = type(w);
  await until('the start waits', tools.reached);
  dropDraft();
  await until('it is gone', () => blanks(w).length === 0);
  tools.go();
  await typing;
  assert.equal(w.agents.length, 0);
  await type(w);
  assert.equal(open(w), 1);
  const [draft] = blanks(w);
  const removed: string[] = [];
  w.d.s.news.on('gone', (e) => { if (e.removed) removed.push(e.conversation); });
  // It was begun with the old name.
  w.d.s.news.say('settings', { before: {}, after: { userName: 'Ana' }, picked: ['userName'] });
  await until('it closes', () => open(w) === 0);
  await until('the draft is removed', () => removed.includes(draft!));
  assert.deepEqual(blanks(w), []);
}, CLAUDE));

const SID = '0f0f0f0f-1111-4222-8333-444444444444';
const OPUS = { model: 'claude-opus-5-6' };
test('typing never replaces the process that is answering, however late the disk is', both(async (w) => {
  const conversations = w.d.s.conversations as { -readonly [K in keyof Services['conversations']]: Services['conversations'][K] };
  const read = conversations.open;
  let [go, reached] = [(): void => {}, false];
  const slow = new Promise<void>((resolve) => void (go = resolve));
  conversations.open = async (id) => ((reached = true), await slow, read(id));
  const typing = type(w, { vendor: 'claude' }, { conversationId: w.id });
  await until('the record is asked of the disk', () => reached);
  conversations.open = read;
  await w.send('Hello there');
  await until('the reply is under way', () => w.asked()[0]?.length === 1);
  picks(w, OPUS);
  go();
  await typing;
  await settled();
  assert.deepEqual([w.agents.length, w.agents[0]?.killed, w.last()?.status], [1, false, 'streaming']);
  w.agents[0]?.say({ type: 'system', subtype: 'init', session_id: SID, model: 'm', tools: [] }, { type: 'result', subtype: 'success', is_error: false, result: 'Hi', session_id: SID });
  await until('its end is heard', () => w.last()?.status === 'done');
}, CLAUDE));

test('a prepared start gives way to what began on the open process while it waited', both(async (w) => {
  await w.send('Hello there');
  await until('it is asked', () => w.asked()[0]?.length === 1);
  w.agents[0]?.say({ type: 'system', subtype: 'init', session_id: SID, model: 'm', tools: [] }, { type: 'result', subtype: 'success', is_error: false, result: 'Hi', session_id: SID });
  await until('it ends', () => w.last()?.status === 'done' && !w.d.s.turns.busy(w.id));
  picks(w, OPUS);
  const settings = held(w, 'settings');
  const typing = type(w, { vendor: 'claude' }, { conversationId: w.id });
  await until('the start waits', settings.reached);
  await w.d.call('compact_now', { id: w.id });
  assert.equal(w.d.s.conversations.get(w.id)?.compacting, true);
  settings.go();
  await typing;
  await settled();
  assert.deepEqual([w.agents.length, w.agents[0]?.killed], [1, false], 'the compaction goes on where it runs');
}, CLAUDE));

test('typing again in a project opens the agent that was closed meanwhile, and the message goes to it', both(async (w) => {
  const { s } = w.d;
  const [due, project] = [new Set<string>(), { area: 'project', projectId: 'p' } as const];
  Object.assign(s.copies, { due: (id: string) => due.has(id) });
  const { id } = s.conversations.create(project);
  await s.conversations.appendSaved(id, [
    { id: 'u', role: 'user', text: 'Hi', at: 1 },
    { id: 'a', role: 'assistant', text: 'Hello', at: 2, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'medium' },
  ]);
  s.conversations.edit(id, 'sessions', (c) => void (c.sessions = { claude: SID }));
  const types = (): Promise<unknown> => type(w, { vendor: 'claude' }, { ...project, conversationId: id });
  const edits = (change: (c: Loose) => void): void => void s.conversations.edit(id, 'conversations', (c) => change(c));
  due.add(id);
  await types();
  assert.equal(w.agents.length, 0, 'its copy is not made yet');
  due.clear();
  edits((c) => (c.projectStartPending = true));
  await types();
  edits((c) => { delete c.projectStartPending; c.keepGoing = { until: 1 }; });
  await types();
  assert.equal(w.agents.length, 0, 'its first message here is still to come, or nothing would close it');
  edits((c) => delete c.keepGoing);
  await types();
  assert.deepEqual([w.agents.length, w.launcher.starts[0]?.args.includes(SID), s.sessions.live(id)?.ready], [1, true, undefined]);
  w.agents[0]?.say({ type: 'control_response', response: { subtype: 'success', request_id: 'faber-hooks', response: {} } });
  await until('its start is over', () => s.sessions.live(id)?.ready === true);
  // What a new process says first of a command that died with the one before: no turn of anybody's.
  w.agents[0]?.say(
    { type: 'system', subtype: 'task_notification', task_id: 't', tool_use_id: 'x', status: 'stopped', summary: 'It did not finish', session_id: SID },
    { type: 'system', subtype: 'init', session_id: SID, model: 'm', tools: [] },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 0, result: '', session_id: SID, origin: { kind: 'task-notification' } },
  );
  await settled();
  assert.deepEqual([s.turns.busy(id), s.conversations.get(id)?.messages.length], [false, 2]);
  // Nobody sent anything: it goes as after any answer, counted from the last typing.
  w.d.clock.tick(IDLE - 1);
  picks(w, { model: 'claude-opus-5-6' });
  await types();
  w.d.clock.tick(IDLE - 1);
  assert.deepEqual([w.agents.length, w.agents[0]?.killed], [1, false], 'typing never replaces it');
  picks(w, {});
  await s.turns.send({ ...project, conversationId: id, text: 'Go on', images: [], files: [], choice: { vendor: 'claude' } } as never);
  await until('the agent is asked', () => w.asked().flat().length > 0);
  assert.equal(w.agents.length, 1);
  w.agents[0]?.say(
    { type: 'stream_event', parent_tool_use_id: null, session_id: SID, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } } },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 1, result: 'Done.', session_id: SID },
  );
  await until('it answers', () => !s.turns.busy(id));
  assert.deepEqual([w.d.lastOf(id)?.text, w.d.lastOf(id)?.status], ['Done.', 'done']);
  Object.assign(s.sessions.live(id)!, { retiring: true });
  await types();
  assert.equal(w.agents[0]?.killed, false, 'one that is to go keeps the while it was given');
  Object.assign(s.sessions.live(id)!, { retiring: false });
  w.d.clock.tick(IDLE);
  await until('unused, it goes', () => w.agents[0]!.killed);
}, CLAUDE));

test('a chat in a chosen folder opens its agent again too, which says when its start is over', both(async (w) => {
  const { s } = w.d;
  const { id } = s.conversations.create({ area: 'chat', workingFolder: w.d.project });
  await s.conversations.appendSaved(id, [{ id: 'u', role: 'user', text: 'Hi', at: 1 }, { id: 'a', role: 'assistant', text: 'Hello', at: 2, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-6' }]);
  await type(w, { vendor: 'claude' }, { conversationId: id });
  await settled();
  const asked = w.agents[0]?.greeted;
  assert.equal(asked?.request.subtype, 'initialize');
  const answers = (subtype: string): void => w.agents[0]?.say({ type: 'control_response', response: { subtype, request_id: asked.request_id, response: {} } });
  answers('error');
  await settled();
  assert.equal(s.sessions.live(id)?.ready, undefined);
  answers('success');
  await until('its start is over', () => s.sessions.live(id)?.ready === true);
}, CLAUDE));

test('nothing starts for a new project conversation, a new one in a folder the person chose, a temporary chat, one at work, or an update about to install', both(async (w) => {
  const create = w.d.s.conversations.create;
  await type(w, { vendor: 'claude' }, { area: 'project', projectId: 'p' });
  for (const more of [{ area: 'project', projectId: 'p' }, { area: 'chat', workingFolder: w.d.project }, { area: 'chat', temporary: true }] as const) {
    await type(w, { vendor: 'claude' }, { conversationId: create(more).id });
  }
  w.d.s.news.say('held', { on: true });
  await type(w);
  w.d.s.news.say('held', { on: false });
  assert.deepEqual([w.agents.length, w.wires.length], [0, 0]);
  await w.send('Hello');
  await until('the agent is asked', () => w.asked().flat().length > 0);
  await type(w, { vendor: 'claude' }, { conversationId: w.id });
  assert.equal(w.agents.length, 1);
}, CLAUDE));

test('Codex gets only its server ready, the one of the level it will run at, and lets it go unused', both(async (w) => {
  picks(w, { vendor: 'codex', model: 'test' });
  const codex: Choice = { vendor: 'codex' };
  await type(w, codex);
  await until('the server starts', () => w.wires.length === 1);
  await type(w, codex);
  assert.deepEqual([w.wires.length, blanks(w).filter((id) => w.d.s.sessions.live(id)).length], [1, 0], 'no thread yet');
  const id = await sends(w, 'Hello there', codex);
  await settled();
  assert.deepEqual([w.wires.length, w.d.s.sessions.live(id)?.vendor], [1, 'codex'], 'the message goes to that server');
  await saves(w, { permissions: 'ask' });
  await type(w, codex);
  await until('another level has a server of its own', () => w.wires.length === 2);
  w.d.clock.tick(IDLE);
  await until('unused, it goes', () => w.wires[1]!.kills > 0);

  // A project under way: the server is the one its next turn runs on.
  Object.assign(w.d.s.copies, { due: () => false });
  const project = { area: 'project', projectId: 'p' } as const;
  const under = w.d.s.conversations.create(project).id;
  await w.d.s.conversations.appendSaved(under, [{ id: 'u', role: 'user', text: 'Hi', at: 1 }, { id: 'a', role: 'assistant', text: 'Hello', at: 2, status: 'done', vendor: 'codex', model: 'test' }]);
  w.d.s.conversations.edit(under, 'turns', (c) => delete c.projectStartPending);
  await type(w, codex, { ...project, conversationId: under });
  await until('the server of projects starts', () => w.wires.length === 3);
  await w.d.s.turns.send({ ...project, conversationId: under, text: 'Go on', images: [], files: [], choice: codex } as never);
  await until('it is asked', () => w.d.s.sessions.live(under) !== undefined);
  await settled();
  assert.equal(w.wires.length, 3);
}, ['codex']));

test('a question of Faber’s own is in flight from its sending until its cost is counted, however it ends', both(async (w) => {
  const said: string[] = [];
  Object.assign(w.d.s.routing, { whyNot: () => null, paying: (vendor: Vendor) => (said.push(`asked ${vendor}`), () => said.push('over')), spent: ({ part, late }: { part: string; late?: boolean }) => said.push(late ? `late ${part}` : part) });
  const question = { vendor: 'claude', model: 'claude-haiku-5-5', effort: 'low', instructions: 'Name it.', text: 'x', part: 'title', withinMs: 10_000 } as const;
  for (const end of ['done', 'late', 'dead'] as const) {
    said.length = 0;
    const before = w.agents.length;
    const answer = w.d.s.sessions.ask(question);
    await until('it is asked', () => w.agents.length > before && w.asked().at(-1)?.length === 1);
    assert.deepEqual(said, ['asked claude']);
    if (end === 'done') w.agents.at(-1)?.say({ type: 'system', subtype: 'init', session_id: SID, model: 'm', tools: [] }, { type: 'result', subtype: 'success', is_error: false, result: 'Hi', session_id: SID });
    else if (end === 'late') w.d.clock.tick(10_000);
    else w.agents.at(-1)?.exit();
    await answer;
    assert.deepEqual(said, ['asked claude', 'title', 'over'], end);
    if (end !== 'late') continue;
    w.agents.at(-1)?.say({ type: 'system', subtype: 'init', session_id: SID, model: 'm', tools: [] }, { type: 'result', subtype: 'success', is_error: false, result: 'Hi', session_id: SID, total_cost_usd: 0.01, usage: { input_tokens: 1, output_tokens: 1 } });
    await until('the price of the call that was cut still counts', () => said.at(-1) === 'late title');
  }
}, CLAUDE));

test('Auto gets the reader of the first message ready and nobody to answer it; later the model that answered', both(async (w) => {
  const auto: Choice = { vendor: 'auto' };
  const only = (vendor: Vendor): void => void (routing(w).whyNot = (one) => (one === vendor ? null : 'error.quotaOut'));
  only('claude');
  await type(w, auto);
  await type(w, auto);
  assert.deepEqual([w.agents.length, blanks(w)], [1, []], 'one reader, and no blank chat');
  const [vendor, model, effort] = ROUTER.find(([one]) => one === 'claude')!;
  const question = { vendor, model, effort, instructions: routerInstructions(w.d.s), text: 'READ THIS', part: 'router', withinMs: 10_000 } as const;
  const answer = w.d.s.sessions.ask(question);
  await until('the ready one is asked', () => w.asked()[0]?.length === 1);
  assert.equal(w.agents.length, 1);
  w.agents[0]?.exit();
  assert.equal(await answer, null);
  void w.d.s.sessions.ask({ ...question, text: 'AGAIN' });
  await until('the next question has its own', () => w.agents.length === 2);
  await type(w, auto);
  assert.equal(w.agents.length, 3);
  w.d.clock.tick(IDLE);
  await until('nobody asked it anything', () => w.agents[2]!.killed);

  await w.d.s.conversations.appendSaved(w.id, [
    { id: 'u', role: 'user', text: 'Hi', at: 1 },
    { id: 'a', role: 'assistant', text: 'Hello', at: 2, status: 'done', vendor: 'claude', model: 'claude-opus-5-6', effort: 'high' },
  ]);
  await type(w, auto, { conversationId: w.id });
  assert.deepEqual([w.agents.length, w.launcher.starts.at(-1)?.args.includes('claude-opus-5-6')], [4, true]);
}, CLAUDE));

test('a start that hangs while the person types holds back no message', both(async (w) => {
  let hung = false;
  w.during.settings = async () => {
    if (hung) return;
    hung = true;
    await new Promise(() => {});
  };
  void type(w, { vendor: 'claude' }, { conversationId: w.id });
  await until('the start hangs', () => hung);
  await w.send('Hello there');
  await until('the agent is asked', () => w.asked().flat().length === 1);
  assert.equal(w.agents.length, 1);
}, CLAUDE));

test('a file taken out of the chat’s group never goes with the message, and one put in does', both(async (w) => {
  const folder = join(w.d.dataDir, 'chat-groups', 'g');
  await mkdir(folder, { recursive: true });
  const has = async (...names: string[]): Promise<void> => {
    for (const name of names) await writeFile(join(folder, `id-${name}`), name);
    await w.d.s.store.groups.change(() => [{ id: 'g', name: 'G', instructions: 'Be brief.', conversationIds: [w.id], files: names.map((name) => ({ id: `id-${name}`, name, mediaType: 'text/plain', size: name.length })) }] as never);
  };
  await has('SECRET.txt');
  await type(w, { vendor: 'claude' }, { conversationId: w.id });
  assert.equal(w.agents.length, 1);
  await has('PLAN.txt');
  await w.send('Hello there');
  await until('the agent is asked', () => w.asked().flat().length === 1);
  const [question = ''] = w.asked().flat();
  assert.deepEqual(['SECRET.txt', 'PLAN.txt'].map((name) => question.includes(name)), [false, true]);
  w.agents.at(-1)?.say({ type: 'system', subtype: 'init', session_id: SID, model: 'm', tools: [] }, { type: 'result', subtype: 'success', is_error: false, result: 'Hi', session_id: SID });
  await until('it ends', () => !w.d.s.turns.busy(w.id));
  await has('PLAN.txt', 'LATER.txt');
  await w.send('And now?');
  await until('it is asked again', () => w.asked().flat().length === 2);
  assert.ok(w.asked().flat()[1]?.includes('LATER.txt'), 'a chat whose process is open hears of it too');
}, CLAUDE));

/** A project conversation with a saved thread of Codex, and what Codex answers. */
const codexUnderWay = async (w: World) => {
  const { s, clock } = w.d;
  picks(w, { vendor: 'codex', model: 'test' });
  Object.assign(s.copies, { due: () => false });
  const [codex, project] = [{ vendor: 'codex' } as Choice, { area: 'project', projectId: 'p' } as const];
  const { id } = s.conversations.create(project);
  await s.conversations.appendSaved(id, [{ id: 'u', role: 'user', text: 'Hi', at: 1 }, { id: 'a', role: 'assistant', text: 'Hello', at: 2, status: 'done', vendor: 'codex', model: 'test' }]);
  s.conversations.edit(id, 'sessions', (c) => (delete (c as Loose).projectStartPending, void (c.sessions = { codex: 'saved' })));
  const types = (): Promise<unknown> => type(w, codex, { ...project, conversationId: id });
  const says = (text: string): Promise<string> => s.turns.send({ ...project, conversationId: id, text, images: [], files: [], choice: codex } as never);
  const wire = () => w.wires.at(-1)!;
  /** A server nobody was left on ends, and the next one is greeted. */
  const greeted = new Set<unknown>();
  const ready = async (): Promise<void> => {
    await settled();
    if (greeted.has(wire())) return;
    greeted.add(wire());
    await greet(wire(), 'faber/0.166.0');
  };
  const opens = async (): Promise<void> => {
    await ready();
    const asked = await wire().expect('thread/resume');
    assert.equal(asked.params.threadId, 'saved');
    wire().reply(asked, { thread: { id: 'saved', model: 'test' } });
    await settled();
  };
  const answers = async (turn: string): Promise<void> => {
    const asked = await wire().expect('turn/start');
    assert.equal(asked.params.threadId, 'saved');
    wire().reply(asked, { turn: { id: turn } });
    for (const line of [turnStarted('saved', turn), delta('saved', turn, 'Done.'), turnEnded('saved', turn)]) wire().emit(line);
    await until('it answers', () => !s.turns.busy(id));
    assert.deepEqual([w.d.lastOf(id)?.text, w.d.lastOf(id)?.status], ['Done.', 'done']);
  };
  const rests = async (): Promise<void> => {
    clock.tick(IDLE);
    wire().reply(await wire().expect('thread/goal/get'), { goal: null });
    wire().reply(await wire().expect('thread/unsubscribe'), { status: 'notLoaded' });
    await until('it is let go of, and the server nobody is left on ends', () => s.sessions.live(id) === undefined && wire().kills > 0);
  };
  const threads = (): number => w.wires.flatMap((one) => one.messages).filter((m) => ['thread/start', 'thread/resume'].includes(m['method'] as string)).length;
  /** Other servers of the catalog from now on. */
  const { delivery } = s.tools;
  const otherServers = (): unknown => Object.assign(s.tools, { delivery: async (asked: never) => ({ ...(await delivery(asked)), catalogReady: true, kit: { ids: [], identity: 'servers:others' } }) });
  return { s, id, types, says, wire, ready, opens, answers, rests, threads, otherServers };
};

test('typing opens a Codex conversation again that was let go of at rest, and the message goes to it', both(async (w) => {
  const { s, id, types, says, wire, ready, opens, answers, rests, threads, otherServers } = await codexUnderWay(w);
  // Whether a goal of the thread waits there is not known yet: opened, it would go on by itself.
  await types();
  await ready();
  await wire().quiet('only the server');
  await says('Go on');
  await opens();
  await answers('one');
  await rests();

  await types();
  await opens();
  await types();
  assert.deepEqual((await wire().unread()).map((m) => m['method']).filter((m) => !['skills/list', 'thread/name/set'].includes(m as string)), [], 'once is enough, and no turn begins');
  assert.deepEqual([s.turns.busy(id), s.conversations.get(id)?.messages.length], [false, 4]);
  await rests();
  await types();
  await opens();
  await says('And on');
  await answers('two');
  await rests();

  // A goal the person stopped or set going again is told to the thread as it opens, by the message alone.
  s.conversations.edit(id, 'sessions', (c) => void (c.codexGoalIntent = { thread: 'saved', hold: false }));
  await types();
  await ready();
  await wire().quiet('it waits for the message');
  s.conversations.edit(id, 'sessions', (c) => void delete c.codexGoalIntent);

  // The servers a thread began with are its own: other ones since the typing mean another thread.
  await types();
  await opens();
  otherServers();
  const before = threads();
  await says('With other tools');
  await until('another thread opens', () => threads() > before);
}, ['codex']));

test('typing gets only the server ready when the saved thread of Codex is not the one the message will go to', both(async (w) => {
  const { s, id, types, says, wire, opens, answers, rests, threads, otherServers } = await codexUnderWay(w);
  const edits = (change: (c: Loose) => void): void => void s.conversations.edit(id, 'sessions', (c) => change(c));
  await says('Go on');
  await opens();
  await answers('one');
  await rests();
  const [opened, live] = [threads(), () => s.sessions.live(id)];
  const waits = async (why: string): Promise<void> => {
    await types();
    await until(`${why}: its server is there`, () => wire().kills === 0);
    await settled();
    assert.deepEqual([threads(), live()], [opened, undefined], why);
  };
  edits((c) => (c.rewindNative = { thread: 'saved', before_turn: 'one' }));
  await waits('the person went back, which Codex is told as the thread opens');
  edits((c) => { delete c.rewindNative; c.sessions = { codex: 'another' }; });
  await waits('another thread is the saved one');
  edits((c) => { c.sessions = { codex: 'saved' }; c.sessionKits = { codex: ['saved', [], 'servers:before'] }; });
  otherServers();
  await waits('its servers are not the same any more');
}, ['codex']));

test('a thread of Codex that cannot be opened while the person types says nothing, and the message opens its own', both(async (w) => {
  const { s, id, types, says, wire, ready, opens, answers, rests } = await codexUnderWay(w);
  await says('Go on');
  await opens();
  await answers('one');
  await rests();
  await types();
  await ready();
  wire().refuse(await wire().expect('thread/resume'), 'the disk is full');
  await until('it is given up', () => s.sessions.live(id) === undefined);
  assert.deepEqual([s.turns.busy(id), s.conversations.get(id)?.messages.map((m) => m.error ?? null)], [false, [null, null, null, null]]);
  await says('And on');
  await opens();
  await answers('two');
}, ['codex']));

test('typing to the model on this PC that answered last loads it, and a choice in the list alone does not', both(async (w) => {
  const { s } = w.d;
  const loaded: (string | undefined)[] = [];
  Object.assign(s.local, { loadAhead: async (id: string | undefined) => void loaded.push(id) });
  const id = await sends(w, 'Hello');
  await until('it answers', () => s.conversations.get(id)?.messages.at(-1)?.role === 'assistant');
  const answered = (vendor: Vendor, model: string): void => void s.conversations.edit(id, 'turns', (c) => {
    Object.assign(c.messages.at(-1)!, { vendor, model });
  });
  const choice = { vendor: 'local', model: 'mine' } as Choice;
  picks(w, choice as Pick);
  await type(w, choice);
  Object.assign(s.turns, { busy: () => false });
  answered('claude', 'claude-sonnet-5-6');
  await type(w, choice, { conversationId: id });
  answered('local', 'another');
  await type(w, choice, { conversationId: id });
  assert.deepEqual(loaded, [], 'it is new here: its gigabytes wait for the message');
  answered('local', 'mine');
  s.conversations.edit(id, 'turns', (c) => void Object.assign(c.messages.at(-1)!, { status: 'error' }));
  await type(w, choice, { conversationId: id });
  assert.deepEqual(loaded, [], 'it did not answer');
  s.conversations.edit(id, 'turns', (c) => void Object.assign(c.messages.at(-1)!, { status: 'done' }));
  await type(w, choice, { conversationId: id });
  assert.deepEqual(loaded, ['mine']);
}, CLAUDE));
