// The rules of a conversation's own copy reach the session of its agent, in the modes where Faber checks each request.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GuardedCopy } from '../../../src/contract/driver.ts';
import type { Settings, Vendor } from '../../../src/shared/model.ts';
import { crewDesk } from './support/helpers.ts';
import { recordedStart } from './support/recorded_start.ts';

const COPY: GuardedCopy = { dataDir: 'data', conversation: 'one', copy: { path: 'data/copies/one', branch: 'faber/one', root: 'site' } };
const copies = (guarded: (of: string, mode: string) => GuardedCopy | null) => ({ copies: () => ({ port: { ready: async () => null, guarded, folder: () => null, storage: () => null, sweep: () => {} } as never }) });

test("an agent of Claude Code or Codex starts with its conversation's copy, under the level it runs in, and Antigravity has no such rule", async () => {
  for (const [vendor, permissions, expected] of [
    ['claude', 'ask', COPY], ['claude', 'acceptEdits', COPY], ['local', 'ask', COPY], ['claude', 'dontAsk', undefined], ['codex', 'ask', COPY], ['codex', 'dontAsk', undefined], ['gemini', 'dontAsk', undefined],
  ] as const satisfies readonly (readonly [Vendor, string, unknown])[]) {
    const asked: string[] = [];
    const { d, id, opened } = await recordedStart(vendor, {
      settings: { permissions } as Settings,
      replaced: copies((of, mode) => (asked.push(`${of} ${mode}`), mode === 'dontAsk' ? null : COPY)),
    });
    assert.equal(opened[0]?.copy, expected, `${vendor} ${permissions}`);
    assert.deepEqual(asked, vendor === 'gemini' ? [] : [`${id} ${permissions}`]);
    await d.engine.stop();
  }
});

test("a helper has the rules of its lead's copy too", async (t) => {
  for (const on of ['claude', 'codex'] as const) {
    const d = await crewDesk(t, { vendor: on === 'claude' ? 'codex' : 'claude', on, replaced: copies(() => COPY) });
    const { team: [helper] } = await d.crew(1);
    assert.equal(helper?.start.copy, COPY, on);
  }
});
