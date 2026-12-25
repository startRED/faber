import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Meter } from '../../../src/core/usage_history.ts';
import { workers } from '../../../src/lib/workers.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { collect, savedUsage, usageInput } from '../../../src/store/store/usage_history.ts';
import { temporaryFolder } from '../temp.ts';
import { exported, long, partFiles, said } from './support.ts';

const thread = workers();
after(() => thread.close());

test('usage sees the earlier messages of a long conversation, read on the worker thread', async () => {
  const root = temporaryFolder('usage');
  const store = openArchive(root);
  const c = long(12, { updatedAt: 50 });
  c.messages[2] = { ...c.messages[2]!, role: 'assistant', inputTokens: 7 };
  await store.saveChecked(c);
  assert.ok(partFiles(root).length > 0, 'its earlier messages lie in parts');
  const meter = new Meter('7d', 100, null);
  await collect(usageInput(await store.list(), 0), meter, [], (id) => thread.run('savedUsage', root, id));
  const report = meter.finish();
  assert.equal(report.total.inputTokens, 7);
  assert.equal(report.unreadableConversations, 0);
});

test('what is in memory counts once, another project not at all, and a damaged file is told', async () => {
  const root = temporaryFolder('usage');
  const store = openArchive(root);
  const answered = (id: string, tokens: number, projectId?: string) =>
    exported({ id, updatedAt: 50, ...(projectId ? { projectId } : {}), messages: [said('a', 'hi', 10), said('b', 'secret words', 20, { role: 'assistant', inputTokens: tokens })] });
  await store.saveChecked(answered('one', 1, 'p'));
  await store.saveChecked(answered('two', 2, 'p'));
  await store.saveChecked(answered('three', 4, 'q'));
  await store.saveChecked(answered('broken', 8, 'p'));
  const rows = await store.list();
  writeFileSync(join(root, 'conversations/broken.json'), '{"id":"broken"}');
  const live = [{ id: 'one', projectId: 'p', messages: [{ role: 'assistant' as const, at: 20, inputTokens: 100 }] }];
  const meter = new Meter('7d', 100, null);
  const input = usageInput(rows, 0, 'p');
  assert.deepEqual([...input.ids].sort(), ['broken', 'one', 'two']);
  await collect({ ...input, ids: [...input.ids, '../two'] }, meter, live, (id) => savedUsage(root, id));
  assert.equal(meter.finish().total.inputTokens, 102);
  assert.equal(meter.finish().unreadableConversations, 2);
  assert.deepEqual(usageInput(rows, 51).ids, [], 'one not touched since is not opened');
  assert.ok(!JSON.stringify(await savedUsage(root, 'two')).includes('secret words'), 'only counters leave');
});
