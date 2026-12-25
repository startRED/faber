// What Auto learned from answers the person asked again, at the start of a conversation: one rung, and never past a limit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import { PROFILES } from '../../../src/core/route.ts';
import { DAY, NOW, routingDesk } from './support/routing_desk.ts';

const VERDICT = { kind: 'code', difficulty: 'medium', check: 'glance', scope: 'open', confidence: 0.95 };
const TEXT = 'Please rework how the queue of the engine recovers after a crash.';
const start = async ({ lifted = false, used = 0.45, kind = 'code' } = {}) => {
  const d = await routingDesk({ installed: ['claude'] });
  d.subscribe('claude', used);
  if (lifted) d.disk.learned = { kinds: { code: { marks: [], lifted: true, at: NOW } } };
  d.answers.ask = async () => JSON.stringify({ ...VERDICT, kind });
  return d;
};
const first = async (options: Parameters<typeof start>[0], before: (d: Awaited<ReturnType<typeof start>>) => Promise<void> = async () => {}) => {
  const d = await start(options);
  await before(d);
  d.sent('c', TEXT, { area: 'chat' });
  const pick = (await d.route('c', TEXT))!;
  const row = PROFILES.find((p) => p.model === pick.model && p.effort === pick.effort)!;
  return { pick, rank: row.iq * 1000 + row.agent, says: d.last('c').pace?.kind ?? pick.pace?.kind };
};

test('a lifted kind starts one rung up and says why, another kind does not, and forgetting goes back to the table', async () => {
  const [usual, raised] = [await first({}), await first({ lifted: true })];
  assert.ok(raised.rank > usual.rank, `${usual.pick.model} ${usual.pick.effort} then ${raised.pick.model} ${raised.pick.effort}`);
  assert.deepEqual([raised.says, usual.says === 'learned'], ['learned', false]);
  const [writing, same] = [await first({ kind: 'writing' }), await first({ kind: 'writing', lifted: true })];
  assert.deepEqual([same.pick.model, same.pick.effort], [writing.pick.model, writing.pick.effort]);
  const forgotten = await first({ lifted: true }, async (d) => {
    await d.module.handlers!.forget_auto_learned!({}, { outside: false, checkRevoked: () => {} });
  });
  assert.deepEqual([forgotten.pick.model, forgotten.pick.effort], [usual.pick.model, usual.pick.effort]);
});

test('an account near its limit gets no learned step up', async () => {
  const near = async (d: Awaited<ReturnType<typeof start>>) => {
    const event: Extract<EngineEvent, { type: 'quota' }> = { type: 'quota', window: 'five_hour', used: 0.95, resetsAt: NOW + DAY / 5 };
    d.port.quota('claude', event);
  };
  const [usual, lifted] = [await first({}, near), await first({ lifted: true }, near)];
  assert.deepEqual([lifted.pick.model, lifted.pick.effort], [usual.pick.model, usual.pick.effort]);
  assert.notEqual(lifted.says, 'learned');
});
