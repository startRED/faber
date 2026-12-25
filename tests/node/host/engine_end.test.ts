import assert from 'node:assert/strict';
import test from 'node:test';
import { endEngine } from '../../../src/host/electron.ts';
import type { Host } from '../../../src/host/run.ts';

const exits = async (host: Promise<Host> | undefined) => new Promise<number>((done) => void endEngine(host, done));

test('the engine ends even when a part of it could not stop, and says so', { timeout: 10_000 }, async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  assert.equal(await exits(Promise.resolve({ stop: async () => {} } as Host)), 0);
  assert.equal(await exits(undefined), 0);
  assert.equal(await exits(Promise.reject(new Error('it never opened'))), 0);
  assert.equal(said.mock.callCount(), 0);
  assert.equal(await exits(Promise.resolve({ stop: () => Promise.reject(new Error('a module broke')) } as unknown as Host)), 1);
  assert.match(String(said.mock.calls[0]?.arguments[1]), /a module broke/);
});
