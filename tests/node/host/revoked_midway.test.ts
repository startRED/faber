import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AllHandlers } from '../../../src/contract/handlers.ts';
import { askBook } from '../../../src/host/asks.ts';
import { dispatcher } from '../../../src/host/dispatch.ts';

test('a command whose caller is revoked while it waits stops at its next check, before it changes anything', async () => {
  const gone = new AbortController();
  let changed = 0;
  let started!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>((done) => void (started = done));
  const held = new Promise<void>((done) => void (release = done));
  const handlers: AllHandlers = {
    rename: async (_args, call) => {
      started();
      await held;
      call.checkRevoked();
      changed++;
    },
  };
  const send = dispatcher({
    handlers,
    asks: askBook(() => 0, () => 'a'),
    access: { familyOf: () => undefined, fullAccess: () => false, backgroundOwner: () => undefined, whyNoOthers: () => undefined, looser: () => false, noteRanUnasked: () => {} },
    announce: () => {},
    crashed: () => {},
  });
  const answer = send({ kind: 'person' }, 'rename', { id: 'root', title: 'T' }, { revoked: gone.signal });
  await waiting;
  gone.abort();
  release();
  await assert.rejects(answer, { key: 'error.channel.revoked' });
  assert.equal(changed, 0);
});
