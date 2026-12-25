// A quota reading on its way from a session to the screen, with the account it belongs to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { snap } from '../../../src/core/budget.ts';
import { recordedStart } from './support/recorded_start.ts';
import { standIns } from './support/modules.ts';
import { NOW, routingDesk } from './support/routing_desk.ts';

test('a quota reading a session prints is counted on the account of its own AI', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const read: unknown[] = [];
    const routing: ModuleFactory<'routing'> = (s) => {
      const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
      const pick = { vendor, model: vendor === 'claude' ? 'claude-opus-5-6' : 'gpt-6.1-sol', effort: 'high' as const, reason: 'reason.chosen', pace: null };
      return { port: { ...port, vendors: () => ['claude', 'codex'], fallback: () => pick, whyNot: () => null, snap: () => snap({ billing: 'subscription' }), codexModels: () => [{ id: 'gpt-6.1-sol', isDefault: false }], quota: (...what: unknown[]) => void read.push(what) } as never };
    };
    const { d, says, opened } = await recordedStart(vendor, { replaced: { routing } });
    assert.equal(opened.length, 1);
    says({ type: 'quota', window: 'five_hour', used: 0.25, resetsAt: 2_000_000_000 });
    assert.equal(read.length, 1);
    assert.deepEqual((read[0] as unknown[])[0], vendor);
    await d.engine.stop();
  }
});

test('a quota reading reaches the screen with its AI, window and reset', async () => {
  const d = await routingDesk();
  d.port.quota('claude', { window: 'five_hour', used: 0.25, resetsAt: NOW + 3600 });
  d.port.quota('codex', { window: 'seven_day', used: 0.5, resetsAt: NOW + 7200 });
  assert.deepEqual(d.told.filter((event) => event.type === 'quota'), [
    { type: 'quota', vendor: 'claude', window: 'five_hour', used: 0.25, resetsAt: NOW + 3600 },
    { type: 'quota', vendor: 'codex', window: 'seven_day', used: 0.5, resetsAt: NOW + 7200 },
  ]);
});
