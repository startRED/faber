// Installs real catalog tools from their own pins and takes them through every change, in a new folder it deletes at the end.
// Not a unit test: it uses the network, and starts no program. Run by hand:
//   node tests/node/projects/real_install.ts <an existing folder> [catalog id...]
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recover, removeOld, run } from '../../../src/projects/tools/moving.ts';
import { tools } from '../../../src/projects/tools.ts';

const [parent, ...asked] = process.argv.slice(2);
if (parent === undefined) throw new Error('Say which folder to work in.');
const ids = asked.length > 0 ? asked : ['systematic-debugging'];
const base = mkdtempSync(join(realpathSync(parent), 'real-install-'));
const say = (text: string): void => console.log(`${(performance.now() / 1000).toFixed(1)} s  ${text}`);
try {
  const [data, storage] = [join(base, 'data'), join(base, 'Faber-storage')];
  mkdirSync(data);
  mkdirSync(storage);
  writeFileSync(join(storage, '.faber-owner'), data);
  const store = tools({ data, reach: { version: '0.0.0-proof' } });
  const checked = async (): Promise<string[]> => [...((await store.prune()) ?? assert.fail('the store cannot be checked'))].sort();
  for (const id of ids) {
    const item = store.items.find((one) => one.id === id) ?? assert.fail(`${id} is not in the catalog`);
    await store.install(item, 'person');
    say(`${id} installed from ${item.repo} at ${item.commit.slice(0, 12)}`);
    await store.setEnabled(id, false, 'person');
    await store.remove(id, 'person');
    await store.restore(id);
    assert.equal(await store.enabled(id), false);
    await store.setEnabled(id, true, 'person');
    // As Catalog opens: the receipt of a finished Undo holds back a replacement.
    await store.clearRemovedForCatalog();
    await store.replace(await store.capture(id));
    say(`${id} switched, removed, brought back and replaced`);
  }
  assert.deepEqual(await checked(), [...ids].sort());
  // A replacement keeps the old copy, and a tool with one does not move.
  rmSync(join(data, 'tools/replacements'), { recursive: true });
  assert.equal(await recover(data), undefined);
  const outcome = await run(data, storage);
  assert.deepEqual([outcome.moved, outcome.left, outcome.stopped], [[...ids].sort(), [], null]);
  assert.deepEqual(await checked(), [...ids].sort());
  await removeOld(data);
  say(`moved ${outcome.bytes} bytes to the other folder`);
  for (const id of ids) await store.remove(id, 'person');
  await store.clearRemoved();
  assert.deepEqual(await checked(), []);
  for (const root of [join(data, 'tools'), join(storage, 'tools')]) {
    for (const shelf of ['plugin/skills', 'servers', 'plugins', 'runtimes', 'disabled', 'removed']) {
      assert.deepEqual(existsSync(join(root, shelf)) ? readdirSync(join(root, shelf)) : [], [], `${root} ${shelf}`);
    }
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('.') && name !== '.kits-lock'), []);
  }
  say('removed, and nothing of them is left');
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 5 });
}
