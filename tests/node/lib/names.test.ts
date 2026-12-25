import assert from 'node:assert/strict';
import { test } from 'node:test';

// Node's own list of the modules of its it has loaded.
const loaded = (): boolean => ['dns', 'dns/promises'].some((name) => (process as unknown as { moduleLoadList: string[] }).moduleLoadList.includes(`NativeModule ${name}`));

test('the engine starts without the system\'s names, and a worker is the first to use them', async () => {
  assert.ok(!loaded(), 'or this test says nothing');
  await import('../../../src/host/serve.ts');
  await import('../../../src/host/tools.ts');
  assert.ok(!loaded(), 'a module of the engine loads `dns`: that holds the start for as long as Windows needs to list its network cards');
  const { namesReady } = await import('../../../src/lib/names.ts');
  let opened = 0;
  const open = async (): Promise<void> => void opened++;
  await Promise.all([namesReady(open), namesReady(open)]);
  await namesReady(open);
  assert.equal(opened, 1);
  assert.ok(!loaded());
});
