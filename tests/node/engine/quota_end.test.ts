// A turn whose AI says in its last words that the plan is used up, and one that moved to another AI and ends badly there. The
// real routing and turns, with sessions that only listen.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { settled } from './support/desk.ts';
import { quotaDesk, type QuotaDesk } from './support/quota_desk.ts';
import { NOW } from './support/routing_desk.ts';

const HOUR = 3600;
const LIMIT = "You've hit your usage limit. Try again later.";
const dies = async (d: QuotaDesk, id: string, message: string): Promise<void> => {
  const from = d.live.get(id)?.sid ?? 0;
  // As the real sessions do: the process is let go before the turn hears why.
  d.s.sessions.retire(id, true);
  d.says(id, { type: 'error', message, fatal: true }, from);
  await settled();
};
/** Auto's turn, at work on the first AI it picked. */
const working = async (more: object = {}): Promise<{ d: QuotaDesk; id: string; first: Vendor; other: Vendor }> => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat({ choice: { vendor: 'auto' }, ...more });
  await d.send(id, 'Fix the page', 'auto');
  const first = d.lastOf(id).vendor as Vendor;
  assert.equal(d.texts().length, 1);
  return { d, id, first, other: first === 'claude' ? 'codex' : 'claude' };
};
const reachOf = (d: QuotaDesk, vendor: Vendor): string | null => d.routing.whyNot(vendor, undefined, true, 'turn');

test('a process that dies saying the plan is used up marks its account, and the turn goes on with another AI', async () => {
  const { d, id, first, other } = await working();
  d.says(id, { type: 'text', text: 'Half of it' });
  await dies(d, id, LIMIT);
  assert.equal(reachOf(d, first), 'error.quotaOut');
  const last = d.lastOf(id);
  assert.deepEqual([last.status, last.vendor, last.movedFrom, last.error], ['streaming', other, first, undefined]);
  assert.match(d.texts()[1] ?? '', /Fix the page[\s\S]*Half of it/);
});

test('with every AI out the reply of a process that died waits for the reset', async () => {
  const { d, id, first, other } = await working();
  d.out(other, NOW + 2 * HOUR);
  d.out(first, NOW + HOUR);
  await dies(d, id, LIMIT);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).waitUntil], ['streaming', NOW + HOUR]);
});

test('a model the person picked says that its quota is over, with the way to go on, and the message it never took waits again', async () => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat();
  await d.send(id, 'Fix the page', 'claude');
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'q', text: 'And the footer', choice: { vendor: 'claude' }, at: 1, sending: true, held: true }]));
  await dies(d, id, LIMIT);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error], ['error', 'error.quotaOut']);
  assert.ok(d.lastOf(id).recovery, 'its buttons still work after a restart');
  assert.equal(d.s.conversations.get(id)?.queued?.[0]?.sending, undefined);
});

test('a start that Codex refused, or one the person stopped, moves nothing', async () => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat();
  await d.send(id, 'Fix the page', 'codex');
  await dies(d, id, 'Codex turn/start failed: usage limit reached');
  assert.equal(d.lastOf(id).error, 'Codex turn/start failed: usage limit reached');
  assert.equal(reachOf(d, 'codex'), null);

  const { d: other, id: stopped } = await working();
  other.s.conversations.edit(stopped, 'turns', (c) => void (c.stopped = true));
  await dies(other, stopped, LIMIT);
  assert.equal(other.texts().length, 1);
  assert.notEqual(other.lastOf(stopped).status, 'streaming');
});
