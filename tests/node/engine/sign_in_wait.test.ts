import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { setup, type SetupParts } from '../../../src/engine/tools/setup.ts';

test('a sign-in check waits long enough for a status command slowed by a busy PC', async () => {
  const waits: number[] = [];
  const s = { launcher: { refresh: async () => {}, cli: () => ({ command: 'cli', prefix: [] }) }, tell: () => {} } as unknown as Services;
  const accounts = { check: async (_: unknown, within: number) => (waits.push(within), 'unknown'), gone: () => {}, signedIn: async () => {} };
  const { setup_check } = setup(s, { accounts, breaks: () => [] } as unknown as SetupParts);
  await setup_check!({ vendor: 'claude' }, { outside: false, checkRevoked: () => {} });
  assert.ok(waits[0]! >= 15_000, `${waits}`);
});
