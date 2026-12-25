// A compaction through the real `turns`, `sessions` and `waits`, over a driver that only listens. Ported from
// `engine/tests/compact.rs`, whose recorded wire is proved with the drivers.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { type EngineEvent, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { type Compaction, contextOf } from '../../../src/engine/compact.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import type { Vendor, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('compact-turn');
let desks = 0;
const world = async (vendor: Vendor = 'claude') => {
  const folder = join(root, `${(desks += 1)}`);
  const lines: string[] = [];
  const opens: SessionOpen[] = [];
  let sink: (event: EngineEvent) => void = () => {};
  const driver = {
    probe: async () => {}, runs: (mode: string) => mode, close: async () => {},
    open(start: SessionOpen) {
      opens.push(start);
      sink = start.sink;
      return sessionFrom((c) => void lines.push(c.kind === 'send' || c.kind === 'steer' ? c.turn.text : `<${c.kind}>`));
    },
  };
  const delivery = async () => ({ servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: false }, release: () => {} });
  const d = await openDesk({ folder, vendor, replaced: { sessions: (s) => sessions(Object.assign(s, { drivers: { [vendor]: driver, claude: driver } as unknown as Services['drivers'] })), tools: () => ({ port: { busy: () => false, tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery, servers: () => {} } as never }) } });
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor, model: 'claude-sonnet-5-6' } });
  const say = async (event: EngineEvent): Promise<void> => {
    sink(event);
    await settled();
  };
  const ends = (ok = true): Promise<void> => say({ type: 'done', ok, reason: ok ? '' : 'interrupted', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
  const send = async (text: string): Promise<unknown> => {
    const done = await keyOf(d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor, model: 'claude-sonnet-5-6' } } as never));
    await settled();
    return done;
  };
  assert.equal(await send('Fix the login page, then the rest of the list'), 'ok');
  await say({ type: 'started', sessionId: 'one', model: 'claude-sonnet-5-6' });
  await say({ type: 'text', text: 'Working.' });
  return { d, id, lines, opens, say, ends, send, context: contextOf(d.s) as Compaction, conversation: () => d.s.conversations.get(id) };
};
const PIN = 'Your context was just compacted.';

test('the agent compacts itself when its turn ends, and the person’s waiting message goes before its own next', async () => {
  const w = await world();
  const next = 'Finish the docs page.';
  w.context.plan(w.id, next);
  assert.deepEqual(w.lines.length, 1, 'the turn is not cut');
  await w.ends();
  assert.equal(w.lines[1], '<compact>');
  assert.equal(w.d.s.turns.running().items.find((i) => i.conversationId === w.id)?.state, 'working');
  assert.equal(await w.send('Also the footer'), 'ok');
  assert.equal(w.lines.length, 2, 'nothing goes out before it ended');
  await w.say({ type: 'compacted', after: 1166 });
  await w.ends();
  assert.ok(w.lines[2]?.startsWith(PIN) && w.lines[2].includes('> Fix the login page') && w.lines[2].endsWith('---\n\nAlso the footer'), String(w.lines[2]));
  assert.deepEqual(w.conversation()?.queued?.map((q) => q.wake?.why), ['wake.compacted']);
  await w.ends();
  assert.equal(w.lines[3], `The conversation was compacted. Continue: ${next}`, 'the words went once');
  await w.ends(false);
  assert.equal(w.lines.length, 4);
  assert.equal(w.d.s.turns.running().items.length, 0);
});

test('nothing goes on by itself: the end of the turn is said once, after the compaction', async () => {
  const w = await world();
  w.context.plan(w.id);
  await w.ends();
  assert.deepEqual(w.d.around.reports, []);
  await w.ends();
  assert.deepEqual(w.d.around.reports, [w.id]);
  assert.equal(w.lines.length, 2);
});

test('a failed or stopped turn compacts nothing, then or later', async () => {
  for (const stop of [false, true]) {
    const w = await world();
    w.context.plan(w.id, 'x');
    if (stop) await w.d.call('interrupt', { id: w.id });
    await w.ends(false);
    await w.send('again');
    await w.ends();
    assert.ok(!w.lines.includes('<compact>'));
  }
});

test('Stop reaches the CLI while it compacts, and only what the person sends since goes out', async () => {
  const w = await world();
  w.context.plan(w.id, 'Go on with the footer.');
  await w.ends();
  await w.send('Also the sidebar');
  await w.d.call('interrupt', { id: w.id });
  assert.equal(w.lines.at(-1), '<interrupt>');
  await w.send('Now the header');
  await w.ends(false);
  assert.equal(w.lines.length, 4);
  assert.ok(w.lines[3]?.endsWith('Now the header'), String(w.lines[3]));
  assert.deepEqual(w.conversation()?.queued?.map((q) => [q.text, q.held]), [['Also the sidebar', true]]);
});

test('a process that dies while it compacts is replaced, and the work goes on', async () => {
  const w = await world();
  w.context.plan(w.id, 'Go on with the footer.');
  await w.ends();
  await w.say({ type: 'error', message: 'error.driverStopped', fatal: true });
  assert.equal(w.opens.length, 2);
  assert.ok(w.lines.at(-1)?.endsWith('Continue: Go on with the footer.'), String(w.lines.at(-1)));
  assert.equal(w.conversation()?.compacting, undefined);
});

test('Compact now opens a closed process again on its own session, and is not closed while it works', async () => {
  const w = await world();
  await w.ends();
  w.d.clock.tick(130_000);
  assert.equal(w.d.s.sessions.live(w.id), undefined);
  await w.d.call('compact_now', { id: w.id });
  assert.equal(w.opens.length, 2);
  assert.equal(w.opens[1]?.launch.resume, 'one');
  assert.equal(w.lines.at(-1), '<compact>');
  w.d.clock.tick(200_000);
  assert.ok(w.d.s.sessions.live(w.id), 'the idle clock does not count it');
  await w.ends();
  assert.equal(await w.send('And now?'), 'ok');
  assert.equal(w.opens.length, 2, 'the same process serves the next turn');
});

test('a fresh start opens a new session with the requests and the note, and never the old conversation', async () => {
  const w = await world();
  await w.say({ type: 'context', used: 150_000, window: 1_000_000 });
  w.context.planClear(w.id, 'The login page is fixed. Next: item 2.');
  await w.ends();
  assert.equal(w.opens.length, 2);
  assert.equal(w.opens[1]?.launch.resume, undefined);
  const first = w.lines.at(-1) ?? '';
  assert.ok(first.startsWith('Faber started your context fresh') && first.includes('Fix the login page') && first.endsWith('Your handoff note: The login page is fixed. Next: item 2.'), first);
  assert.ok(!w.lines.includes('<compact>'));
  assert.deepEqual([w.conversation()?.sessions, w.conversation()?.context, w.conversation()?.messages.length], [{}, undefined, 4]);
  // Half of the meter's news of the new session makes no meter out of the old one.
  await w.say({ type: 'context', window: 1_000_000 });
  assert.equal(w.conversation()?.context, undefined);
});

test('Keep going compacts between two tasks, sends its one turn after it, and the queue of the person goes first', async () => {
  for (const queued of [false, true]) {
    const w = await world();
    await w.d.call('keep_going', { id: w.id, on: true });
    await w.say({ type: 'context', used: 300_000, window: 1_000_000 });
    const reply = w.d.lastOf(w.id).id;
    w.d.s.conversations.message(w.id, reply, (m) => {
      m.wrapUp = { recap: 'One task.', done: false } as WrapUp;
      m.tools = [{ id: 't', name: 'Write', input: { file_path: 'a' }, ok: true }];
    });
    await w.ends();
    w.d.clock.tick(400_000);
    await settled();
    assert.deepEqual(w.lines.slice(1), ['<compact>']);
    if (queued) await w.send('Also the footer');
    await w.ends();
    assert.equal(w.lines.length, 3, w.lines.join('\n====\n'));
    assert.equal(w.lines[2]?.includes('Also the footer'), queued);
    assert.equal(w.conversation()?.messages.length, 4);
  }
});

test('a compaction inside a turn hands the request back between two steps', async () => {
  const w = await world();
  await w.say({ type: 'compacted' });
  assert.ok(w.lines[1]?.includes('compacted while you worked') && w.lines[1].includes('> Fix the login page'), w.lines.join('\n'));
  const inside = await world();
  await inside.say({ type: 'tool', id: 'b', name: 'Bash', input: { command: 'npm run build' } });
  await inside.say({ type: 'compacted' });
  assert.equal(inside.lines.length, 1);
  await inside.say({ type: 'toolResult', id: 'b', ok: true, declined: false, text: '', parts: [] });
  await inside.ends();
  await inside.send('And the footer');
  assert.ok(inside.lines[1]?.startsWith(PIN));
});

test('the meter asks an open Claude Code what fills the context, with no turn', async () => {
  const w = await world();
  await w.ends();
  assert.equal(await w.d.call('context_parts', { id: w.id }), true);
  assert.equal(w.lines.at(-1), '<contextUsage>');
  await w.say({ type: 'contextParts', parts: [{ key: 'ctx.part.system', tokens: 3500 }] });
  assert.ok(w.d.told.some((e) => e.type === 'contextParts' && e.conversationId === w.id && e.parts.length === 1));
  const codex = await world('codex');
  await codex.ends();
  assert.equal(await codex.d.call('context_parts', { id: codex.id }), false);
});
