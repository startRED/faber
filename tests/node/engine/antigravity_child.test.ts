// A lead starts a conversation on Antigravity in its project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plans } from '../../../src/engine/plans.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, until } from './support/desk.ts';

test('a Claude lead starts an Antigravity child in a project with three connected AIs, and it is its child', async (t) => {
  const d = await openDesk({ folder: temporaryFolder('agy-child'), replaced: { siblings, plans } });
  t.after(() => d.engine.stop());
  d.around.vendors = ['claude', 'codex', 'gemini'];
  const { id } = await d.working('project');
  const input = { title: 'Check the result', brief: 'Run the tests.', ai: 'antigravity', model: 'gemini-helium' };
  const before = d.commands.length;
  d.says(id, { type: 'conversationCall', id: 'child', input } as never);
  await until(() => d.commands.slice(before).some(({ command }) => command.kind === 'helperReply'));
  const answer = d.commands.find(({ command }) => command.kind === 'helperReply')!.command as { ok: boolean; text: string };
  assert.ok(answer.ok, answer.text);
  const child = [...d.s.conversations.loaded()].find((c) => c.title === 'Check the result')!;
  assert.deepEqual([child.startedBy, child.choice?.vendor, child.area, child.projectId], [id, 'gemini', 'project', 'p']);
});
