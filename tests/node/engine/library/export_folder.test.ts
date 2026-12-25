// An export names the files of the conversation by the folder it works in, never by where that folder is on this PC.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Message } from '../../../../src/shared/model.ts';
import { temporaryFolder } from '../../temp.ts';
import { libraryWorld } from './world.ts';

test("an export renames the chat's folder, the project's or the separate copy's to its own name", async () => {
  const project = temporaryFolder('Project Folder');
  const chosen = temporaryFolder('Chat Folder');
  const copy = temporaryFolder('Copy Folder');
  const w = await libraryWorld([{ id: 'p', name: 'Project', path: project, separateCopies: true }]);
  const cases = [
    { id: 'chat', area: 'chat', workingFolder: chosen },
    { id: 'project', area: 'project', projectId: 'p' },
    { id: 'copied', area: 'project', projectId: 'p', copy: { path: copy, branch: 'faber/x', root: project, sub: '' } },
  ] as const;
  for (const one of cases) {
    const root = 'copy' in one ? copy : 'workingFolder' in one ? chosen : project;
    const slashed = root.replaceAll('\\', '/');
    const said: Message = { id: 'a', role: 'assistant', vendor: 'claude', status: 'done', at: 1, text: `\`${slashed}/sub/report.md\`` };
    w.services.conversations.create({ ...one, title: one.id, messages: [said] } as never);
    const { markdown } = (await w.run('conversation_markdown', { id: one.id })) as { markdown: string };
    const name = slashed.split('/').at(-1)!;
    assert.ok(markdown.includes(`\`${name}/sub/report.md\``), `${one.id}: ${markdown}`);
    assert.ok(!markdown.includes(slashed), markdown);
  }
});
