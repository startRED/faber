// A reply that waits for its own background command, and the list of those commands. Ported from the tests of
// `engine/src/engine/command_wait.rs` and of the commands' part of `engine.rs`.
//
// Left out: what a replaced or retired session does with its process (`…a_changed_cli`, `the_exiting_command_driver…`,
// `…at_retirement`: sessions), and the state the list shows (core's own tests).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { sessionFrom, type Delivery, type Session } from '../../../src/contract/driver.ts';
import { CEILING, closes, COMMAND_LIMIT, serves } from '../../../src/engine/command_wait.ts';
import type { BackgroundList, Conversation, ToolUse, Vendor, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('command-wait');
let desks = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), ...more });
const quiet: Session = sessionFrom(() => {});

const box = (outcome: WrapUp['outcome'], notDone = ''): WrapUp => ({ recap: 'So far.', ...(outcome ? { outcome } : {}), done: outcome === 'done', summary: { did: 'd', result: 'r', notDone, verified: 'v' } }) as WrapUp;
/** It said that the review comes after the render. */
const LEFT = box('needsYou', 'The review of the render.');
interface Bed {
  readonly d: Desk;
  readonly id: string;
  start(command: string, native?: string): void;
  end(native?: string): void;
}
/** A project turn that starts a command and ends while it runs. */
const ended = async (command = 'hyperframes render .', wrapUp: WrapUp | null = LEFT, { vendor = 'claude' as Vendor, more = {} as Partial<Conversation>, tools = [] as ToolUse[], d = undefined as Desk | undefined } = {}): Promise<Bed> => {
  const on = d ?? (await desk({ vendor }));
  const { id, turn } = await on.working('project', more);
  const start = (line: string, native = 'render'): void => on.background.heard(id, turn.sid, vendor, quiet, { kind: 'start', id: native, command: line, stoppable: true, turnEnded: false });
  if (command) start(command);
  on.says(id, { type: 'text', text: 'It runs now.' });
  on.s.conversations.message(id, turn.reply, (m) => {
    if (wrapUp) m.wrapUp = wrapUp;
    if (tools.length) m.tools = tools;
  });
  on.done(id);
  await settled();
  return { d: on, id, start, end: (native = 'render') => on.background.heard(id, turn.sid, vendor, quiet, { kind: 'end', id: native, state: 'done' }) };
};
const passes = async (d: Desk, secs: number): Promise<void> => {
  d.clock.tick(secs * 1000);
  await settled();
};
const row = (d: Desk, id: string) => d.s.turns.running().items.find((item) => item.conversationId === id);
const waits = (d: Desk, id: string): boolean => d.s.waits.waitingCommand(id) !== null;
const wakes = (d: Desk, id: string): number => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.wake?.why === 'wake.commandDone').length;

test('a server never ends by itself, and a box with nothing left is the person’s', () => {
  for (const line of ['npm run dev', 'python -m http.server 8000', 'npx vite', 'cd shop && node server.js', 'cargo watch', 'node C:\\shop\\server.mjs']) assert.ok(serves(line), line);
  for (const line of ['cd my-server && cargo test', 'npm run build', 'npx vite build', 'hyperframes render .']) assert.ok(!serves(line), line);
  assert.deepEqual([box('done'), box('needsYou', ' '), box('blocked', 'All of it'), LEFT, box('done', 'The review')].map(closes), [true, true, true, false, false]);
});

test('a command of a helper is on the list of the conversation that called it, apart from the session with the same number', async () => {
  const { d, id } = await ended();
  const { helper } = d.background;
  const start = { kind: 'start', id: 'render', command: 'npm test', stoppable: false, turnEnded: false } as const;
  assert.equal(helper.heard(id, 1, 'codex', quiet, start), true);
  assert.equal(helper.heard(id, 1, 'codex', quiet, start), false, 'said twice');
  assert.deepEqual(d.background.list().items.map((row) => [row.command, row.vendor, row.state]), [['hyperframes render .', 'claude', 'running'], ['npm test', 'codex', 'running']]);
  assert.equal(row(d, id)?.background?.commands, 2);
  helper.heard(id, 1, 'codex', quiet, { kind: 'end', id: 'render', state: 'done' });
  helper.turnOver(id, 1);
  assert.deepEqual([helper.running(1), d.background.list().items.map((row) => row.command)], [false, ['hyperframes render .']]);
  helper.heard(id, 1, 'codex', quiet, { ...start, id: 'other' });
  helper.exited(id, 1);
  assert.equal(d.background.list().items.length, 1);
});

test('a turn that ends while its render runs waits for it, not for the person', async () => {
  const { d, id } = await ended();
  const item = row(d, id);
  assert.deepEqual([item?.state, item?.keepWait?.why, item?.background?.commands, item?.background?.label], ['working', 'command', 1, 'hyperframes render .']);
  assert.deepEqual(Object.keys(item?.background ?? {}).sort(), ['agents', 'commands', 'label', 'since'], 'what only the engine reads stays in it');
  assert.equal(d.around.reports.length, 1, 'only what every end of a turn says');
  await passes(d, 3600);
  assert.ok(waits(d, id), 'an hour later it still waits');
});

test('only what is worth waiting for holds a reply', async () => {
  const cases: [string, WrapUp | null, boolean][] = [
    ['npm run dev', LEFT, false],
    ['cd my-server && cargo test', LEFT, true],
    ['npm run dev', null, false],
    ['hyperframes render .', null, false],
    ['cargo test', null, true],
    ['npm run build', null, true],
    ['hyperframes render .', LEFT, true],
    ['hyperframes render .', box('done'), false],
    ['hyperframes render .', box('done', 'The review'), true],
    ['hyperframes render .', box('needsYou'), false],
  ];
  for (const [command, wrapUp, held] of cases) {
    const { d, id } = await ended(command, wrapUp);
    assert.equal(waits(d, id), held, `${command} ${wrapUp?.outcome}`);
  }
});

test('work left with no box at all waits for any command but a server', async () => {
  const edit = { id: 'e', name: 'Write', input: { file_path: 'a.ts', content: 'a' }, ok: true } as ToolUse;
  for (const [command, held] of [['for x in a b; do node prove.mjs $x; done', true], ['npm run dev', false]] as const) {
    const { d, id } = await ended(command, null, { tools: [edit] });
    assert.equal(waits(d, id), held, command);
  }
});

test('the CLI that wakes its agent itself gets two minutes; for one that does not, Faber sends the turn', async () => {
  for (const [vendor, secs] of [['claude', 120], ['codex', 2]] as const) {
    const { d, id, end } = await ended(undefined, LEFT, { vendor });
    end();
    await passes(d, secs - 1);
    assert.equal(wakes(d, id), 0);
    await passes(d, 1);
    assert.equal(wakes(d, id), 1, vendor);
    assert.ok(d.s.conversations.get(id)?.messages.at(-2)?.text.includes('command_results'));
    await passes(d, 600);
    assert.equal(wakes(d, id), 1);
  }
});

test('a late command takes the fallback off, and its own end gets a fallback of its own', async () => {
  const { d, id, start, end } = await ended();
  end();
  await passes(d, 100);
  start('render the final scene', 'late');
  await passes(d, 100);
  assert.equal(wakes(d, id), 0, 'the old timer cannot use up the latest grace');
  end('late');
  await passes(d, 119);
  assert.equal(wakes(d, id), 0);
  await passes(d, 1);
  assert.equal(wakes(d, id), 1);
});

test('a late start never extends the limit of the reply', async () => {
  const { d, id, start, end } = await ended();
  await passes(d, COMMAND_LIMIT - 10);
  end();
  await passes(d, 10);
  assert.ok(waits(d, id), 'the command finished in time, so its turn still goes');
  start('render the final scene', 'late');
  assert.ok(!waits(d, id));
  await passes(d, 600);
  assert.equal(wakes(d, id), 0);
});

test('the ceiling ends the wait in words, and leaves the command running', async () => {
  const { d, id } = await ended();
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.note = 'note.historyResent'));
  await passes(d, COMMAND_LIMIT);
  assert.ok(!waits(d, id));
  assert.equal(d.lastOf(id).note, `note.historyResent ${CEILING}`);
  assert.ok(d.waits.ceiled(id));
  assert.equal(d.background.work(id)?.commands, 1);
  assert.equal(d.commands.filter(({ command }) => command.kind === 'close').length, 0);
});

test('a server left on does not keep the wait for a check from ending, and another does not put it back', async () => {
  const { d, id, start, end } = await ended(undefined, LEFT, { vendor: 'codex' });
  start('npm run dev', 'site');
  end();
  start('npm run preview', 'site-2');
  await passes(d, 2);
  assert.equal(wakes(d, id), 1);
});

test('a reply waits for a helper agent alone, which has no command row', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project');
  d.background.writers(id, turn.sid, ['task:helper', 'main']);
  d.done(id);
  await settled();
  assert.deepEqual([row(d, id)?.background?.commands, row(d, id)?.background?.agents], [0, 1]);
  d.background.writers(id, turn.sid, ['main']);
  await passes(d, 120);
  assert.equal(wakes(d, id), 1);
});

test('a task a command row accounts for is not one more agent', async () => {
  const { d, id } = await ended();
  d.background.writers(id, 1, ['task:render', 'task:helper']);
  assert.deepEqual([d.background.work(id)?.commands, d.background.work(id)?.agents], [1, 1]);
});

test('Stop, a decision left open, a new turn and a deletion each end the wait', async () => {
  for (const how of ['stop', 'card', 'turn', 'gone']) {
    const { d, id, end } = await ended();
    if (how === 'stop') await d.call('interrupt', { id });
    if (how === 'card') d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.permissions = [{ requestId: 'p', tool: 'ExitPlanMode', input: {} }]));
    if (how === 'turn') await d.s.turns.sendByItself(id, 'Another thing.', { why: 'wake.asked' });
    if (how === 'gone') await d.call('remove', { id });
    const count = d.s.conversations.get(id)?.messages.length;
    assert.ok(!waits(d, id), how);
    end();
    await passes(d, COMMAND_LIMIT + 200);
    assert.equal(wakes(d, id), 0, how);
    if (how === 'stop' || how === 'card') assert.equal(d.disk.get(id)?.messages.length ?? count, count);
  }
});

test('a decision the reply ended with goes before any wait', async () => {
  const d = await desk({ settings: { permissions: 'ask' } });
  const { id, turn } = await d.working('project');
  d.background.heard(id, turn.sid, 'claude', quiet, { kind: 'start', id: 'r', command: 'cargo test', stoppable: true, turnEnded: false });
  d.s.conversations.message(id, turn.reply, (m) => void (m.permissions = [{ requestId: 'p', tool: 'ExitPlanMode', input: {} }]));
  d.s.conversations.message(id, turn.reply, (m) => void (m.status = 'done'));
  d.s.waits.waitForCommand(id, turn.reply);
  assert.ok(!waits(d, id));
});

test('a process that is gone ends its commands without saying how they ended, once', async () => {
  const { d, id, start } = await ended(undefined, LEFT, { vendor: 'codex' });
  d.background.heard(id, 9, 'codex', quiet, { kind: 'start', id: 'other', command: 'render audio', stoppable: false, turnEnded: true });
  start('npm run dev', 'site');
  d.background.exited(id, 1);
  await passes(d, 5);
  assert.equal(wakes(d, id), 0, 'a command of another session still runs');
  d.background.exited(id, 9);
  d.background.exited(id, 9);
  await passes(d, 2);
  assert.equal(wakes(d, id), 1);
  assert.equal(d.background.results(id, null, 1)[0]?.state, null);
});

test('another process may not take the turns of work it would never hear the end of', async () => {
  const open = await ended('cargo test', LEFT);
  assert.ok(open.d.waits.workToLose(open.id));
  await passes(open.d, COMMAND_LIMIT + 1);
  assert.ok(!open.d.waits.workToLose(open.id), 'a hung one is not waited for');
  const left = await ended('hyperframes preview-all', box('done'));
  assert.ok(!left.d.waits.workToLose(left.id), 'one left on after "done" was left on');
  const site = await ended('npm run dev', LEFT);
  assert.ok(!site.d.waits.workToLose(site.id));
});

// ---- The list, and the person's Stop on one command ----

test('a burst is one drawing, and rows that ended leave with the next turn', async () => {
  const { d, id, start, end } = await ended();
  await passes(d, 1);
  const before = d.told.length;
  start('cargo test', 'a');
  start('cargo build', 'b');
  end('a');
  await passes(d, 1);
  const lists = d.told.slice(before).filter((e) => e.type === 'background');
  assert.equal(lists.length, 1);
  assert.equal(((await d.background.handlers.background_commands()) as BackgroundList).items.filter((c) => c.conversationId === id).length, 3);
});

test('Stop on one command says what became of it, and never waits for good', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project');
  const said: { now?: Delivery } = {};
  let cancelled = false;
  const asked: string[] = [];
  const session = sessionFrom((command) => {
    if (command.kind !== 'stopBackground') return;
    asked.push(command.id);
    command.ack.onClosed(() => void (cancelled = true));
    if (said.now) command.ack.send(said.now);
  });
  d.background.heard(id, turn.sid, 'claude', session, { kind: 'start', id: 'native', command: 'cargo test', stoppable: true, turnEnded: false });
  const [first] = (d.background.handlers.background_commands() as BackgroundList).items;
  const stop = (which = first?.id ?? ''): Promise<string> => keyOf(d.background.handlers.stop_background({ id: which }));
  said.now = 'delivered';
  assert.equal(await stop(), 'ok');
  said.now = 'unknown';
  assert.equal(await stop(), 'error.backgroundGone');
  delete said.now;
  const slow = stop();
  await settled();
  d.clock.tick(5000);
  assert.equal(await slow, 'error.backgroundStop');
  assert.equal(cancelled, true);
  assert.equal(await stop('nobody'), 'error.backgroundGone');
  assert.deepEqual(asked, ['native', 'native', 'native']);
});
