// The pages and drawings of a conversation, asked for from its saved messages.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Message } from '../../../src/shared/model.ts';
import { libraryWorld } from './library/world.ts';

test('visual answers come from the saved messages in Chat and in Projects, the same after a restart, and nothing else is stored', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    for (const area of ['chat', 'project'] as const) {
      const messages = JSON.parse(readFileSync(new URL(`../../fixtures/visual-answers/${vendor}.json`, import.meta.url), 'utf8')) as Message[];
      const first = await libraryWorld();
      first.services.conversations.create({ id: 'v', area, ...(area === 'project' && { projectId: 'p' }), messages });
      await first.services.conversations.saved('v');
      const file = join(first.dataDir, 'conversations', 'v.json');
      const saved = readFileSync(file, 'utf8');
      const answers = await first.run('visual_answers', { id: 'v' } as never);
      assert.equal((answers as unknown[]).length, 4, `${vendor} ${area}`);
      assert.deepEqual(await first.run('visual_answers', { id: 'missing' } as never), []);

      const second = await libraryWorld();
      mkdirSync(join(second.dataDir, 'conversations'), { recursive: true });
      copyFileSync(file, join(second.dataDir, 'conversations', 'v.json'));
      await second.store.refresh();
      assert.deepEqual(await second.run('visual_answers', { id: 'v' } as never), answers);
      assert.equal(readFileSync(file, 'utf8'), saved, 'reading writes no second history');
    }
  }
});
