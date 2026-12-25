// What the router's question costs is kept as any other call's. Ported from `engine/tests/learning.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newBooks, of } from '../../../src/store/ledger.ts';
import { routingDesk, settle } from './support/routing_desk.ts';

test('a router question leaves a span of its own with its cost', async () => {
  const d = await routingDesk();
  d.port.spent({ part: 'router', vendor: 'claude', model: 'claude-haiku-5-5', startedAt: d.clock.now(), costUsd: 0.002, incomplete: false });
  await settle();
  const { spans } = of(newBooks(d.disk.ledger), 'claude').saved;
  assert.deepEqual(spans.map((span) => [span.model, (span.cost ?? 0) > 0]), [['claude-haiku-5-5', true]]);
});
