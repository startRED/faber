// The model Auto picks again when a plan runs out: the quality of the first verdict, and no claim of
// having learned anything. Ported from `engine/tests/waiting.rs`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PROFILES } from '../../../src/core/route.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { until } from './support/desk.ts';
import { DAY, NOW, type RoutingDesk, routingDesk, settle } from './support/routing_desk.ts';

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

// Ported from `engine/tests/pacing.rs`.
test('after an easy start that carried a quota note, a hard later message still moves up', async () => {
  const d = await routingDesk();
  d.subscribe('claude', 0.1);
  d.subscribe('codex', 0.93);
  d.answers.ask = async () => JSON.stringify({ kind: 'chat', difficulty: 'easy', check: 'glance', scope: 'tight', confidence: 0.95 });
  d.sent('c', 'why is the sky blue?', { area: 'chat' });
  const first = (await d.route('c', 'why is the sky blue?'))!;
  assert.equal(first.reason, 'reason.route.chat.easy');
  const note = d.last('c').pace;
  assert.ok(note, 'the start carries a quota note');
  const answered = { ...d.last('c'), status: 'done' as const, effort: first.effort };
  d.answers.ask = async () => JSON.stringify({ kind: 'code', difficulty: 'hard', check: 'glance', scope: 'open', confidence: 0.95 });
  const text = 'Now refactor my billing service';
  d.sent('c', text, { area: 'chat', sessions: { claude: 'kept' } }, [answered]);
  await d.module.handlers!.route_draft!({ req: { conversationId: 'c', area: 'chat', projectId: null, choice: { vendor: 'auto' } }, text }, { outside: false, checkRevoked: () => {} });
  await settle();
  const second = (await d.route('c', text))!;
  assert.equal(second.reason, 'reason.route.code.hard');
  assert.notEqual(second.model, first.model);
});

// Ported from `engine/tests/quota.rs`.
test('a move goes by the access of the conversation, not by the one new conversations start with', async () => {
  for (const [own, goes] of [['ask', 'gemini'], ['auto', undefined]] as const) {
    const d = await routingDesk({ installed: ['claude', 'gemini'], settings: { permissions: 'auto' } });
    d.subscribe('claude');
    d.subscribe('gemini');
    Object.assign(d.s.approvals, { mode: (id: string) => (id === 'c' ? own : 'auto') });
    const folder = temporaryFolder('repick');
    Object.assign(d.s.conversations, { folder: async () => folder });
    d.port.quota('claude', { window: 'five_hour', used: 1, resetsAt: NOW + 3600 });
    d.port.signals('claude', { reach: { out: NOW + 3600 } });
    d.sent('c', TEXT, { area: 'chat' });
    await d.out('c', 'claude', { reason: 'reason.chosen' });
    await d.module.handlers!.move_turn!({ id: 'c', turnId: d.last('c').id }, { outside: false, checkRevoked: () => {} });
    // The folder is read from the disk before the move: the wait is for what it decides, a dispatch or a reply left waiting.
    await until(() => d.dispatched.length > 0 || d.last('c').reason === 'reason.waiting' || d.last('c').error === 'error.quotaWait');
    assert.equal(d.dispatched.at(-1)?.pick.vendor, goes, `the conversation asks for ${own}`);
  }
});
