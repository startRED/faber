// Asking again for an Undo that something else already finished, or that cannot be finished. Ported from
// `engine/tests/tools.rs`.
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { change, open, put, read, refuseWrites, shelf } from './support/tool_depot.ts';
import { SKILL } from './support/tool_files.ts';

const RECEIPT = 'removed/careful/state.json';

test('an Undo that a start or another tool\'s action finished is acknowledged when asked again, and writes nothing', async () => {
  for (const on of [true, false]) {
    for (const another of [false, true]) {
      const { data, root, item, sources } = await shelf();
      const other = { ...item, id: 'other' };
      const store = open(data, { items: [item, other] });
      await store.setEnabled('careful', on, 'person');
      await store.remove('careful', 'person');
      const free = refuseWrites('installed.json');
      await assert.rejects(store.restore('careful'));
      free();
      if (another) {
        await store.installFrom(other, sources);
        await store.setEnabled('other', false, 'person');
      } else await store.prune();
      const [receipt, at] = [read(root, RECEIPT), statSync(join(root, RECEIPT)).mtimeMs];
      assert.ok(!existsSync(join(root, 'removed/careful/files')), 'a finished Undo keeps only its receipt');
      await store.prune();
      assert.deepEqual([read(root, RECEIPT), statSync(join(root, RECEIPT)).mtimeMs], [receipt, at], 'a start does not rewrite it');
      await store.restore('careful');
      assert.equal((await store.installed()).get('careful'), '0123');
      assert.equal(await store.enabled('careful'), on, `on ${on}, another ${another}`);
      if (!another) await store.installFrom(other, sources);
      await store.remove('other', 'person');
      assert.ok(!existsSync(join(root, 'removed/careful')), 'the next removal drops the older receipt');
      await assert.rejects(store.restore('careful'));
    }
  }
});

test('a pending Undo that cannot be finished is never taken for success over a tool installed since', async () => {
  const { root, store, item, sources } = await shelf();
  await store.installFrom(item, sources).catch(() => {});
  put(join(root, 'removed/careful/files/SKILL.md'), 'changed pending copy');
  put(join(root, RECEIPT), JSON.stringify({ commit: '0123', enabled: true, agent: false, restoring: false, restored: false }));
  change(join(root, RECEIPT), { restoring: true });
  await assert.rejects(store.restore('careful'));
  assert.ok(existsSync(join(root, 'removed/careful')));
  assert.equal(await store.enabled('careful'), true);
  assert.equal(read(root, 'plugin/skills/careful/SKILL.md'), SKILL);
});
