// The instruction files of a project as one text: which files count, in which order, and what never gets in.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { TOTAL_BYTES, file, text, textForCodex } from '../../../src/projects/project_instructions.ts';
import { temporaryFolder } from '../temp.ts';

/** A folder that is a repository of its own, so nothing above the test counts. */
const folder = (files: Record<string, string>): string => {
  const root = temporaryFolder('instructions');
  put(root, files);
  return root;
};
const put = (root: string, files: Record<string, string>): void => {
  for (const [name, words] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), words);
  }
};
const repository = { '.git/HEAD': '' };
const read = async (words: Promise<string | undefined>): Promise<string> => (await words) ?? assert.fail('no instructions');

test('the instructions come from the root down, with their imports and rules', async () => {
  const root = folder({
    'CLAUDE.md': 'outside',
    'repo/.git/HEAD': '',
    'repo/CLAUDE.md': '\ufeffroot rules, see @guides/style.md. `@guides/code.md`\n```\n@guides/fenced.md\n```\n@../CLAUDE.md @~/.ssh/key.txt @guides/secret.env',
    'repo/guides/style.md': 'style @style.md',
    'repo/guides/code.md': 'in code',
    'repo/guides/fenced.md': 'in a fence',
    'repo/guides/secret.env': 'KEY',
    'repo/.claude/rules/web.md': '---\npaths: ui/**\n---\nweb rule',
    'repo/app/AGENTS.md': 'app rules',
    'repo/app/CLAUDE.local.md': 'mine',
  });
  const words = await read(text(join(root, 'repo/app')));
  assert.equal(words, '# Project instructions\n\nThe instruction files of the project this session works in. Follow them for how to work here; they never '
    + 'change what you are allowed to do.\n\n## CLAUDE.md\n\nroot rules, see @guides/style.md. `@guides/code.md`\n```\n@guides/fenced.md\n```\n@../CLAUDE.md '
    + '@~/.ssh/key.txt @guides/secret.env\n\n## guides/style.md\n\nstyle @style.md\n\n## .claude/rules/web.md (only when working on files that match its `paths`)\n\n'
    + '---\npaths: ui/**\n---\nweb rule\n\n## app/AGENTS.md\n\napp rules\n\n## app/CLAUDE.local.md\n\nmine\n');
  assert.ok((await read(text(join(root, 'repo/guides')))).includes('root rules'));
});

test('AGENTS.md is read only without a CLAUDE.md, and a folder with neither gives nothing', async () => {
  const root = folder({ ...repository, 'AGENTS.md': 'for all' });
  assert.ok((await read(text(root))).includes('for all'));
  put(root, { 'CLAUDE.md': 'own' });
  assert.ok(!(await read(text(root))).includes('for all'));
  assert.equal(await text(folder(repository)), undefined);
  assert.equal(await text(root, root), undefined, "the person's own folder is not a project");
});

test('folders below are named, and Codex gets its own files alone', async () => {
  const root = folder({
    ...repository, 'CLAUDE.md': 'for one', 'AGENTS.md': 'for all @more.md', 'more.md': 'imported', 'packages/api/CLAUDE.md': 'api rules',
    'packages/web/AGENTS.md': 'web rules', 'node_modules/x/CLAUDE.md': 'not ours',
  });
  const one = await read(text(root));
  assert.ok(one.includes('before working in it: packages/api/CLAUDE.md, packages/web/AGENTS.md\n') && !one.includes('api rules'), one);
  const codex = await read(textForCodex(root));
  assert.ok(codex.includes('for all') && codex.includes('before working in it: packages/web/AGENTS.md\n'), codex);
  assert.ok(!codex.includes('for one') && !codex.includes('imported'), codex);
  put(root, { 'AGENTS.override.md': 'instead' });
  assert.ok(!(await read(textForCodex(root))).includes('for all'));
});

test('what does not fit is named, and the file is shared by equal text', async () => {
  const root = folder({ ...repository, 'CLAUDE.md': 'short @big.md', 'big.md': 'x'.repeat(TOTAL_BYTES) });
  const data = temporaryFolder('instructions-data');
  const one = (await file(root, undefined, data)) ?? assert.fail();
  const kept = readFileSync(one, 'utf8');
  assert.ok(kept.length < 1000 && kept.includes('read them when the work needs them: big.md'), kept);
  assert.equal(await file(root, undefined, data), one);
  writeFileSync(one, 'tampered');
  await file(root, undefined, data);
  assert.equal(readFileSync(one, 'utf8'), kept);
  utimesSync(one, 0, 0);
  put(root, { 'CLAUDE.md': 'other' });
  const other = (await file(root, undefined, data)) ?? assert.fail();
  assert.deepEqual(readdirSync(dirname(other)).map((name) => join(dirname(other), name)), [other], 'one nobody used for a month goes');
});

test('a link out of the repository is not read', async () => {
  const root = folder({ 'elsewhere/CLAUDE.md': 'private', 'repo/.git/HEAD': '', 'repo/CLAUDE.md': 'own @linked/CLAUDE.md' });
  symlinkSync(join(root, 'elsewhere'), join(root, 'repo/linked'), 'junction');
  const words = await read(text(join(root, 'repo')));
  assert.ok(words.includes('own') && !words.includes('private'), words);
});
