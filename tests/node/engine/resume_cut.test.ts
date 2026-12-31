// What closing Faber cut goes on by itself at the next start. Ported from `engine/tests/resume_cut.rs`. Left out: what the
// resumed CLI reads on its wire, which the drivers' tests prove; and a return held by a lost permission, in wait.test.ts.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLOSED_REQUEST, STOPPED_REQUEST } from '../../../src/core/handover.ts';
import { CONTINUE_CLOSED, CONTINUES } from '../../../src/engine/closed.ts';
import { installGate, RESUME_WAIT } from '../../../src/engine/install_gate.ts';
import { type BroughtBack, resumeAtStart } from '../../../src/engine/resume_cut.ts';
import { missedPictures, withMissed } from '../../../src/engine/turns/history.ts';
import { newMessage } from '../../../src/core/model.ts';
import type { Conversation, Message, QueuedTurn, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('resume-cut');
let desks = 0;
const desk = (options: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), ...options });
const nobody: BroughtBack = { updated: [], leaders: new Set() };
/** Faber closes, by force: what was saved is all that is left. */
const restart = async (d: Desk): Promise<Desk> => {
  for (const c of d.s.conversations.loaded()) await d.s.conversations.saved(c.id);
  return desk({ disk: d.disk, start: d.clock.now() });
};
const cut = async (more: Partial<Conversation> = {}): Promise<{ d: Desk; id: string }> => {
  const d = await desk();
  const { id } = await d.working('project', more);
  return { d: await restart(d), id };
};
const wakes = (d: Desk, id: string): (string | undefined)[] => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.wake?.why).slice(1);
const goes = async (d: Desk, id: string, back = nobody): Promise<(string | undefined)[]> => {
  await d.waits.resumeCut(back);
  await d.s.conversations.open(id);
  d.clock.tick(RESUME_WAIT);
  for (let n = 0; n < 4; n += 1) await settled();
  return wakes(d, id);
};

test('cut work goes on once, after the accounts were read, and a pick-up that was itself cut waits for the person', async () => {
  const { d, id } = await cut();
  await d.waits.resumeCut(nobody);
  assert.equal(d.s.conversations.get(id)?.ended?.kind, 'interrupted');
  d.clock.tick(RESUME_WAIT - 1);
  await settled();
  assert.deepEqual(wakes(d, id), []);
  d.clock.tick(1);
  for (let n = 0; n < 4; n += 1) await settled();
  assert.deepEqual(wakes(d, id), ['wake.resumed']);
  assert.equal(d.s.conversations.get(id)?.messages.at(-2)?.text, CONTINUE_CLOSED);
  for (let n = 1; n < CONTINUES; n += 1) {
    assert.equal(d.waits.closed.spent(id), false);
    d.waits.closed.count(id);
  }
  assert.equal(d.waits.closed.spent(id), true, 'it was one of the few Faber may send');
  const next = await restart(d);
  assert.deepEqual(await goes(next, id), ['wake.resumed']);
  assert.equal(next.s.conversations.get(id)?.ended?.kind, 'interrupted');
});

for (const how of ['killed', 'closed', 'restarted for an update'] as const) {
  for (const fresh of [true, false]) {
    test(`a request ${how} under while the CLI ${fresh ? 'starts' : 'goes back to its session'} is sent on as one that still stands`, async () => {
      const d = await desk();
      const { start } = d.s.sessions;
      let reached = false;
      Object.assign(d.s.sessions, { start: () => ((reached = true), new Promise(() => {})) });
      const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
      void d.s.turns.send({ conversationId: id, area: 'chat', text: 'PAINT THE GATE RED', images: [], files: [], choice: { vendor: 'claude' } } as never).catch(() => {});
      await until(() => reached);
      await d.s.conversations.saved(id);
      const files = new Map<string, unknown>(how === 'restarted for an update' ? [['resume-after-update.json', [[id, d.lastOf(id).id]]]] : []);
      Object.assign(d.s.sessions, { start });
      if (how !== 'killed') await d.engine.stop();
      const next = await desk({ disk: d.disk, files, start: d.clock.now() });
      const again = next.s.sessions.start;
      Object.assign(next.s.sessions, { start: async (...asked: Parameters<typeof again>) => ({ ...(await again(...asked)), fresh }) });
      await resumeAtStart(next.s, installGate(next.s, async () => null));
      next.clock.tick(120_000);
      const sent = (): string[] => next.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
      await until(() => sent().length > 0);
      const [words = '', ...more] = sent();
      assert.deepEqual([more, words.split('PAINT THE GATE RED').length, words.split(CLOSED_REQUEST).length, words.includes(STOPPED_REQUEST)], [[], 2, 2, false], words);
    });
  }
}

test('a turn cut long after an earlier pick-up goes on again', async () => {
  const { d, id } = await cut();
  await goes(d, id);
  d.done(id);
  await settled();
  await d.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' });
  assert.deepEqual(await goes(await restart(d), id), ['wake.resumed', 'wake.asked', 'wake.resumed']);
});

test('the setting off leaves the mark of the end and sends nothing, also when it is turned off meanwhile', async () => {
  for (const early of [true, false]) {
    const { d, id } = await cut();
    const off = () => d.s.store.settings.change((now) => ({ ...now, resumeInterrupted: false }));
    if (early) await off();
    await d.waits.resumeCut(nobody);
    await off();
    d.clock.tick(RESUME_WAIT);
    for (let n = 0; n < 4; n += 1) await settled();
    assert.deepEqual([wakes(d, id), d.s.conversations.get(id)?.ended?.kind], [[], 'interrupted']);
  }
});

test('what is away, on Keep going, brought back by an update or a quiet leader is left to them', async () => {
  const archived = await cut();
  const row = archived.d.disk.get(archived.id) as Conversation;
  row.archivedAt = 1;
  assert.deepEqual(await goes(archived.d, archived.id), []);
  assert.equal(archived.d.s.conversations.get(archived.id)?.ended, undefined);
  const updated = await cut();
  assert.deepEqual(await goes(updated.d, updated.id, { ...nobody, updated: [updated.id] }), []);
  assert.equal(updated.d.s.conversations.get(updated.id)?.ended, undefined);
  const leader = await cut();
  assert.deepEqual(await goes(leader.d, leader.id, { ...nobody, leaders: new Set([leader.id]) }), []);
  assert.equal(leader.d.s.conversations.get(leader.id)?.ended?.kind, 'interrupted');
  const going = await desk();
  const { id } = await going.working('project');
  await going.call('keep_going', { id, on: true });
  const next = await restart(going);
  await next.waits.resumeCut(nobody);
  assert.equal(next.s.conversations.get(id)?.ended, undefined);
});

test('one that ended well, or is at work now, is not touched', async () => {
  const d = await desk();
  const done = await d.working('project');
  d.done(done.id);
  await settled();
  const next = await restart(d);
  const working = await next.working('project');
  await next.waits.resumeCut(nobody);
  assert.equal(next.s.conversations.get(done.id), undefined, 'nor even read');
  assert.equal(next.s.conversations.get(working.id)?.ended, undefined);
});

test('whatever happened to it in the wait keeps Faber out of it', async () => {
  const cases: [string, (d: Desk, id: string) => unknown][] = [
    ['stopped', (d, id) => d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true))],
    ['archived', (d, id) => d.s.conversations.edit(id, 'conversations', (c) => void (c.archivedAt = 1))],
    ['compacting', (d, id) => d.s.conversations.edit(id, 'sessions', (c) => void (c.compacting = true))],
    ['a new message in the queue', (d, id) => d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'q', text: 'Mine', at: 1, choice: { vendor: 'auto' }, held: true } as QueuedTurn]))],
    ['the person continued it', (d, id) => d.call('continue_closed', { id, turnId: d.lastOf(id).id })],
    ['too many', (d, id) => { for (let n = 0; n < CONTINUES; n += 1) d.waits.closed.count(id); }],
    ['Faber closes', (d) => d.engine.stop()],
  ];
  for (const [name, make] of cases) {
    const { d, id } = await cut();
    await d.waits.resumeCut(nobody);
    await make(d, id);
    d.clock.tick(RESUME_WAIT);
    for (let n = 0; n < 4; n += 1) await settled();
    assert.ok(!wakes(d, id).includes('wake.resumed'), name);
    assert.ok(!d.s.conversations.get(id)?.queued?.some((q) => q.wake), `${name}: nor in the queue`);
  }
});

test('a saved return in the queue is the only continuation, and one cut while it resumed waits', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'wait-1-2', text: 'Look.', choice: { vendor: 'auto' }, at: 1, wake: { why: 'wake.wait' } } as QueuedTurn]));
  const next = await restart(d);
  assert.deepEqual(await goes(next, id), ['wake.wait']);
  assert.equal(next.s.conversations.get(id)?.messages.at(-2)?.id, 'wait-1-2');
  assert.deepEqual(next.s.conversations.get(id)?.queued ?? [], []);
});

for (const how of ['killed', 'closed'] as const) {
  test(`a saved return that waited behind a question stays for the person once Faber was ${how}, whatever they write next`, async () => {
    const d = await desk();
    const { id } = await d.working('project');
    await d.asks(id, 'r1', 'AskUserQuestion', { questions: [{ question: 'Which one?', header: 'One', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }] });
    assert.deepEqual(d.waiting(id), ['r1']);
    d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'wait-1-2', text: 'Look.', choice: { vendor: 'auto' }, at: 1, wake: { why: 'wake.wait' } } as QueuedTurn]));
    await d.s.conversations.saved(id);
    if (how === 'closed') await d.engine.stop();
    const cutReply = d.lastOf(id).id;
    const next = await desk({ disk: d.disk, start: d.clock.now() });
    assert.deepEqual(await goes(next, id), []);
    await next.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text: 'Never mind, what time is it?', images: [], files: [], choice: { vendor: 'claude' } } as never);
    await settled();
    next.done(id);
    for (let n = 0; n < 6; n += 1) await settled();
    assert.deepEqual(next.s.conversations.get(id)?.queued?.map((q) => [q.id, q.wake?.waitRestart]), [['wait-1-2', { needsSend: { after: cutReply } }]]);
    assert.equal(next.s.turns.current(id), undefined);
    await next.call('send_queued', { id, turnId: 'wait-1-2', cut: false });
    await settled();
    assert.equal(next.s.conversations.get(id)?.messages.at(-2)?.id, 'wait-1-2');
  });
}

test('one that cannot be read, or refuses its turn, keeps nobody else from going on', async () => {
  const d = await desk();
  const [bad, good] = [await d.working('project'), await d.working('project')];
  const next = await restart(d);
  const { open } = next.s.conversations;
  (next.s.conversations as { open: typeof open }).open = (id) => (id === bad.id ? Promise.reject(new Error('unreadable')) : open(id));
  assert.deepEqual(await goes(next, good.id), ['wake.resumed']);
  assert.ok((next.lastOf(good.id) as Message).status === 'streaming');
  const paused = await cut();
  await paused.d.s.store.projects.change((all) => all.map((p) => ({ ...p, paused: true })));
  assert.deepEqual(await goes(paused.d, paused.id), []);
  assert.equal(paused.d.waits.closed.spent(paused.id), false);
});

test('at start each cut conversation goes on by one way only, and the list shows the cut at once', async () => {
  const d = await desk();
  const ids: string[] = [];
  for (let n = 0; n < 3; n += 1) ids.push((await d.working('project')).id);
  const [plain, updated, leader] = ids as [string, string, string];
  for (const id of ids) await d.s.conversations.saved(id);
  const files = new Map<string, unknown>([['resume-after-update.json', [[updated, d.lastOf(updated).id]]]]);
  const next = await desk({ disk: d.disk, files, start: d.clock.now() });
  const teams = new Map([[leader, ['member']]]);
  Object.assign(next.s.siblings, { quietTeams: () => teams });
  await resumeAtStart(next.s, installGate(next.s, async () => null));
  assert.deepEqual([plain, leader].map((id) => next.s.conversations.get(id)?.ended?.kind), ['interrupted', 'interrupted']);
  next.clock.tick(120_000);
  for (let n = 0; n < 6; n += 1) await settled();
  assert.deepEqual(ids.map((id) => wakes(next, id)), [['wake.resumed'], ['wake.updated'], ['wake.closed']]);
});

test('a list or a part that fails never keeps Faber from opening, nor the rest from going on', async () => {
  const { d, id } = await cut();
  await resumeAtStart(d.s, { resumeAfterUpdate: async () => Promise.reject(new Error('disk')) });
  assert.equal(d.s.conversations.get(id)?.ended?.kind, 'interrupted');
  d.waits.resumeCut = () => {
    throw new Error('broken');
  };
  await resumeAtStart(d.s, { resumeAfterUpdate: async () => [] });
  assert.ok(d.logged.some((line) => line.startsWith('the work closing Faber cut')));
});

test('a request closed before any CLI read it goes on with its words, its file and its picture', async () => {
  const d = await desk();
  let reached = false;
  Object.assign(d.s.sessions, { start: () => ((reached = true), new Promise(() => {})) });
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
  const picture = { mediaType: 'image/png', base64: 'AAAA' };
  void d.s.turns.send({ conversationId: id, area: 'chat', text: 'PAINT THE GATE RED', images: [picture], files: [{ name: 'plan.pdf', base64: 'JVBERg==' }], choice: { vendor: 'claude' } }).catch(() => {});
  await until(() => reached);
  const next = await restart(d);
  await resumeAtStart(next.s, installGate(next.s, async () => null));
  next.clock.tick(120_000);
  const sent = () => next.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn] : []));
  await until(() => sent().length > 0);
  const [turn] = sent();
  assert.deepEqual(turn?.images, [picture]);
  assert.match(turn?.text ?? '', /PAINT THE GATE RED\n\[attached file: attachments\/[^\]]+\.pdf\]\n\[1 image\(s\) sent here are attached to this message\]/);
});

test('a picture goes by itself only to where it was meant: this PC or an account', () => {
  const picture = { mediaType: 'image/png', base64: 'AAAA' };
  const said = (vendor: Vendor): Message[] => [{ ...newMessage('q', 'user', 'Look', 1), images: [picture] }, { ...newMessage('a', 'assistant', '', 2), vendor, status: 'stopped' }];
  const never = (): boolean => false;
  for (const [from, to, goes] of [['local', 'claude', false], ['claude', 'local', false], ['local', 'local', true], ['claude', 'codex', true]] as const) {
    assert.equal(missedPictures(said(from), to, never).length, goes ? 1 : 0, `${from} to ${to}`);
    assert.ok(withMissed(said(from), 'Go on', to, never, String).includes(goes ? 'attached to this message' : 'not included'), `${from} to ${to}`);
  }
});
