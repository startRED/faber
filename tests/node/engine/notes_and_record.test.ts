// The last what's-new entry the person saw, and the readable record asked for as text or as a file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { app } from '../../../src/engine/app.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { en } from '../../../ui/locales/en.ts';
import { temporaryFolder } from '../temp.ts';
import { libraryWorld } from './library/world.ts';

test('the last notes seen are kept in the data folder for the next start', async () => {
  const dataDir = temporaryFolder('notes-seen');
  const call = { outside: false, checkRevoked: () => {} };
  const handlers = () => app({ dataDir, test: false } as never).handlers!;
  assert.equal(await handlers().notes_seen!({} as never, call), null);
  await handlers().save_notes_seen!({ id: 12 } as never, call);
  assert.equal(await handlers().notes_seen!({} as never, call), 12);
  assert.equal(readFileSync(join(dataDir, 'notes-seen'), 'utf8'), '12');
});

test('the record read as text is the one the export writes to a file', async () => {
  const w = await libraryWorld();
  const saved = JSON.parse(readFileSync(new URL('../../fixtures/conversation-export.json', import.meta.url), 'utf8')) as Conversation;
  w.services.conversations.create(saved as never);
  await w.services.conversations.saved(saved.id);
  await w.store.settings.change((now) => ({ ...now, language: 'en' }));
  const target = join(temporaryFolder('record'), 'record.md');
  Object.assign(w.services, { shell: async () => ({ path: target }) });
  const words = { you: en['export.you'], auto: en['model.auto'], attachments: en['export.attachments'], files: en['export.files'], view: en['view.copied'] };
  assert.equal(await w.run('export_conversation', { id: saved.id, words } as never), true);
  const { markdown } = (await w.run('conversation_markdown', { id: saved.id })) as { markdown: string };
  assert.ok(markdown.includes('Make **a plan**.'));
  assert.equal(markdown, readFileSync(target, 'utf8'));
});
