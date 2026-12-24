import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cadence, CLAUDE_GAP, CODEX_GAP, EVERY, TICK } from '../../../src/core/cadence.ts';

const both = ['claude', 'codex'] as const;

test('reads at start, then on the timer, sooner while counting', () => {
  const c = new Cadence();
  assert.deepEqual(c.tick(0, both), [['claude', 'start'], ['codex', 'start']]);
  let now = 0;
  const step = (to: number, counting: readonly ('claude' | 'codex')[] = []) => {
    let due: unknown[] = [];
    while (now < to) due = due.concat(c.tickCounting((now += TICK), both, counting));
    return due;
  };
  assert.deepEqual(step(EVERY - TICK), []);
  assert.deepEqual(step(EVERY), [['claude', 'timer'], ['codex', 'timer']]);
  assert.deepEqual(step(EVERY + CODEX_GAP, ['codex']), [['codex', 'timer']]);
});

test('a clock jump is a wake with the shared debounce; events and focus share it', () => {
  const c = new Cadence();
  c.tick(1000, both);
  assert.deepEqual(c.event(1000 + CODEX_GAP, both), ['codex']);
  assert.deepEqual(c.tick(1000 + CLAUDE_GAP, both), [['claude', 'wake'], ['codex', 'wake']]);
  assert.deepEqual(c.attention(5000, both, true, false), []);
  assert.deepEqual(c.attention(5000, both, true, true), ['claude', 'codex']);
  assert.deepEqual(c.event(10, both), ['claude', 'codex'], 'a clock set back reads again');
});
