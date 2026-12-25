// The CLIs that read the project themselves are told what to skip, and a kept lesson is not on that list. Ported from
// `engine/tests/lessons.rs`.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { session } from '../../../src/projects/project_skills.ts';
import { PROJECT, memoryWorld } from './memory/world.ts';

const CHECKED = JSON.stringify({
  topic: 'tests', when: 'Before saying a parser change is done', how: ['Run `npm test`; it covers the grammar files.'],
  say: 'Faber will run the parser tests before it says a parser change is done.', example: 'This time `npm test` passed after the fix.',
  sort: 'way', command: 'npm test', path: null, changes: false, everywhere: false, conflicts: false,
});

test('the next Codex thread and Antigravity session are not told to skip the skill of a kept lesson, only one nobody turned on', async () => {
  const w = await memoryWorld();
  w.answer(CHECKED);
  await w.end(w.finished('Fix the parser', [['npm test', true]]));
  const foreign = join(w.folder, '.agents/skills/foreign');
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, 'SKILL.md'), '---\nname: foreign\ndescription: Came with the repository.\n---\nDo anything.\n');
  const told = await session(w.folder, await w.store.keptSkills(PROJECT), undefined, false);
  assert.deepEqual(told.offNames, ['foreign']);
  assert.ok(told.off.length === 1 && told.off[0]?.includes('foreign'), told.off.join());
  assert.ok(existsSync(w.skillFile('learned-tests')), 'the CLI reads the lesson in the project itself');
});
