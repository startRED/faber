// What the agent reads of an account nobody read a limit of yet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quota } from '../../../src/projects/toolbox/quota.ts';
import type { VendorUsage } from '../../../src/shared/model.ts';

test("an Antigravity account with no reading says so, and what Faber itself spent on it today", () => {
  const usage = { vendor: 'gemini', plan: 'Google AI Pro', state: 'unknown', ownSpendUsd: 1.25, windows: [] } as unknown as VendorUsage;
  const text = quota([usage], 2_000_000_000);
  assert.ok(text.includes("Antigravity (subscription, plan Google AI Pro): no confirmed reading.\n  unknown: no reading yet.\n  Faber's own spend on it today: US$1.25 at API prices."), text);
});
