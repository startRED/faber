// The reply while its CLI is still writing: when it reads as finished, what a message sent then does, and where what was
// still on its way lands.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Message } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, openDesk, settled } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const root = temporaryFolder('answer-streaming');
let desks = 0;
const deskOf = (options: Partial<DeskOptions> = {}) => openDesk({ folder: `${root}/${(desks += 1)}`, ...options });
type Desk = Awaited<ReturnType<typeof deskOf>>;
const working = async (area: 'chat' | 'project' = 'chat', options: Partial<DeskOptions> = {}) => {
  const d = await deskOf(options);
  const { id } = await d.working(area);
  Object.assign(d.live.get(id)!, { effort: 'medium' });
  const says = async (...events: object[]) => {
    for (const event of events) d.says(id, event as EngineEvent);
    // The screen is told once a beat.
    d.clock.tick(40);
    await settled();
  };
  const row = () => d.s.turns.running().items.find((item) => item.conversationId === id);
  const state = () => [d.lastOf(id).finishedAt !== undefined, row()?.settled ?? false] as const;
  const send = (text: string) => d.s.turns.send({ area: d.s.conversations.get(id)!.area, projectId: 'p', conversationId: id, text, images: [], files: [], choice: { vendor: 'claude' } } as SendRequest);
  const steered = () => d.commands.filter(({ command }) => command.kind === 'steer').length;
  return { d, id, says, row, state, send, steered };
};
const text = (words: string) => ({ type: 'text', text: words });
const done = (ok = true) => ({ type: 'done', ok, reason: ok ? '' : 'failed', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
const bash = (id: string, command: string) => ({ type: 'tool', id, name: 'Bash', input: { command } });
const result = (id: string, ok = true, declined = false) => ({ type: 'toolResult', id, ok, declined, text: '', parts: [] });

test('a reply whose agent finished reads as finished while its CLI still closes the turn, until it writes again', async () => {
  const w = await working();
  await w.says(text('All done.'));
  assert.deepEqual(w.state(), [false, false], 'still writing');
  await w.says({ type: 'settled' });
  assert.deepEqual([...w.state(), w.d.lastOf(w.id).status], [true, true, 'streaming']);
  await w.says(text(' One more thing.'));
  assert.deepEqual(w.state(), [false, false]);
  await w.says({ type: 'settled' }, done());
  const reply = w.d.lastOf(w.id);
  assert.deepEqual([reply.status, reply.finishedAt !== undefined, reply.movedAt !== undefined, w.row()], ['done', true, true, undefined]);
});

test('a step still open keeps the reply from reading as finished', async () => {
  const w = await working();
  await w.says({ type: 'tool', id: 'bg', name: 'Task', input: {} }, { type: 'settled' });
  assert.deepEqual(w.state(), [false, false]);
  await w.says(result('bg'), { type: 'settled' });
  assert.equal(w.state()[1], true);
});

test('a queued message or Keep going keeps the row at work after the agent finished', async () => {
  for (const [what, more] of [['queued', { queued: [{ id: 'q', text: 'next', choice: { vendor: 'auto' as const }, at: 3 }] }], ['keep going', { keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 0, switches: 0, answered: 0 } }]] as const) {
    const w = await working('project');
    await w.says({ type: 'settled' });
    assert.equal(w.state()[1], true);
    w.d.s.conversations.edit(w.id, 'turns', (c) => void Object.assign(c, structuredClone(more)));
    w.d.s.news.say('work', { conversation: w.id });
    await settled();
    assert.equal(w.row()?.settled ?? false, false, what);
  }
});

test('a message sent after the agent finished waits for the next turn, and the row is at work again', async () => {
  const w = await working();
  await w.says({ type: 'settled' });
  await w.send('next');
  await settled();
  assert.deepEqual([w.steered(), w.d.s.conversations.get(w.id)?.queued?.map((q) => q.sending ?? false), w.state()[1]], [0, [false], false]);
});

test('a turn that fails after its agent finished does not stay marked finished', async () => {
  const w = await working();
  await w.says({ type: 'settled' }, done(false));
  assert.equal(w.d.lastOf(w.id).finishedAt, undefined);
});

test('a message goes in at once only while the main thread is idle, not once it thinks again', async () => {
  const w = await working();
  await w.says({ type: 'mainIdle' }, { type: 'thinking', text: 'more' });
  await w.send('one more');
  await settled();
  assert.equal(w.steered(), 0, 'it waits for the agent’s step');
  await w.says({ type: 'mainIdle' });
  assert.equal(w.steered(), 1);
});

test('steering drops the one-time effort explanation', async () => {
  const w = await working();
  w.d.s.conversations.message(w.id, w.d.lastOf(w.id).id, (m) => void (m.reason = 'reason.autoEffortRaised'));
  await w.send('Next');
  await w.says({ type: 'mainIdle' });
  const tag = w.d.s.conversations.get(w.id)!.queued![0]!.id;
  await w.says({ type: 'injected', tag });
  assert.equal(w.d.lastOf(w.id).reason, 'reason.autoDefault');
});

test('words held back go into the reply a message was taken into the turn after', async () => {
  const w = await working('project');
  await w.says(text('Old <'), { type: 'tool', id: 'step', name: 'Read', input: {} });
  const reply = w.d.lastOf(w.id).id;
  await w.says(text('then <'));
  await w.send('Next');
  await w.says(result('step'));
  const tag = w.d.s.conversations.get(w.id)!.queued![0]!.id;
  await w.says({ type: 'injected', tag });
  const messages = w.d.s.conversations.get(w.id)!.messages;
  assert.equal(messages.find((m) => m.id === reply)?.text, 'Old <then <');
  assert.equal(messages.at(-1)?.text, '');
});

test('stopping a turn that rests after an overload shows the held words and never part of the closing marker', async () => {
  for (const [words, shown] of [['Visible <', 'Visible <'], ['Visible <|fab', 'Visible ']] as const) {
    const routing: ModuleFactory<'routing'> = (s) => {
      const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
      return { port: Object.assign(port, { overloaded: () => true, stopRest: () => true }) };
    };
    const w = await working('project', { replaced: { routing } });
    await w.says(text(words), done(false));
    assert.equal(w.d.s.turns.busy(w.id), true, 'the turn rests, it is not over');
    await w.d.call('interrupt', { id: w.id });
    await settled();
    assert.deepEqual([w.d.lastOf(w.id).status, w.d.lastOf(w.id).text], ['stopped', shown]);
  }
});

test('only a commit that succeeded leaves a receipt, once, and an older saved conversation gets it when it loads', async () => {
  const w = await working();
  const runs: [string, string, boolean, boolean][] = [
    ['commit', "git -C 'a folder' commit -m fix", true, false],
    ['quoted', 'echo "example && git commit -m demo"', true, false],
    ['push', 'git push', true, false],
    ['ready', 'gh pr ready 2', true, false],
    ['failed', 'git commit -m failed', false, false],
    ['refused', 'git commit -m refused', true, true],
  ];
  for (const [id, command, ok, declined] of runs) await w.says(bash(id, command), result(id, ok, declined), result(id, ok, declined));
  assert.deepEqual(w.d.lastOf(w.id).commits, ['commit']);
  await w.says(done());
  await w.d.s.conversations.saved(w.id);
  const old = structuredClone(w.d.disk.get(w.id)!);
  delete old.messages.at(-1)!.commits;
  const later = await deskOf({ disk: new Map([[w.id, old]]) });
  assert.deepEqual((await later.s.conversations.open(w.id)).messages.at(-1)?.commits, ['commit']);
});

test('a commit that ends after another message joined is kept on the reply that ran it', async () => {
  const w = await working();
  await w.says(bash('save', 'git commit -m fix'));
  const first = w.d.lastOf(w.id).id;
  w.d.s.conversations.append(w.id, [{ id: 'u2', role: 'user', text: 'Explain it too.', at: 4 }, { id: 't2', role: 'assistant', text: '', at: 5, status: 'streaming' }]);
  await w.says(result('save'));
  const messages = w.d.s.conversations.get(w.id)!.messages;
  assert.deepEqual(messages.find((m) => m.id === first)?.commits, ['save']);
  assert.equal(messages.at(-1)?.commits?.length ?? 0, 0);
});

test('a newer reply takes over what the older one needed from the person, everywhere, and looking at it does not erase it', async () => {
  const w = await working();
  const id = w.id;
  w.d.s.conversations.message(id, w.d.lastOf(id).id, (m) => void (m.checks = { state: 'needsYou', passed: 0, failed: [] }));
  const opened = async () => ((await w.d.call('open', { id })) as { messages: Message[] } & { messages: { needsYou?: boolean }[] }).messages.at(-1) as Message & { needsYou?: boolean };
  w.d.s.turns.show(id, w.d.lastOf(id).id, true);
  assert.equal((await opened()).needsYou, true);
  assert.equal(w.row()?.state, 'needsYou');
  w.d.s.conversations.message(id, w.d.lastOf(id).id, (m) => void (m.status = 'done'));
  w.d.s.conversations.append(id, [{ id: 'u2', role: 'user', text: 'Leave it.', at: 4 }, { id: 't2', role: 'assistant', text: 'It could not be read.', at: 5, status: 'done' }]);
  w.d.s.news.say('work', { conversation: id });
  await settled();
  assert.equal((await opened()).needsYou ?? false, false);
  assert.equal(w.row(), undefined, 'the old one is overtaken in the running list too');
  w.d.s.conversations.message(id, 't2', (m) => void (m.halt = 'reason.keepGoing.cap'));
  assert.equal((await opened()).needsYou, true, 'a halted card asks for the person');
  await w.d.call('seen', { id });
  assert.equal((await opened()).needsYou, true);
});
