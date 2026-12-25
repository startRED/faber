// What the state of the app holds that a window opened later would not hear any more.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app } from '../../../src/engine/app.ts';
import type { LocalStatus } from '../../../src/shared/engine.ts';
import { newLedger } from '../../../src/store/ledger.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';

const root = temporaryFolder('app-state');

test('a window opened while a model of this PC loads, or after it failed, learns it from the state', async () => {
  let now: LocalStatus | undefined;
  const d = await openDesk({ folder: root, world: { git: { missing: () => false } } as never, replaced: { local: () => ({ port: { working: () => false, environment: () => [], status: () => now } }) } as never });
  Object.assign(d.s.store, { ledger: { now: newLedger }, localModels: { now: () => ({ models: [] }) } });
  const read = app(d.s).handlers?.app_control_state;
  assert.ok(read);
  const status = async (): Promise<unknown> => (await read({ by: null } as never, { outside: false, checkRevoked: () => {} }) as { localStatus?: LocalStatus }).localStatus;
  assert.equal(await status(), undefined);
  for (now of [{ id: 'm', state: 'loading' }, { id: 'm', state: 'failed', detail: 'out of memory' }] as LocalStatus[]) assert.deepEqual(await status(), now);
});
