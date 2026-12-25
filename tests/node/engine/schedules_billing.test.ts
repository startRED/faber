// Nobody is there when a schedule starts a turn, so it starts only on an account confirmed to be a subscription.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newBook, save, withBook } from '../../../src/projects/project/schedules/book.ts';
import type { Schedule } from '../../../src/shared/projects.ts';
import { goalsBench } from './support/goals.ts';
import { routingDesk, settle } from './support/routing_desk.ts';

const due: Schedule = { id: 's', title: 'Report', prompt: 'Write a project report', recurrence: { kind: 'once', at: 60_000 }, target: null, graceMs: 3_600_000, paused: false, enabledByPerson: true };

test('a due schedule waits while the CLI is there but its billing is unknown or per use, and starts once it is a subscription', async () => {
  const accounts = await routingDesk({ installed: ['claude'], status: '{}' });
  await settle();
  const b = await goalsBench({ goal: 'none' });
  b.s.routing.pickFor = (asked, only) => accounts.port.pickFor(asked, only);
  await b.projects.edit(b.project, (p) => {
    const book = newBook();
    save(book, due, 0);
    return withBook(p, book);
  });
  assert.equal(accounts.port.snap('claude').billing, 'unknown');
  await b.advance(90);
  assert.equal(b.w.sent.length, 0, 'unknown billing');
  accounts.port.signals('claude', { billing: 'usageBilled' });
  await b.advance(30);
  assert.equal(b.w.sent.length, 0, 'billed per use');
  accounts.port.signals('claude', { billing: 'subscription', paidFallback: false });
  await b.advance(30);
  assert.equal(b.w.sent.length, 1);
  assert.equal(b.s.conversations.get(b.w.sent[0]?.id ?? '')?.choice?.vendor, 'claude');
});
