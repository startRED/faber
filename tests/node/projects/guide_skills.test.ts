// Faber's own skills as a session gets them: written into the guide folder, named to a CLI without plugins, and keeping the
// rules each one exists for.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { note, ORIGINAL_SKILLS, originalSkill, plugin } from '../../../src/projects/guide.ts';
import { frontValue, standaloneSkill } from '../../../src/projects/project_skills/front.ts';
import { temporaryFolder } from '../temp.ts';

const has = (text: string, ...words: string[]): void => {
  for (const word of words) assert.ok(text.includes(word), `missing: ${word}`);
};

/** The skill is written whole, written again when changed, listed in one short line and pointed to without its body. */
const reaches = async (name: string, bodyHeading: string, limit: number): Promise<{ skill: string; fallback: string }> => {
  const data = temporaryFolder('guide-skills');
  const root = (await plugin(data, 'pt-BR'))!;
  const file = join(root, 'skills', name, 'SKILL.md');
  const skill = readFileSync(file, 'utf8');
  assert.equal(skill, await originalSkill(name));
  standaloneSkill(skill);
  assert.equal(frontValue(skill, 'name'), name);
  assert.ok((frontValue(skill, 'description') ?? '').length <= 160 && frontValue(skill, 'description') !== undefined);
  assert.ok(skill.length < limit, `${name} has ${skill.length} characters`);
  writeFileSync(file, 'tampered');
  assert.equal(await plugin(data, 'pt-BR'), root);
  assert.equal(readFileSync(file, 'utf8'), skill);
  const line = (await note({ kind: 'index', dir: root, language: 'pt-BR' }))!;
  assert.ok(line.includes(`${name}/SKILL.md`), `a session without plugins is told of ${name}`);
  assert.ok(!line.includes(bodyHeading));
  return { skill, fallback: (await note({ kind: 'text', language: 'pt-BR' }))! };
};

test('the project notes skill reaches native and index sessions without a catalog install', async () => {
  const { skill, fallback } = await reaches('project-notes', "# A project's linked notes", 10_000);
  for (const word of ['.faber/notes/index.md', '.faber/decisions.md', 'backticks']) has(skill, word), has(fallback, word);
});

test('the Roblox skill reaches native and index sessions without a catalog install', async () => {
  const { skill, fallback } = await reaches('roblox-game-dev', '## Choose a source of truth', 10_000);
  for (const word of ['list_roblox_skills', 'get_roblox_skill', 'Catalog skill']) has(skill, word), has(fallback, word);
});

test('the frontend and workflow skills reach sessions without a catalog install and keep their proof rules', async () => {
  const data = temporaryFolder('guide-skills');
  const root = (await plugin(data, 'en'))!;
  rmSync(join(root, 'skills/workflow-proof'), { recursive: true });
  assert.equal(await plugin(data, 'en'), root);
  assert.ok(existsSync(join(root, 'skills/workflow-proof/SKILL.md')), 'an existing guide gains a skill it lacks');
  const line = (await note({ kind: 'index', dir: root, language: 'en' }))!;
  has(line, 'frontend-craft/SKILL.md', 'frontend-proof/SKILL.md', 'workflow-proof/SKILL.md', 'even one HTML file', 'before saying a page or screen is done');
  assert.ok(!line.includes('Khronos'));
  for (const name of ['frontend-craft', 'frontend-proof', 'workflow-proof']) {
    const skill = await originalSkill(name);
    standaloneSkill(skill);
    assert.equal(frontValue(skill, 'name'), name);
    assert.ok(skill.length < 13_000, `${name} has ${skill.length} characters`);
  }
  has(await originalSkill('frontend-craft'), '## A new screen with no design system', '## Pages that teach');
  const proof = await originalSkill('frontend-proof');
  has(proof, '--headless', 'width="390"', 'else a desktop and a 390 px phone', '`<look>` is `.faber/verify/look` inside the working folder',
    'sending its output to a file in `<look>`', 'try the next way above', 'isolated data by default', 'latest actual running build',
    'Screen control grants no extra', 'no reproducible in-scope');
  assert.ok(!proof.includes('In Faber itself') && !proof.includes('<temp>'));
  const fallback = (await note({ kind: 'text', language: 'en' }))!;
  has(fallback, 'frontend-craft', 'frontend-proof', 'media-craft', 'media-proof', 'isolated data by default');
  assert.ok(fallback.includes('Long and open work') && !fallback.includes('GOV.UK'), 'only the guides the instructions name go whole');
});

test('the media skills carry the natural voice recipe, recorded sounds and a proof that never stops the job', async () => {
  assert.ok(ORIGINAL_SKILLS.includes('media-craft') && ORIGINAL_SKILLS.includes('media-proof'));
  has(await originalSkill('media-craft'), 'Never force a duration', 'natural speed', 'resampler=soxr', 'word_timestamps', 'Never synthesize music',
    'FluidSynth', 'Kenney', 'linear=true', 'normalization_type', '0.85 s', 'Never ask for their voice', 'The request always wins');
  has(await originalSkill('media-proof'), '`<listen>` is `.faber/verify/listen` inside the working folder', '0.6 s inside a sentence', 'speechmos',
    'never pass or fail delivery on a score alone', 'never stops the job');
  const root = (await plugin(temporaryFolder('guide-skills'), 'en'))!;
  has((await note({ kind: 'index', dir: root, language: 'en' }))!, 'media-craft/SKILL.md', 'media-proof/SKILL.md', 'narration');
});
