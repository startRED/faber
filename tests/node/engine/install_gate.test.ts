// What an install of Faber holds, and how the work it cut goes on. From `engine/src/engine/install_gate.rs`.
// Left out: `t515a_…snapshots_keep_accepted_queue…` (the queue's own saves: lane turn).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { installGate, installHold, RESUME_WAIT } from '../../../src/engine/install_gate.ts';
import type { Message, QueuedTurn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('install-gate');
let desks = 0;
const desk = (more: Partial<DeskOptions> = {}) => openDesk({ folder: join(root, String((desks += 1))), ...more });
const queued = (id: string, wake?: QueuedTurn['wake']): QueuedTurn => ({ id, text: 'next', choice: { vendor: 'claude' }, at: 1, ...(wake ? { wake } : {}) });
const FILE = 'resume-after-update.json';
const none = async (): Promise<null> => null;

test('an install nobody asked for waits for all work, the restart of the person does not, and one goes at a time', async () => {
  const d = await desk();
  const gate = installGate(d.s, none);
  const held: boolean[] = [];
  d.s.news.on('held', ({ on }) => void held.push(on));
  const holds = installHold(d.s);
  const open = gate.admit();
  assert.equal(holds(), true, 'whoever starts work hears it');
  assert.throws(() => gate.admit(), /activeOperations/);
  assert.throws(() => gate.admitStopping(), /activeOperations/);
  open();
  assert.equal(holds(), false);
  open();
  assert.deepEqual(held, [true, false]);
  const { id } = await d.working();
  assert.throws(() => gate.admit(), /activeOperations/);
  gate.admitStopping()();
  d.done(id);
  gate.admit()();
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [queued('q')]));
  assert.throws(() => gate.admit(), /activeOperations/, 'a message waits');
});

test('an install nobody asked for waits for the check of a goal, and for a conversation that goes on by itself', async () => {
  const d = await desk();
  const gate = installGate(d.s, none);
  d.around.checkingGoal = true;
  assert.throws(() => gate.admit(), /activeOperations/);
  gate.admitStopping()();
  d.around.checkingGoal = false;
  const { id } = d.s.conversations.create({ area: 'chat', keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 0, switches: 0, answered: 0 } });
  assert.throws(() => gate.admit(), /activeOperations/);
  d.s.conversations.edit(id, 'waits', (c) => delete c.keepGoing);
  gate.admit()();
});

test('an install nobody asked for waits for what runs in a terminal, for the app of a project and for a command an AI left', async () => {
  const runs = { terminal: false, app: false, command: false };
  const d = await desk({ world: { terminals: { holds: () => false, endOf: () => {}, working: () => runs.terminal }, apps: { active: () => false, end: async () => {}, running: () => runs.app } } });
  Object.assign(d.s.sessions, { leftRunning: () => runs.command });
  const gate = installGate(d.s, none);
  for (const what of ['terminal', 'app', 'command'] as const) {
    runs[what] = true;
    assert.throws(() => gate.admit(), /activeOperations/, what);
    gate.admitStopping()();
    runs[what] = false;
    gate.admit()();
  }
});

test('the restart notes what it cuts, each goes on once, and Keep going is left to itself', async () => {
  const d = await desk();
  const gate = installGate(d.s, none);
  const cut = await d.working();
  const other = await d.working('chat', { keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 0, switches: 0, answered: 0 } });
  const waits = d.s.conversations.create({ area: 'chat' });
  d.s.conversations.edit(waits.id, 'turns', (c) => void (c.queued = [queued('w', { why: 'wake.wait', waitRestart: { needsSend: { after: 'x' } } })]));
  await gate.noteResume();
  assert.deepEqual(d.files.get(FILE), [[cut.id, cut.turn.reply]]);
  await Promise.all([cut.id, other.id].map((id) => d.s.conversations.saved(id)));

  const next = await desk({ disk: d.disk, files: d.files });
  const again = installGate(next.s, none);
  await again.resumeAfterUpdate();
  assert.deepEqual(next.files.get(FILE), [], 'read once, so a crash after it never repeats it');
  next.clock.tick(RESUME_WAIT - 1);
  await settled();
  assert.equal(next.commands.length, 0);
  next.clock.tick(1);
  await settled();
  const wakes = (id: string) => next.s.conversations.get(id)?.messages.map((m) => m.wake?.why).filter((why) => why);
  assert.deepEqual([wakes(cut.id), wakes(other.id)], [['wake.asked', 'wake.updated'], ['wake.asked', 'wake.keepGoing']]);
  await again.resumeAfterUpdate();
  next.clock.tick(RESUME_WAIT);
  await settled();
  assert.deepEqual(wakes(cut.id), ['wake.asked', 'wake.updated']);
});

test('a conversation taken up again meanwhile, or whose saved wait goes out instead, is left alone', async () => {
  const d = await desk();
  const { id } = await d.working();
  await d.s.conversations.saved(id);
  for (const [last, wait] of [['a newer message', none], [d.lastOf(id).id, async () => true], [d.lastOf(id).id, async () => false]] as const) {
    const next = await desk({ disk: structuredClone(d.disk), files: new Map([[FILE, [[id, last]]]]) });
    await installGate(next.s, wait).resumeAfterUpdate();
    next.clock.tick(RESUME_WAIT);
    await settled();
    assert.equal(next.commands.length, 0);
  }
});

test('a list that cannot be read, or that has other things in it, resumes nothing', async () => {
  for (const kept of ['text', { a: 1 }, [['one']], [[1, 2]]]) {
    const d = await desk({ files: new Map<string, unknown>([[FILE, kept]]) });
    await installGate(d.s, none).resumeAfterUpdate();
    d.clock.tick(RESUME_WAIT);
    await settled();
    assert.equal(d.commands.length, 0);
  }
});

test('tools at work and work that waits for memory hold an install back, and only tools the restart of the person', async () => {
  const d = await desk();
  const gate = installGate(d.s, none);
  const [tools, memory] = [{ busy: false }, { waits: false }];
  Object.assign(d.s.tools, { busy: () => tools.busy });
  Object.assign(d.s.sessions, { workWaits: () => memory.waits });
  gate.admit()();
  memory.waits = true;
  assert.throws(() => gate.admit(), /activeOperations/);
  gate.admitStopping()();
  memory.waits = false;
  tools.busy = true;
  assert.throws(() => gate.admit(), /activeOperations/);
  assert.throws(() => gate.admitStopping(), /activeOperations/, 'one cut in the middle is half a program');
});

test('a message that comes while the saved wait is looked at keeps the update out of the conversation', async () => {
  const d = await desk();
  const { id } = await d.working();
  await d.s.conversations.saved(id);
  const next = await desk({ disk: d.disk, files: new Map([[FILE, [[id, d.lastOf(id).id]]]]) });
  const wait = async (one: string): Promise<null> => {
    next.s.conversations.append(one, [{ id: 'mine', role: 'user', text: 'Leave it.', at: 1 } as Message]);
    return null;
  };
  await installGate(next.s, wait).resumeAfterUpdate();
  next.clock.tick(RESUME_WAIT);
  await settled();
  assert.equal(next.s.conversations.get(id)?.messages.at(-1)?.id, 'mine');
});
