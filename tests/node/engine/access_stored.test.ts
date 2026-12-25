// The access levels an earlier run wrote down: a stored Accept edits stays, and a record without a level follows the default.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ApprovalsPlus } from '../../../src/engine/approvals.ts';
import { app } from '../../../src/engine/app.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';
import { projectsBench } from './support/projects.ts';

const root = temporaryFolder('access-stored');

test('a stored Accept edits survives a restart, global or of one conversation, and an old record follows the default', async () => {
  const first = await openDesk({ folder: join(root, 'first') });
  const old = first.s.conversations.create({ area: 'chat', title: 'Old' }).id;
  const own = first.s.conversations.create({ area: 'chat', title: 'Own', access: { level: 'acceptEdits', epoch: 'e', revision: 'r' } }).id;
  for (const id of [old, own]) await first.s.conversations.saved(id);
  assert.equal(first.disk.get(old)?.access, undefined);

  const d = await openDesk({ folder: join(root, 'second'), disk: first.disk, settings: { permissions: 'acceptEdits' } });
  const mode = async (id: string) => {
    await d.s.conversations.open(id);
    return (d.s.approvals as unknown as ApprovalsPlus).mode(id);
  };
  assert.deepEqual([await mode(old), await mode(own)], ['acceptEdits', 'acceptEdits']);
  await d.s.store.settings.change((now) => ({ ...now, permissions: 'ask' }));
  assert.deepEqual([await mode(old), await mode(own)], ['ask', 'acceptEdits']);
});

test('a stricter default erases the saved "always allow" of a conversation that is closed, and a looser one keeps it', async () => {
  const b = await projectsBench({ leaves: [app], around: { shell: (async () => ({})) as never } });
  const closed: Conversation = { id: 'closed', area: 'chat', title: 'Closed', createdAt: 0, updatedAt: 0, messages: [], allowAlways: ['Bash(ls)'], allowAlwaysEpochs: { 'Bash(ls)': 'e' } } as never;
  await b.store.settings.change((now) => ({ ...now, permissions: 'acceptEdits' }));
  await b.store.conversations.write(closed);
  const kept = async () => (await b.store.conversations.read('closed'))?.conversation.allowAlways;
  await b.ask('save_settings', { patch: { permissions: 'dontAsk' } });
  assert.deepEqual(await kept(), ['Bash(ls)']);
  await b.ask('save_settings', { patch: { permissions: 'ask' } });
  assert.equal(await kept(), undefined);
  assert.equal(b.s.conversations.get('closed'), undefined, 'nobody opened it');
});
