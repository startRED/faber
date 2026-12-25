import assert from 'node:assert/strict';
import test from 'node:test';
import { storage } from '../../../src/engine/storage.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { temporaryFolder } from '../temp.ts';

test('under the desktop a move is offered, and refused only for what stands in its way', async () => {
  const before = (process as { parentPort?: unknown }).parentPort;
  (process as { parentPort?: unknown }).parentPort = {};
  try {
    const { handlers } = storage({ dataDir: temporaryFolder('offer'), test: true } as unknown as Services);
    await assert.rejects(async () => handlers!.storage_move_request!({}, { outside: false, checkRevoked: () => {} }), { key: 'error.storage.moveTarget' });
  } finally {
    (process as { parentPort?: unknown }).parentPort = before;
  }
});
