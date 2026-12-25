// A saved wait whose deadline is moved while the disk refuses, and one that hears news of an account while a card is open.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { LOOK_AGAIN } from '../../../src/engine/wait.ts';
import type { WaitingOn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('wait-storage');
let desks = 0;
const desk = (): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`) });
const waitOf = (d: Desk, id: string): WaitingOn | undefined => d.s.conversations.get(id)?.waitingOn;
const passes = async (d: Desk, ms: number): Promise<void> => {
  d.clock.tick(ms);
  await settled();
};
const waiting = async (d: Desk, on: { conversations?: string[] } = {}): Promise<string> => {
  const { id } = await d.working('project');
  await d.waits.wait(id, on, 'the render');
  d.done(id);
  await settled();
  return id;
};
const nothingSent = (d: Desk, id: string): void => {
  const c = d.s.conversations.get(id);
  assert.deepEqual([c?.queued ?? [], c?.messages.filter((m) => m.wake?.why === 'wake.wait')], [[], []]);
};

test('a deadline that cannot be saved while the awaited conversation works is moved on the one retry, and nothing is sent', async () => {
  const d = await desk();
  const child = await d.working('project');
  const lead = await waiting(d, { conversations: [child.id] });
  const before = waitOf(d, lead)?.until as number;
  d.failing.saves = true;
  await passes(d, LOOK_AGAIN);
  assert.equal(waitOf(d, lead)?.problem, undefined, 'one more try comes');
  d.failing.saves = false;
  await passes(d, 15_000);
  const saved = d.disk.get(lead)?.waitingOn;
  assert.ok((saved?.until as number) > before);
  assert.equal(saved?.problem, undefined);
  nothingSent(d, lead);
});

test('new evidence about an account moves a wait with an open plan card on and sends nothing over the card', async () => {
  const d = await desk();
  const id = await waiting(d);
  const before = waitOf(d, id)?.until as number;
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.permissions = [{ requestId: 'plan', tool: 'ExitPlanMode', input: {} } as never]));
  d.s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { ...(c.waitingOn as WaitingOn), problem: 'reason.budget.other' }));
  d.clock.tick(1_000);
  d.s.news.say('quota', { vendor: 'claude' });
  await settled();
  assert.equal(waitOf(d, id)?.problem, undefined);
  assert.ok((waitOf(d, id)?.until as number) > before);
  assert.equal(d.lastOf(id).permissions?.length, 1);
  nothingSent(d, id);
});
