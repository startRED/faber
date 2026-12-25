// A limits reading never invents a number, never hangs, and keeps what one answer gave when the other fails. Ported from
// `engine/tests/quota.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCodexLimits } from '../../../src/drivers/codex/control.ts';
import { parseCodexNotification } from '../../../src/drivers/codex/notifications.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';
import { claudeSignals } from '../../../src/core/signals.ts';
import { rules } from './codex-rules.ts';
import { replay, TestClock } from './codex-wire.ts';
import type { Entry, Message } from './codex-wire.ts';

const sent = (msg: Message): Entry => ({ input: true, msg });
const said = (msg: Message): Entry => ({ input: false, msg });
const GREETING = [sent({ id: 1, method: 'initialize' }), said({ id: 1, result: {} }), sent({ method: 'initialized' })];
const ASKED = [sent({ id: 2, method: 'account/rateLimits/read' }), sent({ id: 3, method: 'account/read' })];
const reading = (entries: readonly Entry[]) => {
  const played = replay(entries);
  const clock = new TestClock();
  return { ...played, clock, events: readCodexLimits({ command: 'codex', cwd: '/work/app', windows: false, spawn: played.spawn, timeoutMs: 3000, rules, clock }) };
};

test('a Codex that never answers the limits gives none within the deadline, and is ended', async () => {
  const { events, clock, wires } = reading([...GREETING, ...ASKED]);
  await clock.advance(3000);
  assert.deepEqual(await events, []);
  assert.ok(wires.every(({ kills }) => kills > 0));
});

test('a limits reply survives an account answer that is an error or never comes', async () => {
  for (const timesOut of [false, true]) {
    const { events, clock } = reading([
      ...GREETING, ...ASKED,
      said({ id: 2, result: { rateLimits: { primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 1_791_627_000 } } } }),
      ...(timesOut ? [] : [said({ id: 3, error: { code: -1 } })]),
    ]);
    await clock.advance(3000);
    const heard = await events;
    assert.ok(heard.some((event) => event.type === 'quota' && Math.abs(event.used - 0.3) < 1e-9), `timesOut: ${timesOut}`);
    assert.ok(!heard.some((event) => event.type === 'signals' && event.signals.billing !== undefined));
  }
});

test('a window with no used share is no reading, on either CLI', () => {
  const claude = parseClaudeMessage({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { resetsAt: 1_791_627_000 } } } });
  const codex = parseCodexNotification({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { windowDurationMins: 300, resetsAt: 1_791_627_000 } } } }, turnState(false), rules);
  for (const events of [claude, codex]) assert.ok(!events.some((event) => event.type === 'quota'));
});

test('a rejection that names no window blocks the account, and one of a model family does not', () => {
  assert.deepEqual(claudeSignals({ rate_limit_info: { status: 'rejected', resetsAt: 1_791_627_000 } }).reach, { out: 1_791_627_000 });
  assert.equal(claudeSignals({ rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day_opus' } }).reach, undefined);
});
