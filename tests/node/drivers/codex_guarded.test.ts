import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Permissions } from '../../../src/drivers/contract.ts';
import { threadOf } from './codex-rules.ts';
import { bench, greet } from './codex-wire.ts';

test('a guarded Codex thread keeps the person’s never-touch paths read-only for its commands too, and Full access does not', async () => {
  for (const permissions of ['auto', 'acceptEdits', 'ask', 'dontAsk'] satisfies Permissions[]) {
    const b = bench({ area: 'project', permissions });
    await greet(b.wire);
    b.open(threadOf(permissions, {}, { protected: ['project/legacy'] }));
    const { params } = await b.wire.expect('thread/start');
    const id: string | undefined = params.config?.default_permissions;
    const kept = id === undefined ? undefined : params.config[`permissions.${id}`].filesystem['project/legacy'];
    assert.equal(kept, permissions === 'dontAsk' ? undefined : 'read', permissions);
  }
});
