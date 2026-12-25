// The model Auto picks again when a plan runs out: the quality of the first verdict, and no claim of
// having learned anything. Ported from `engine/tests/waiting.rs`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PROFILES } from '../../../src/core/route.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { DAY, NOW, type RoutingDesk, routingDesk } from './support/routing_desk.ts';

const TEXT = 'Please rework how the queue of the engine recovers after a crash.';
const verdict = (check: string) => JSON.stringify({ kind: 'code', difficulty: 'medium', check, scope: 'tight', confidence: 0.95 });

/** Auto starts on `vendor` for a verdict, its plan runs out, and the answer goes to the other AI. */
const moved = async (check: string) => {
  const d: RoutingDesk = await routingDesk({ installed: ['claude', 'codex'] });
  d.subscribe('claude', 0.45);
  d.subscribe('codex', 0.45);
  d.answers.ask = async () => verdict(check);
  d.sent('c', TEXT, { area: 'chat' });
  const pick = (await d.route('c', TEXT))!;
  const vendor = pick.vendor as Vendor;
  await d.out('c', vendor, { model: pick.model!, effort: pick.effort, reason: pick.reason, ...(pick.pace ? { pace: pick.pace } : {}) });
  const again = d.dispatched[0]?.pick;
  assert.ok(again && again.vendor !== vendor, 'the answer moved to the other AI');
  const row = PROFILES.find((p) => p.vendor === again.vendor && p.model === again.model && p.effort === again.effort)!;
  return { d, first: pick, again, row };
};

test('a move after a quota limit keeps the extra quality step of code nobody will check', async () => {
  const [blind, glance] = [await moved('blind'), await moved('glance')];
  assert.ok((blind.row.iq - glance.row.iq || blind.row.agent - glance.row.agent) > 0, `${blind.again.model} ${blind.again.effort} is no stronger than ${glance.again.model} ${glance.again.effort}`);
});

test('with two windows nearly spent the later reset is the one waited for', async () => {
  const d = await routingDesk({ installed: ['claude'] });
  d.subscribe('claude');
  d.port.quota('claude', { window: 'five_hour', used: 1, resetsAt: NOW + 600 });
  d.port.quota('claude', { window: 'seven_day', used: 0.985, resetsAt: NOW + 2 * DAY });
  d.sent('c', TEXT, { area: 'chat' });
  await d.out('c', 'claude');
  // Waiting ten minutes for the first window alone would be a wait, not this.
  assert.deepEqual([d.last('c').status, d.last('c').error], ['error', 'error.quotaWait']);
});
