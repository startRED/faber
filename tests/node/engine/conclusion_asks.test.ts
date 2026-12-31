// Which refusals of a conclusion are asked about again, and what the request to fold the notes may say.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Message, ToolUse } from '../../../src/shared/model.ts';
import { JOBS } from '../../../src/worker/jobs.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('conclusion-asks');
let desks = 0;
const wrote = { id: 'w', name: 'Write', input: { file_path: 'a.html' }, ok: true } as ToolUse;

const desk = async (state?: unknown) => {
  let looks = 0;
  const workers = {
    async run(name: keyof typeof JOBS, ...args: never[]): Promise<unknown> {
      try {
        return name === 'foldState' && state !== undefined ? state : await (JOBS[name] as (...args: never[]) => unknown)(...args);
      } finally {
        if (name === 'foldState') looks += 1;
      }
    },
  };
  const d = await openDesk({ folder: join(root, `${(desks += 1)}`), world: { workers } as never });
  Object.assign(d.s.store, { decisions: { read: async () => [] } });
  d.around.automatic.add('conclude').add('foldNotes');
  mkdirSync(join(d.project, '.faber'), { recursive: true });
  const ends = async (id: string, more: Partial<Message>, looked = true): Promise<void> => {
    const { reply } = d.s.turns.current(id) as { reply: string };
    const before = looks;
    d.says(id, { type: 'text', text: 'Finished.' });
    d.s.conversations.message(id, reply, (m) => void Object.assign(m, more));
    d.done(id);
    if (looked) await until(() => looks > before);
    await settled();
  };
  const asks = (id: string): string[] => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.wake?.why === 'wake.conclusion').map((m) => m.text);
  return { ...d, ends, asks };
};

test('after the one reminder, only a refusal of the proof brings another', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  d.s.conversations.edit(id, 'turns', (c) => void delete (c.messages[0] as Message).wake);
  await d.ends(id, { tools: [wrote] });
  assert.equal(d.asks(id).length, 1, 'the reminder of a missing conclusion');
  await d.ends(id, { conclusionError: 'error.wrapUp.outcome' }, false);
  await new Promise((done) => setTimeout(done, 50));
  await settled();
  assert.equal(d.asks(id).length, 1, 'any other rejected block keeps the one reminder');
});

test('a note’s file name cannot add an instruction line to the request to fold it, and topic notes are not folded', async () => {
  const over = [{ path: '.faber/tasks/line\nbreak.md', size: 9000, target: 8192 }];
  const named = await desk({ over, present: [] });
  const { id } = await named.working('project');
  await named.ends(id, { tools: [wrote, { ...wrote, input: { file_path: over[0]?.path } }] });
  const [asked] = named.asks(id);
  const fold = asked?.split('\n').filter((line) => line.includes('.faber/tasks')) ?? [];
  assert.equal(fold.length, 1);
  assert.match(fold[0] ?? '', /^Fold \.faber\/tasks\/line\\nbreak\.md \(8\.8 KB, target 8 KB\)/);

  const real = await desk();
  mkdirSync(join(real.project, '.faber/notes'));
  writeFileSync(join(real.project, '.faber/notes/big.md'), 'y'.repeat(13 * 1024));
  const other = await real.working('project');
  await real.ends(other.id, { tools: [wrote] });
  assert.doesNotMatch(real.asks(other.id).join('\n'), /Fold/);
});
