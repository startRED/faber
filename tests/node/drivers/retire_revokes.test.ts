import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionFrom } from '../../../src/contract/driver.ts';

test('retiring a session takes its token away before the CLI is told to retire', () => {
  const did: string[] = [];
  sessionFrom((command) => void did.push(command.kind), { id: 'one', token: 't', revoke: () => void did.push('revoked') }).retire();
  assert.deepEqual(did, ['revoked', 'retire']);
});
