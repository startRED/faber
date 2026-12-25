// A working folder whose name ends in a dot or a space, which Windows reads as another folder unless spelled literally.
// Ported from `engine/tests/visual_files.rs`.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { capture, pin } from '../../../src/projects/visual.ts';
import { checkedFolder } from '../../../src/store/permissions.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const base = temporaryFolder('verbatim');
const held: { close(): void }[] = [];
afterEach(() => held.splice(0).forEach((root) => root.close()));
const literal = (at: string): string => `\\\\?\\${at}`;

test('an absolute edit into a folder named with a final dot or space never captures the folder spelled without it', { skip: process.platform !== 'win32' }, async () => {
  for (const [name, plain] of [['safe.\\nested', 'safe\\nested'], ['dot.', 'dot'], ['space ', 'space']] as const) {
    const [root, outside] = [join(base, name), join(base, plain)].map(literal) as [string, string];
    for (const [folder, text] of [[root, 'untouched inside'], [outside, 'edited outside']] as const) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(`${folder}\\page.html`, text);
    }
    const checked = (await checkedFolder(root)) ?? assert.fail(name);
    const pinned = (await pin(checked)) ?? assert.fail(name);
    held.push(pinned);
    // A program that asks Windows by this spelling writes into the other folder; Node itself keeps the literal name.
    const candidate = `${root}\\page.html`.slice(4);
    const reply = { id: 'one', role: 'assistant', text: '', at: 1 } as Message;
    const snapshot = async (path: string): Promise<void> => {
      reply.tools = [{ id: 'edit', name: 'Edit', input: { file_path: path }, ok: true } as ToolUse];
      await capture([reply], pinned, 'edit');
    };
    await snapshot(candidate);
    assert.deepEqual(reply.visualFiles ?? [], [], `${name}: an untouched file was captured`);
    await snapshot('page.html');
    assert.equal(reply.visualFiles?.[0]?.source, 'untouched inside', name);
  }
});
