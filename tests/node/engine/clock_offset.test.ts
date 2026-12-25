// The screen says the PC's time zone every minute: the days of the usage are counted in it, and the screen hears the usage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleFactory, PortName, Services } from '../../../src/contract/ports.ts';
import { buildEngine } from '../../../src/engine/build.ts';
import { offsetOf } from '../../../src/engine/clock_offset.ts';
import { notPorted } from '../../../src/engine/not_ported.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';
import { DAY, NOW, routingDesk } from './support/routing_desk.ts';

const LARGEST = 14 * 3600;
const OTHERS = ['conversations', 'turns', 'sessions', 'approvals', 'waits', 'helpers', 'siblings', 'plans', 'checks', 'changes', 'projects', 'copies', 'pulls', 'tools', 'browser', 'local'] as const satisfies readonly PortName[];

test('the offset the screen said moves the day the spending is counted in, and says the usage again', async () => {
  const desk = await routingDesk({ installed: ['claude'] });
  // Spent on the day it is far to the east: to the west it is still an earlier one.
  desk.disk.ledger.claude.own_spend[Math.floor((NOW + LARGEST) / DAY)] = 3;
  const told: AppEvent[] = [];
  const stood = desk.s as unknown as Partial<Record<PortName, never>>;
  const others = Object.fromEntries(OTHERS.map((name) => [name, () => ({ port: stood[name] ?? notPorted(name) })])) as Partial<Record<PortName, ModuleFactory<never>>>;
  const engine = buildEngine({ ...desk.s, tell: (event: AppEvent) => void told.push(event) } as unknown as Services, others);
  const spent = (utcOffset: number): (number | undefined)[] => {
    told.length = 0;
    void engine.handlers.set_clock?.({ utcOffset }, { outside: false, checkRevoked: () => {} });
    return told.map((event) => (event.type === 'usage' ? event.vendors.find((v) => v.vendor === 'claude')?.ownSpendUsd : undefined));
  };
  assert.deepEqual(spent(LARGEST), [3]);
  assert.deepEqual(spent(-LARGEST), [0]);
  // No place on Earth is further away than that.
  assert.deepEqual([spent(LARGEST * 10), offsetOf(engine.services, 0)], [[3], LARGEST]);
});

test('until the screen speaks the zone is the one of this process', () => {
  assert.equal(offsetOf({} as Services, 0), -new Date(0).getTimezoneOffset() * 60);
});
