// When the control of the computer answers, and who may hold it. Ported from the tests of `computer.rs` and those of
// `engine.rs` that stop and revoke it. What the server does with the file is proved by its own Python tests.
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import type { ServerLaunch } from '../../../src/contract/driver.ts';
import type { LiveSession } from '../../../src/contract/ports.ts';
import { computerUse, personsMessage, SERVER } from '../../../src/engine/computer.ts';
import type { Area, Conversation, Message, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('computer');
let desks = 0;
const PID = 4242;
/** A Projects conversation in Full access, whose session holds the server and answers the person's own message. */
const world = async ({ vendor = 'claude', area = 'project' as Area }: { vendor?: Vendor; area?: Area } = {}) => {
  const d = await openDesk({ folder: join(root, `${(desks += 1)}`), vendor, settings: { seeOtherWindows: true } });
  const state = { on: true as boolean | Error };
  const computer = computerUse(d.s, { windowsPid: PID, on: async () => {
    if (state.on instanceof Error) throw state.on;
    return state.on;
  } });
  // `turns` calls it from here.
  Object.assign(d.s.tools, { computer });
  const { id } = await d.working(area);
  const hold = (one = id): void => void d.live.set(one, { ...(d.live.get(one) as LiveSession), given: [{ kind: 'server', name: SERVER, text: 'python.exe' }] });
  hold();
  const mine = (wake?: string): void => d.s.conversations.message(id, d.s.conversations.get(id)?.messages.at(-2)?.id ?? '', (m) => {
    if (wake === undefined) delete m.wake;
    else m.wake = { why: wake };
  }) as unknown as void;
  mine();
  const reply = d.lastOf(id).id;
  const file = join(d.dataDir, 'computer-control', `${id}.json`);
  const set = async (change: object): Promise<void> => {
    const before = d.s.store.settings.now();
    const after = await d.s.store.settings.change((now) => ({ ...now, ...change }));
    d.s.news.say('settings', { before, after });
    await settled();
  };
  return { d, id, computer, state, hold, mine, reply, file, set, said: () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> };
};
const ended = (d: Desk, id: string): boolean => d.s.sessions.live(id) === undefined;

test('only the person’s own message lets it answer', () => {
  const message = (id: string, role: 'user' | 'assistant', wake?: string) => ({ id, role, text: '', at: 0, ...(wake ? { wake: { why: wake } } : {}) }) as Message;
  const persons = (wake: string | undefined, agent: boolean, reply: string): boolean =>
    personsMessage({ messages: [message('u1', 'user'), message('a1', 'assistant'), message('u2', 'user', wake), message('a2', 'assistant')], ...(agent ? { startedBy: 'lead' } : {}) } as unknown as Conversation, reply) !== undefined;
  assert.ok(persons(undefined, false, 'a2'));
  assert.ok(persons('wake.approvedPlan', false, 'a2'));
  for (const wake of ['wake.keepGoing', 'wake.schedule', 'wake.childDone', 'wake.asked', 'wake.resumed', 'wake.closed', 'wake.updated']) assert.ok(!persons(wake, false, 'a2'), wake);
  assert.ok(!persons(undefined, true, 'a1'), 'an agent’s brief');
  assert.ok(persons(undefined, true, 'a2'), 'the person wrote to it later');
  assert.ok(!persons(undefined, false, 'gone'));
});

test('its server starts only in a Full access project with the other windows on, and never on Codex', async () => {
  const { d, id, computer, state, set } = await world();
  const server: ServerLaunch = { name: SERVER, command: 'python.exe', args: ['guard.py'], env: { A: '1' } };
  const launched = computer.launch(id, server, 'claude');
  assert.deepEqual(launched?.env, { A: '1', FABER_PID: '4242', FABER_STATE: join(d.dataDir, 'computer-control', `${id}.json`) });
  assert.equal(computer.launch(id, { ...server, name: 'faber-other' }, 'claude'), undefined, 'nothing else gets that file');
  assert.equal(computer.launch('gone', server, 'claude'), undefined);
  const asked = { vendor: 'claude' as Vendor, area: 'project' as Area, permissions: 'dontAsk' as const, folder: '', request: '', disabled: [], stacks: [], conversation: id };
  assert.deepEqual([await computer.withheld('claude'), await computer.withheld('gemini'), await computer.withheld('codex')], [false, false, true]);
  assert.deepEqual([await computer.why(asked), await computer.why({ ...asked, vendor: 'codex' })], [undefined, 'error.computer.codex']);
  const chat = await d.working('chat');
  assert.equal(computer.launch(chat.id, server, 'claude'), undefined, 'never in Chat');
  await set({ seeOtherWindows: false });
  assert.deepEqual([computer.launch(id, server, 'claude'), await computer.withheld('claude'), await computer.why(asked)], [undefined, true, 'error.computer.windows']);
  for (const other of [{ area: 'chat' as Area }, { permissions: 'ask' as const }]) assert.equal(await computer.why({ ...asked, ...other }), undefined);
  state.on = false;
  assert.equal(await computer.why(asked), undefined, 'the person did not switch it on');
  await set({ seeOtherWindows: true, permissions: 'ask' });
  assert.equal(computer.launch(id, server, 'claude'), undefined, 'a level that asks');
});

test('the file stands for the person’s turn alone', async () => {
  const { d, id, computer, mine, reply, file, said } = await world();
  computer.turn(id, reply, false);
  assert.deepEqual([said().turn, said().joined], [reply, false]);
  assert.ok((said().private as string[]).includes('keepassxc.exe'));
  computer.turn(id, reply, true);
  assert.equal(said().joined, true);
  computer.endTurn(id);
  assert.ok(!existsSync(file));
  mine('wake.keepGoing');
  computer.turn(id, reply, false);
  assert.ok(!existsSync(file), 'a turn of Faber’s own');
  mine();
  computer.turn(id, reply, false);
  mine('wake.resumed');
  computer.turn(id, reply, false);
  assert.ok(!existsSync(file), 'the next turn takes the file of the one before away');
  mine();
  computer.turn(id, reply, false);
  d.s.news.say('sessionEnded', { conversation: id, sid: 1, vendor: 'claude' });
  assert.ok(!existsSync(file), 'its process went');
  computer.turn(id, reply, false);
  d.done(id);
  await settled();
  assert.ok(!existsSync(file), 'the end of the turn');
  d.live.set(id, { ...(d.live.get(id) as LiveSession), given: [] });
  computer.turn(id, reply, false);
  assert.ok(!existsSync(file), 'a session without the server gets no file');
});

test('a file of an old turn that a server still holds is emptied as Faber starts, and the tools are built all the same', async () => {
  const { d, id, file, computer, reply } = await world();
  computer.turn(id, reply, false);
  const other = join(d.dataDir, 'computer-control', 'other.json');
  writeFileSync(other, '{"turn":"old"}');
  const remove = fs.rmSync;
  const held = mock.method(fs, 'rmSync', (path: string, options: object) => {
    if (path !== other) throw Object.assign(new Error('held'), { code: 'EPERM' });
    remove(path, options);
  });
  syncBuiltinESMExports();
  try {
    computerUse(d.s, { windowsPid: PID, on: async () => true });
  } finally {
    held.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual([readFileSync(file, 'utf8'), existsSync(other)], ['{}', false]);
});

test('what was switched off for the project reaches neither a start nor a turn of a session that has it', async () => {
  const { d, id, computer, reply, file } = await world();
  const server: ServerLaunch = { name: SERVER, command: 'python.exe', args: [], env: {} };
  // With no news yet: the start or the turn was already under way.
  await d.s.projects.edit('p', (p) => ({ ...p, disabledMcpServers: [SERVER] }));
  assert.equal(computer.launch(id, server, 'claude'), undefined);
  computer.turn(id, reply, false);
  assert.ok(!existsSync(file));
});

test('nobody may be there for a message of the command line, nor for one Faber goes on with after a limit', async () => {
  const line = await world();
  line.computer.unattended(line.id, line.d.s.conversations.get(line.id)?.messages.at(-2)?.id);
  line.computer.turn(line.id, line.reply, false);
  assert.ok(!existsSync(line.file));
  const limit = await world();
  limit.computer.turn(limit.id, limit.reply, false);
  limit.computer.unattended(limit.id);
  limit.computer.turn(limit.id, limit.reply, false);
  assert.ok(!existsSync(limit.file));
});

test('a session that may no longer hold it ends at once, its reply too', async () => {
  const cases: [string, (w: Awaited<ReturnType<typeof world>>) => unknown][] = [
    ['the setting', (w) => w.set({ seeOtherWindows: false })],
    ['the project’s switch', async ({ d }) => {
      await d.s.projects.edit('p', (p) => ({ ...p, disabledMcpServers: [SERVER] }));
      d.s.news.say('projects', { project: 'p' });
    }],
    ['the catalog’s switch', ({ computer, state }) => { state.on = false; computer.revoke(); }],
    ['a catalog that cannot be read', ({ computer, state }) => { state.on = new Error('disk'); computer.revoke(); }],
    ['a level that asks', ({ d, id, computer }) => { d.live.set(id, { ...(d.live.get(id) as LiveSession), permissions: 'ask' }); computer.revoke(); }],
    ['its files are about to move', ({ computer }) => computer.endAll()],
    ['Stop', ({ computer, id }) => computer.endSession(id)],
  ];
  for (const [name, make] of cases) {
    const w = await world();
    const other = await w.d.working('project');
    w.computer.turn(w.id, w.reply, false);
    assert.ok(existsSync(w.file), name);
    await make(w);
    await settled();
    assert.deepEqual([ended(w.d, w.id), existsSync(w.file), w.d.s.turns.current(w.id)], [true, false, undefined], name);
    assert.ok(!ended(w.d, other.id), `${name}: one without it goes on`);
  }
  const kept = await world();
  kept.computer.revoke();
  await settled();
  assert.ok(!ended(kept.d, kept.id));
  const resting = await world();
  resting.d.done(resting.id);
  await settled();
  resting.computer.endSession(resting.id);
  assert.ok(ended(resting.d, resting.id), 'with no reply its process goes too');
});

test('a running reply takes a changed list of programs at once', async () => {
  const w = await world();
  w.computer.turn(w.id, w.reply, true);
  await w.set({ programsOutOfReach: ['bank.exe'] });
  assert.deepEqual([w.said().private, w.said().joined, w.said().turn], [['bank.exe'], true, w.reply]);
});

test('what a crash left lets nothing through', async () => {
  const w = await world();
  mkdirSync(join(w.d.dataDir, 'computer-control'), { recursive: true });
  writeFileSync(w.file, '{"turn":"a","private":[]}');
  computerUse(w.d.s, { windowsPid: PID, on: async () => true });
  assert.ok(!existsSync(w.file));
});

test('a file that cannot be written leaves the server refusing', async () => {
  const w = await world();
  writeFileSync(join(w.d.dataDir, 'computer-control'), 'a file where the folder goes');
  w.computer.turn(w.id, w.reply, false);
  assert.ok(!existsSync(w.file));
});

test('a turn and a start ask the whole rule themselves, also when nothing ended the session yet', async () => {
  const { d, id, computer, reply, file } = await world();
  const server: ServerLaunch = { name: SERVER, command: 'python.exe', args: [], env: {} };
  const may = (): [boolean, boolean] => {
    computer.turn(id, reply, false);
    return [existsSync(file), computer.launch(id, server, 'claude') !== undefined];
  };
  assert.deepEqual(may(), [true, true]);
  assert.equal(computer.launch(id, server, 'codex'), undefined);
  // No news is said here: only the rule itself can refuse.
  const off = (disabledMcpServers: string[]) => d.s.store.projects.change((all) => all.map((p) => ({ ...p, disabledMcpServers })));
  await off([SERVER]);
  assert.deepEqual(may(), [false, false], 'the project switched it off');
  await off([]);
  await d.s.store.settings.change((now) => ({ ...now, seeOtherWindows: false }));
  assert.deepEqual(may(), [false, false], 'the other windows are not to be seen');
  await d.s.store.settings.change((now) => ({ ...now, seeOtherWindows: true }));
  assert.deepEqual(may(), [true, true]);
  d.live.set(id, { ...(d.live.get(id) as LiveSession), permissions: 'ask' });
  computer.turn(id, reply, false);
  assert.ok(!existsSync(file), 'a session that asks');
});
