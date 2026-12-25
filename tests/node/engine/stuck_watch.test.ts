// A reply that goes silent, and work that seems stuck. Ported from the tests of `engine/src/engine/silence.rs`,
// `engine/src/engine/stuck_watch.rs` and `engine/tests/stuck.rs`.
//
// Left out: what the end of a silenced reply says and what its queue does (`shared_service_recovery…`, `startup_timeout…`,
// `faber_stopping…`: lane turn, which asks `silenced` and `saidOf`), the recordings of whole turns
// (`r161_no_recorded_subagent…`: lane turn, once it wires this), and the facts of an ended call (turns).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { QuietSearchInterrupt } from '../../../src/contract/driver.ts';
import type { TurnRef } from '../../../src/contract/state.ts';
import { QUIET, QUIET_COMMAND } from '../../../src/core/stuck.ts';
import { BOUND, saidOf, type TurnHooks } from '../../../src/engine/silence.ts';
import { turnsWith } from '../../../src/engine/turns.ts';
import { asksAbout, turnWatch } from '../../../src/engine/stuck_watch.ts';
import type { Permission, Stall, StuckSign, ToolUse, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('stuck-watch');
let desks = 0;

interface Bed {
  readonly d: Desk;
  readonly id: string;
  readonly turn: TurnRef;
  readonly watch: ReturnType<typeof turnWatch>;
  /** What the hooks answer: a test changes it. */
  readonly hooks: { open?: string[]; steering: boolean; writers: 'turn' | 'none' | 'unsure' };
  readonly stalls: (Stall | undefined)[];
  readonly searches: QuietSearchInterrupt[];
  stops(): number;
  step(id: string, name: string, input?: unknown, parent?: string): void;
  result(id: string, ok?: boolean): void;
  text(words?: string): void;
  /** Goes on to so many seconds after the start. */
  walk(secs: number): Promise<void>;
  stall(): Stall | undefined;
  sign(call: string): StuckSign | undefined;
}
const bed = async (vendor: Vendor = 'claude', { watch: on = true } = {}): Promise<Bed> => {
  const hooks: Bed['hooks'] = { steering: false, writers: 'unsure' };
  const stalls: (Stall | undefined)[] = [];
  const asked: TurnHooks = {
    openTools: () => hooks.open ?? (reply()?.tools ?? []).filter((t) => t.ok === undefined && t.parent === undefined).map((t) => t.id),
    steering: () => hooks.steering,
    writers: () => hooks.writers,
    stalled: () => void stalls.push(reply()?.stall),
    looked: () => {},
  };
  let watch = undefined as unknown as Bed['watch'];
  // The engine's own turns drive the watch; the test only answers for them.
  const turns = turnsWith((s) => (watch = turnWatch(s, asked)));
  const d: Desk = await openDesk({ folder: join(root, `${(desks += 1)}`), vendor, settings: { permissions: 'ask' }, replaced: { turns } });
  if (on) d.around.automatic.add('watch');
  const { id, turn } = await d.working('project');
  const start = d.clock.now();
  const searches: QuietSearchInterrupt[] = [];
  const live = d.live.get(id);
  const { session } = live as NonNullable<typeof live>;
  if (live) d.live.set(id, { ...live, session: { ...session, interruptQuietSearch: (search) => void searches.push(search) } });
  const reply = () => d.s.conversations.get(id)?.messages.find((m) => m.id === turn.reply);
  return {
    d, id, turn, watch, hooks, stalls, searches,
    stops: () => d.commands.filter(({ command }) => command.kind === 'interrupt').length,
    step(call, name, input = {}, parent) {
      d.says(id, { type: 'tool', id: call, name, input, ...(parent === undefined ? {} : { parent }) });
    },
    result(call, ok = true) {
      d.says(id, { type: 'toolResult', id: call, ok, declined: false, text: '', parts: [] });
    },
    text(words = 'still here') {
      d.says(id, { type: 'text', text: words });
    },
    async walk(secs) {
      d.clock.tick(start + secs * 1000 - d.clock.now());
      await settled();
    },
    stall: () => reply()?.stall,
    sign: (call) => reply()?.tools?.find((t) => t.id === call)?.sign,
  };
};
const row = (b: Bed) => b.d.s.turns.running().items.find((item) => item.conversationId === b.id);

// ---- Silence ----

test('no word for a quarter of an hour interrupts the reply once, and it may still finish', async () => {
  const b = await bed();
  await b.walk(BOUND - 1);
  assert.equal(b.stops(), 0);
  assert.deepEqual(b.stall(), { kind: 'quiet', minutes: 14 });
  assert.ok(!b.watch.silenced(b.id, b.turn.reply));
  await b.walk(BOUND + 300);
  assert.equal(b.stops(), 1);
  assert.ok(b.watch.silenced(b.id, b.turn.reply));
  assert.equal(b.d.s.conversations.get(b.id)?.stopped, undefined, 'nobody pressed Stop');
  assert.deepEqual(['error.cli.stopUnconfirmed', 'reason.sharedServiceStopped', 'reason.codexStartupTimeout', 'anything'].map(saidOf), ['reason.silent.unconfirmed', 'reason.sharedServiceStopped', 'reason.codexStartupTimeout', 'reason.silent']);
});

test('any word starts the count again and takes the notice off', async () => {
  const b = await bed();
  await b.walk(BOUND - 1);
  b.text();
  assert.equal(b.stall(), undefined);
  await b.walk(2 * BOUND - 31);
  assert.equal(b.stops(), 0);
  await b.walk(2 * BOUND + 30);
  assert.equal(b.stops(), 1);
});

test('a word of another process counts for nothing', async () => {
  const b = await bed();
  await b.walk(BOUND - 1);
  b.watch.hear(b.id, b.turn.sid + 1);
  await b.walk(BOUND);
  assert.equal(b.stops(), 1);
});

test('a model on this PC gets twice the silence, and its log counts as words', async () => {
  const b = await bed('local');
  await b.walk(BOUND + 60);
  b.watch.localHeard();
  await b.walk(BOUND + 60 + 2 * BOUND - 30);
  assert.equal(b.stops(), 0);
  await b.walk(BOUND + 60 + 2 * BOUND + 30);
  assert.equal(b.stops(), 1);
});

test('with the watch off a silent reply is told, and never stopped', async () => {
  const b = await bed('claude', { watch: false });
  await b.walk(4 * BOUND);
  assert.equal(b.stops(), 0);
  assert.deepEqual(b.stall(), { kind: 'quiet', minutes: 60 });
});

test('a step that runs is never cut, and is told once it says nothing past its limit', async () => {
  const b = await bed();
  b.step('q', 'mcp__db__query');
  await b.walk(QUIET - 1);
  assert.equal(b.stall(), undefined);
  await b.walk(12 * 60);
  assert.deepEqual(b.stall(), { kind: 'quiet', minutes: 12 });
  assert.deepEqual([row(b)?.state, row(b)?.stall?.kind], ['needsYou', 'quiet']);
  await b.walk(10 * BOUND);
  assert.deepEqual([b.stops(), b.stall()?.minutes], [0, 150]);
  b.result('q');
  assert.equal(b.stall(), undefined);

  const c = await bed();
  c.step('b', 'Bash', { command: 'cargo build' });
  c.step('r', 'Read', { file_path: 'a' });
  await c.walk(QUIET + 60);
  assert.equal(c.stall(), undefined, 'a command runs beside it');
  await c.walk(QUIET_COMMAND);
  assert.deepEqual(c.stall(), { kind: 'quiet', minutes: 30 });
});

test('a question, a helper, a compaction, a finished answer and a tool of a steered reply are never silence', async () => {
  const cases: [string, (b: Bed) => void | Promise<void>][] = [
    ['question', (b) => b.d.asks(b.id, 'q', 'Write', { file_path: 'a' })],
    ['subagent', (b) => b.step('a', 'Agent', { prompt: 'look' })],
    ['helper', (b) => void b.d.around.helpers.set(b.id, ['Ana'])],
    ['compaction', (b) => void b.d.s.conversations.edit(b.id, 'sessions', (c) => void (c.compacting = true))],
    ['finished', (b) => void b.d.s.conversations.message(b.id, b.turn.reply, (m) => void (m.finishedAt = 1))],
    ['ended', (b) => void b.d.s.conversations.message(b.id, b.turn.reply, (m) => void (m.status = 'done'))],
    ['steered', (b) => void (b.hooks.open = ['old'])],
  ];
  for (const [name, make] of cases) {
    const b = await bed();
    await make(b);
    await b.walk(3 * BOUND);
    assert.equal(b.stops(), 0, name);
  }
});

test('the count starts when what it waited for ends', async () => {
  const b = await bed();
  b.d.around.helpers.set(b.id, ['Ana']);
  await b.walk(2 * BOUND);
  b.d.around.helpers.delete(b.id);
  await b.walk(3 * BOUND - 30);
  assert.equal(b.stops(), 0);
  await b.walk(3 * BOUND + 30);
  assert.equal(b.stops(), 1);
});

test('a reply that moved to another process, or ended, is not looked at any more', async () => {
  const b = await bed();
  const live = b.d.live.get(b.id);
  if (live) b.d.live.set(b.id, { ...live, sid: 99 });
  await b.walk(3 * BOUND);
  assert.equal(b.stops(), 0);
  const c = await bed();
  c.watch.over(c.id, c.turn.reply);
  await c.walk(3 * BOUND);
  assert.equal(c.stops(), 0);
});

test('a reply that starts again after a cut is counted afresh', async () => {
  const b = await bed();
  await b.walk(BOUND);
  b.watch.listen(b.turn);
  assert.ok(!b.watch.silenced(b.id, b.turn.reply));
  await b.walk(BOUND + 60);
  assert.equal(b.stops(), 1);
});

test('a jump of the clock is not silence', async () => {
  const b = await bed();
  await b.walk(30);
  const now = b.d.clock.now;
  // The PC slept for two hours between two looks.
  Object.assign(b.d.clock, { now: () => now.call(b.d.clock) + 7_200_000 });
  b.d.clock.tick(30_000);
  assert.equal(b.stops(), 0);
  b.d.clock.tick((BOUND - 90) * 1000);
  assert.equal(b.stops(), 0);
  b.d.clock.tick(90_000);
  assert.equal(b.stops(), 1, 'the count goes on from the wake-up');
});

// ---- A hosted search, alone ----

test('a lone search that its CLI counts in its own turn is cut like any silence', async () => {
  const b = await bed('codex');
  b.hooks.writers = 'turn';
  b.step('lookup', 'webSearch', null);
  await b.walk(BOUND - 1);
  assert.deepEqual([b.stops(), b.stall()?.minutes], [0, 14]);
  await b.walk(BOUND + 60);
  assert.equal(b.stops(), 1);
});

test('a lone search of the other CLI is stopped by its driver, which asks again right before', async () => {
  const b = await bed();
  b.hooks.writers = 'none';
  b.step('lookup', 'WebSearch');
  await b.walk(BOUND + 60);
  assert.deepEqual([b.stops(), b.searches.length, b.searches[0]?.tool], [0, 1, 'lookup'], 'one request, and no Stop of the session');
  assert.ok(b.searches[0]?.check('current'));
  assert.ok(!b.watch.silenced(b.id, b.turn.reply));
  assert.ok(b.searches[0]?.check('confirmed'));
  assert.ok(b.watch.silenced(b.id, b.turn.reply));
});

test('a late request never stops a reply that spoke again, or another process', async () => {
  const b = await bed();
  b.hooks.writers = 'none';
  b.step('lookup', 'WebSearch');
  await b.walk(BOUND + 1);
  b.text();
  assert.ok(!b.searches[0]?.check('current'));
  assert.ok(b.searches[0]?.check('deferred'));
  await b.walk(2 * BOUND - 30);
  assert.equal(b.searches.length, 1);
  await b.walk(2 * BOUND + 60);
  assert.equal(b.searches.length, 2);
  const live = b.d.live.get(b.id);
  if (live) b.d.live.set(b.id, { ...live, sid: 99 });
  assert.ok(!b.searches[1]?.check('current'));
  assert.ok(!b.searches[1]?.check('confirmed'));
  assert.ok(!b.watch.silenced(b.id, b.turn.reply));
});

test('an open search does not clear protection for parallel or uncertain work', async () => {
  const cases: [Vendor, Bed['hooks']['writers'], (b: Bed) => void][] = [
    ['claude', 'turn', () => {}], ['claude', 'unsure', () => {}], ['claude', 'none', (b) => b.step('b', 'Bash')], ['claude', 'none', (b) => void (b.hooks.steering = true)],
    ['codex', 'none', () => {}], ['codex', 'unsure', () => {}], ['codex', 'turn', (b) => b.step('b', 'Bash')], ['codex', 'turn', (b) => void (b.hooks.steering = true)],
    ['codex', 'turn', (b) => void b.d.around.work.set(b.id, { commands: 1, agents: 0, label: 'x', since: 0 })],
  ];
  for (const [vendor, writers, make] of cases) {
    const b = await bed(vendor);
    b.hooks.writers = writers;
    make(b);
    b.step('lookup', vendor === 'claude' ? 'WebSearch' : 'webSearch', null);
    await b.walk(3 * BOUND);
    assert.deepEqual([b.stops(), b.searches.length], [0, 0], `${vendor} ${writers}`);
  }
});

// ---- Stuck work ----

test('a question names its step by tool, or by kind and input', () => {
  const step = (name: string, ok?: boolean): ToolUse => ({ id: 's', name, input: 'cargo build', ...(ok === undefined ? {} : { ok }), parent: 'call' }) as ToolUse;
  const ask = (tool: string, input: unknown): Permission => ({ requestId: '0', tool, input }) as Permission;
  assert.ok(asksAbout(ask('command', 'cargo build'), step('commandExecution')));
  assert.ok(asksAbout(ask('Bash', 'cargo build'), step('Bash')));
  assert.ok(!asksAbout(ask('command', 'cargo build'), step('commandExecution', true)), 'a finished step asks nothing');
  assert.ok(!asksAbout(ask('command', 'cargo test'), step('commandExecution')));
  assert.ok(!asksAbout(ask('file', 'cargo build'), step('commandExecution')));
});

test('a subagent that fails, goes quiet or asks shows it on its call, and nothing outlives the reply', async () => {
  const b = await bed();
  b.step('call', 'Agent', { prompt: 'make cargo test pass' });
  const cargo = { command: 'cargo test' };
  for (const n of [1, 2]) {
    b.step(`t${n}`, 'Bash', cargo, 'call');
    b.result(`t${n}`, false);
  }
  assert.equal(b.sign('call'), undefined, 'a failure and its retry are the work going on');
  b.step('t3', 'Bash', cargo, 'call');
  b.result('t3', false);
  assert.equal(b.sign('call'), 'failing');
  assert.deepEqual([row(b)?.state, row(b)?.stuck], ['needsYou', ['call']]);
  b.step('e1', 'Edit', { file_path: 'src/lib.rs', old_string: 'a', new_string: 'b' }, 'call');
  b.result('e1');
  assert.equal(b.sign('call'), undefined);
  assert.equal(row(b)?.state, 'working');
  await b.walk(QUIET + 20);
  assert.equal(b.sign('call'), 'silent', 'with no event at all');
  const install = { command: 'npm install' };
  b.step('t4', 'Bash', install, 'call');
  await b.d.asks(b.id, 'q1', 'Bash', install);
  b.watch.weigh(b.id);
  assert.equal(b.sign('call'), 'waiting');
  await b.walk(4 * QUIET);
  assert.equal(b.sign('call'), 'waiting');
  assert.equal(row(b)?.stuck, undefined);
  b.d.s.conversations.message(b.id, b.turn.reply, (m) => delete m.permissions);
  b.watch.weigh(b.id);
  assert.equal(b.sign('call'), undefined, 'the time it waited counts for nothing');
  b.result('t4');
  b.result('call');
  b.watch.over(b.id, b.turn.reply);
  assert.ok(b.d.lastOf(b.id).tools?.every((t) => t.sign === undefined));
});

test('a subagent that repeats one step is stuck until it does another, also in the background', async () => {
  for (const background of [false, true]) {
    const b = await bed();
    b.step('call', 'Agent', { prompt: 'read', ...(background ? { run_in_background: true } : {}) });
    for (let n = 1; n <= 6; n += 1) {
      b.step(`r${n}`, 'Read', { file_path: 'config.toml' }, 'call');
      b.result(`r${n}`);
    }
    assert.equal(b.sign('call'), 'repeat');
    b.step('g', 'Grep', { pattern: 'port' }, 'call');
    assert.equal(b.sign('call'), undefined);
  }
});

test('a question pauses only the helper that asked it, and all of them when nobody can tell which', async () => {
  const b = await bed();
  b.step('asker', 'Agent', { prompt: 'install' });
  b.step('other', 'Agent', { prompt: 'read' });
  b.step('i1', 'Bash', { command: 'npm install' }, 'asker');
  await b.d.asks(b.id, 'q1', 'Bash', { command: 'npm install' });
  await b.walk(QUIET + 20);
  assert.deepEqual([b.sign('asker'), b.sign('other')], ['waiting', 'silent']);
  assert.deepEqual(row(b)?.stuck, ['other']);

  const c = await bed();
  c.step('a', 'Agent', { prompt: 'x' });
  c.step('b', 'Agent', { prompt: 'y' });
  await c.d.asks(c.id, 'q1', 'WebFetch', { url: 'https://a.example' });
  await c.walk(2 * QUIET);
  assert.deepEqual([c.sign('a'), c.sign('b')], [undefined, undefined]);
});

test('the main agent’s own loops sign the reply, stop nothing, and are told once', async () => {
  const b = await bed();
  for (let n = 1; n <= 3; n += 1) {
    b.step(`t${n}`, 'Bash', { command: 'npm test' });
    b.result(`t${n}`, false);
    assert.equal(b.stall()?.kind, n === 3 ? 'failing' : undefined);
  }
  assert.deepEqual([row(b)?.state, row(b)?.stall?.kind], ['needsYou', 'failing']);
  b.step('e', 'Edit', { file_path: 'a', old_string: 'a', new_string: 'b' });
  b.result('e');
  assert.equal(b.stall(), undefined);
  for (let n = 1; n <= 6; n += 1) {
    b.step(`r${n}`, 'Read', { file_path: 'a' });
    b.result(`r${n}`);
  }
  assert.equal(b.stall()?.kind, 'repeat');
  b.step('g', 'Grep', { pattern: 'x' });
  assert.equal(b.stall(), undefined);
  assert.deepEqual(b.stalls.map((s) => s?.kind), ['failing', 'repeat']);
  assert.equal(b.stops(), 0);
  assert.equal(b.d.lastOf(b.id).status, 'streaming');
});

test('a helper that changed a file changed it for the main agent too', async () => {
  const b = await bed();
  for (const n of [1, 2]) {
    b.step(`t${n}`, 'Bash', { command: 'npm test' });
    b.result(`t${n}`, false);
  }
  b.step('call', 'Agent', { prompt: 'fix it' });
  b.step('e', 'Edit', { file_path: 'a', old_string: 'a', new_string: 'b' }, 'call');
  b.result('e');
  b.result('call');
  b.step('t3', 'Bash', { command: 'npm test' });
  b.result('t3', false);
  assert.equal(b.stall(), undefined);
});
