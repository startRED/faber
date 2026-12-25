import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due, localZone, next, valid, type Zone } from '../../../src/projects/project/schedules/calendar.ts';

const START = 1_800_000_000_000;
const MINUTE = 60_000;
const HOUR = 3600_000;
const fixed = (hours: number): Zone => ({ wall: (t) => t + hours * HOUR, earliest: (w) => w - hours * HOUR });
const utc = fixed(0);

test('a recurring schedule catches up once within its grace period', () => {
  const rule = { kind: 'every', from: START, minutes: 5 } as const;
  const latest = START + 20 * MINUTE;
  const now = latest + MINUTE;
  assert.deepEqual(due(rule, START, now, 2 * MINUTE, utc), { at: latest, missed: false });
  assert.deepEqual(due(rule, START, now, 5_000, utc), { at: latest, missed: true });
  assert.equal(due(rule, latest + 1, now, 2 * MINUTE, utc), undefined);
  assert.equal(next(rule, latest + 1, utc), latest + 5 * MINUTE);
  assert.equal(next(rule, START - 1, utc), START);
});

test('a one-time schedule does not repeat after its occurrence', () => {
  const rule = { kind: 'once', at: START } as const;
  assert.equal(next(rule, START, utc), START);
  assert.equal(next(rule, START + 1, utc), undefined);
  assert.deepEqual(due(rule, START, START + 9, 5, utc), { at: START, missed: true });
  assert.equal(due(rule, START + 1, START + 9, 10, utc), undefined);
});

test('a weekly rule uses the wall clock of the device', () => {
  const zone = fixed(-3);
  const monday = Date.UTC(2026, 10, 30, 11, 15);
  const rule = { kind: 'localTime', hour: 8, minute: 15, weekdays: 0b10 } as const;
  assert.equal(next(rule, monday - 42 * HOUR, zone), monday);
  assert.equal(next(rule, monday + 1, zone), monday + 7 * 24 * HOUR);
  assert.equal(due(rule, monday - 42 * HOUR, monday - 1, MINUTE, zone), undefined);
});

test('invalid stored calendar rules cannot run', () => {
  for (const rule of [
    { kind: 'every', from: START, minutes: 0 },
    { kind: 'localTime', hour: 24, minute: 0, weekdays: 1 },
    { kind: 'localTime', hour: 4, minute: 0, weekdays: 0 },
    { kind: 'once', at: 9e15 },
  ] as const) {
    assert.equal(valid(rule), false);
    assert.equal(next(rule, START, utc), undefined);
    assert.equal(due(rule, START, START, 1000, utc), undefined);
  }
});

test('across daylight saving: a skipped time runs at the first valid minute, a repeated one at its first pass', () => {
  const before = process.env['TZ'];
  process.env['TZ'] = 'America/New_York';
  try {
    // 2027-03-14 jumps from 02:00 to 03:00; 2027-11-07 goes back from 02:00 to 01:00.
    const skipped = next({ kind: 'localTime', hour: 2, minute: 30, weekdays: 0x7f }, Date.UTC(2027, 2, 14, 5), localZone);
    assert.equal(skipped, Date.UTC(2027, 2, 14, 7));
    const repeated = next({ kind: 'localTime', hour: 1, minute: 30, weekdays: 0x7f }, Date.UTC(2027, 10, 7, 4), localZone);
    assert.equal(repeated, Date.UTC(2027, 10, 7, 5, 30));
  } finally {
    if (before === undefined) delete process.env['TZ'];
    else process.env['TZ'] = before;
  }
});
