// A window that ran out while Faber still has work of that account to see is read again soon.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CLAUDE_GAP, CODEX_GAP, FAST_FOR } from '../../../src/core/cadence.ts';
import { readsFast } from '../../../src/engine/quota_watch.ts';
import { newAccount, record, worked } from '../../../src/store/ledger.ts';
import { NOW } from './support/routing_desk.ts';

test('an expired window of an account with recent work keeps the short gap, for a bounded time, and an idle one waits', () => {
  for (const wait of [CLAUDE_GAP, CODEX_GAP]) {
    const account = newAccount();
    record(account, 'five_hour', 0.86, NOW, NOW - wait - 1, 0);
    record(account, 'seven_day', 0.12, NOW + 3600, NOW - 11, 0);
    assert.equal(readsFast(account, false, wait, NOW), false, 'an idle account still waits');
    worked(account, { start: NOW - 60, finished: NOW - 10, model: 'm', cost: null, incomplete: false }, NOW);
    assert.equal(readsFast(account, false, wait, NOW), true, 'recent work needs the new window');
    assert.equal(readsFast(account, false, wait, NOW + FAST_FOR), false, 'the retry stays bounded');
  }
});
