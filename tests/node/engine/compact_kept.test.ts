// A conversation while its context is compacted, and the meter after it.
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

const root = temporaryFolder('compact-kept');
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
test('a compaction without a size blanks the meter, and a window alone never brings the old size back', async () => {
  const w = await world();
  await w.say({ type: 'context', used: 205_002, window: 1_000_000 });
  assert.deepEqual(w.conversation()?.context, { used: 205_002, window: 1_000_000 });
  await w.say({ type: 'compacted' });
  assert.equal(w.conversation()?.context, undefined);
  assert.deepEqual(w.d.told.filter((e) => e.type === 'context').at(-1), { type: 'context', conversationId: w.id, context: null });
  await w.say({ type: 'context', window: 1_000_000 } as EngineEvent);
  assert.equal(w.conversation()?.context, undefined);
});

test('a process that compacts is not evicted for newer conversations, nor closed by a change of settings', async () => {
  const w = await world();
  await w.ends();
  await w.d.call('compact_now', { id: w.id });
  const mine = w.d.s.sessions.live(w.id)!;
  for (let n = 0; n < 4; n += 1) {
    await w.d.s.turns.send({ area: 'project', projectId: 'p', text: 'Something else', images: [], files: [], choice: { vendor: 'claude', model: 'claude-sonnet-5-6' } } as never);
    await settled();
    await w.ends();
  }
  assert.equal(w.d.s.sessions.live(w.id), mine, 'newer conversations take their processes beyond the limit');
  w.d.s.news.say('settings', { before: {}, after: { userHooks: true } });
  await settled();
  assert.equal(w.d.s.sessions.live(w.id), mine, 'a change of settings waits for it');
});

test('a turn Codex went on with that fails during a requested compaction holds what the agent was to do next', async () => {
  const went = async (ok: boolean) => {
    const w = await world('codex');
    w.context.plan(w.id, 'Write the lexer section.');
    await w.ends();
    assert.equal(w.lines.at(-1), '<compact>');
    await w.say({ type: 'ownTurn' });
    await w.say({ type: 'turnStarted' });
    await w.say({ type: 'text', text: 'Already resumed.' });
    // A failure carries its reason, which tells it from the interrupt Codex makes to start the compaction.
    if (!ok) await w.say({ type: 'reason', key: 'reason.fail.rejected' });
    await w.ends(ok);
    await w.say({ type: 'compactFinished', outcome: 'applied' });
    return { queued: w.conversation()?.queued?.map((q) => q.wake?.why) ?? [], sends: w.lines.filter((line) => !line.startsWith('<')).length };
  };
  assert.deepEqual(await went(false), { queued: ['wake.compacted'], sends: 1 });
  assert.deepEqual(await went(true), { queued: [], sends: 2 });
});
