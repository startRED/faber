// Deleting a conversation whose file can no longer be understood.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { conversations } from '../../../src/engine/conversations.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { newId } from '../../../src/lib/ids.ts';
import * as native from '../../../src/native/index.ts';
import { sanitizeLedger } from '../../../src/store/ledger.ts';
import { openStore } from '../../../src/store/store.ts';
import { temporaryFolder } from '../temp.ts';

const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;

test('a damaged record is deleted, not mistaken for one that is already gone', async (t) => {
  const dataDir = join(temporaryFolder('damaged-removal'), 'data');
  const opened = async () => {
    const store = await openStore(dataDir, { parts: { sanitizeLedger } });
    const engine = buildModules(
      {
        dataDir, chatDir: `${dataDir}-chat`, installedDataDir: null, test: true, version: '1', clock: testClock(1_000_000), newId, native, store,
        news: eventBus<EngineNews>(() => {}), tell: () => {}, log: () => {}, shell: (async () => {}) as never,
      },
      { conversations, turns: fixed({ busy: () => false, running: () => ({ items: [], revision: 0 }) }), sessions: fixed({ retire: () => {}, live: () => undefined }), helpers: fixed({ leave: () => {}, running: () => [], asking: () => false }), changes: fixed({ mayRemove: async () => {}, blocked: () => false }) },
    );
    return { engine, store };
  };
  const first = await opened();
  const { id } = first.engine.services.conversations.create({ area: 'chat', title: 'Kept' });
  await first.engine.services.conversations.saved(id);
  await first.engine.stop();
  await first.store.close();
  const record = join(dataDir, 'conversations', `${id}.json`);
  writeFileSync(record, '{');
  const second = await opened();
  t.after(async () => {
    await second.engine.stop();
    await second.store.close();
  });
  await second.engine.handlers.remove!({ id }, { outside: false, checkRevoked: () => {} });
  assert.ok(!existsSync(record), 'it does not come back at the next start');
});
