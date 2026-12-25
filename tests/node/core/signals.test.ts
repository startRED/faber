import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../../../src/core/signals.ts';

test('a rate limit event says reach only for vendor-wide windows', () => {
  const event = (info: object) => s.claudeSignals({ rate_limit_info: info });
  assert.deepEqual(event({ status: 'rejected', resetsAt: 5, rateLimitType: 'five_hour', isUsingOverage: false }), { reach: { out: 5 }, overageActive: false });
  assert.deepEqual(event({ status: 'allowed_warning', overageStatus: 'allowed' }), { reach: 'clear', paidFallback: true });
  assert.ok(s.isEmpty(event({ status: 'rejected', rateLimitType: 'seven_day_opus' })));
  assert.ok(s.isEmpty(s.claudeSignals(null)));
});

test('codex reports limits, credits and how the account signs in', () => {
  const limits = (rateLimits: object) => s.codexSignals({ params: { rateLimits } });
  assert.deepEqual(limits({ rateLimitReachedType: 'primary', primary: { resetsAt: 7 }, secondary: { usedPercent: 100, resetsAt: 9 } }), { reach: { out: 9 } });
  assert.deepEqual(limits({ rateLimitReachedType: null, spendControlReached: false }), { reach: 'clear' });
  assert.deepEqual(limits({ rateLimitReachedType: null }), {});
  assert.deepEqual(limits({ credits: { hasCredits: false, unlimited: false, balance: '1.5' }, planType: 'x_Usage_Based' }), {
    paidFallback: false,
    creditBalance: 1.5,
    plan: 'x_Usage_Based',
    billing: 'usageBilled',
  });
  assert.deepEqual(limits({ credits: { balance: '' } }), {}, 'an empty balance is not zero');
  assert.equal(s.codexAccount({ params: { authMode: 'ChatGPT', planType: 'plus' } }).billing, 'subscription');
  assert.equal(s.codexAccount({ params: { authMode: 'apiKey' } }).billing, 'usageBilled');
  assert.equal(s.codexAccount({}).billing, 'unknown');
});

test('plans are read and nothing else kept', () => {
  assert.deepEqual(s.antigravityPlan({ _meta: { antigravity: { tier: { id: 'g1-pro-tier', name: ` ${'é'.repeat(41)} ` } } } }), { plan: 'é'.repeat(40), billing: 'subscription' });
  assert.deepEqual(s.antigravityPlan({}), { billing: 'unknown' });
  assert.deepEqual(s.claudePlan('{"loggedIn":true,"subscriptionType":"max","email":"x"}'), { plan: 'max', billing: 'subscription' });
  assert.deepEqual(s.claudePlan('{"loggedIn":false,"subscriptionType":"max"}'), { billing: 'unknown' });
  assert.deepEqual(s.claudePlan('{"subscriptionType":"max","authMethod":"Console"}'), { plan: 'max', billing: 'usageBilled' });
  assert.deepEqual(s.claudePlan('not json'), {});
  assert.ok(s.claudeEnvBilled([['anthropic_api_key', '']]));
  assert.ok(!s.claudeEnvBilled([['ANTHROPIC_BASE_URL', ' https://API.anthropic.com/ ']]));
  assert.ok(s.claudeEnvBilled([['ANTHROPIC_BASE_URL', 'http://localhost:1']]));
});

test('printed usage lines become windows in Unix seconds', () => {
  const now = Date.UTC(2026, 9, 14, 12) / 1000;
  const offset = -3 * 3600;
  const text = 'Current session: 10% used · resets 11:29pm (America/Fortaleza)\r\nCurrent week (all models): 45% used · resets Oct 20, 4:59am (X)\nCurrent week (Opus): 1% used · resets Oct 20, 4am';
  assert.deepEqual(s.claudeUsageWindows(text, now, offset), [
    ['five_hour', 0.1, Date.UTC(2026, 9, 15, 2, 29) / 1000],
    ['seven_day', 0.45, Date.UTC(2026, 9, 20, 7, 59) / 1000],
  ]);
  const one = (when: string, at = now) => s.claudeUsageWindows(`Current session: 1% used · resets ${when}`, at, 0)[0]?.[2];
  assert.equal(one('9am'), Date.UTC(2026, 9, 15, 9) / 1000, 'a passed time is tomorrow');
  assert.equal(one('12am'), Date.UTC(2026, 9, 15, 0) / 1000);
  assert.equal(one('Jan 2, 1pm', Date.UTC(2026, 11, 30) / 1000), Date.UTC(2027, 0, 2, 13) / 1000, 'next year');
  for (const bad of ['13pm', '1:60am', 'Oct 32, 1am', 'Foo 1, 1am', '1h', '']) assert.equal(one(bad), undefined, bad);
});
