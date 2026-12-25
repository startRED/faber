// What the person reviews and changes in a project's notes, by any spelling of its folder, and what keeps a change from
// landing somewhere else.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, edit, list } from '../../../../src/store/project_memory.ts';
import { temporaryFolder } from '../../temp.ts';
import { change, fails, link, project, put, text } from './support.ts';

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '../../../fixtures/project-memory/files.json'), 'utf8')) as {
  files: string[];
  text: string;
  entries: { line: number; text: string }[];
};
const everyKind = (): Record<string, string> => Object.fromEntries(fixture.files.map((path) => [path, fixture.text]));

test('every kind of note of a project is listed, nested ones too, each with whose it is', async () => {
  const found = await list(project(everyKind()));
  assert.equal(found.incomplete, false);
  assert.deepEqual(found.files.map((f) => f.path).sort(), [...fixture.files].sort());
  for (const file of found.files) {
    assert.deepEqual(file.entries.map(({ line, text }) => ({ line, text })), fixture.entries, file.path);
    assert.equal(file.source, file.path.startsWith('.faber/') ? 'faber' : file.path.includes('AGENTS') ? 'codex' : 'claude', file.path);
    assert.ok(!file.tooLarge && file.revision, file.path);
  }
});

test('a project under a linked parent, or picked by a path with parent steps, is listed and edited', async () => {
  const base = temporaryFolder('spelled');
  const root = join(base, 'physical', 'project');
  for (const [path, words] of Object.entries(everyKind())) put(root, path, words);
  mkdirSync(join(root, 'child'));
  mkdirSync(join(base, 'hop'));
  link(join(base, 'physical'), join(base, 'linked'));
  const spellings = [join(base, 'linked', 'project'), `${base}/hop/../physical/project`, `${root}/child/..`, `${base}/./physical/project`];
  for (const [i, spelled] of spellings.entries()) {
    const file = (await list(spelled)).files.find((f) => f.path === 'CLAUDE.md')!;
    await edit(spelled, change(file, 0, { text: `Changed through spelling ${i}.` }));
    assert.match(text(root, 'CLAUDE.md'), new RegExp(`Changed through spelling ${i}\\.`), spelled);
  }
});

test('a project picked by its short Windows name is listed and edited', { skip: process.platform !== 'win32' }, async (t) => {
  const base = temporaryFolder('short');
  const root = join(base, 'MEMORY-PROJECT-LONG-FOLDER');
  put(root, 'CLAUDE.md', 'Keep local.\n');
  const short = join(base, 'MEMORY~1');
  try {
    assert.equal(realpathSync.native(short), realpathSync.native(root));
  } catch {
    return t.skip('this volume makes no short names');
  }
  const [file] = (await list(short)).files;
  await edit(short, change(file!, 0, { text: 'Changed.' }));
  assert.equal(text(root, 'CLAUDE.md'), 'Changed.\n');
});

test('an edit is refused when the project folder or one above it was replaced since the list was read', async () => {
  for (const ancestor of [false, true])
    for (const linked of [false, true]) {
      const base = temporaryFolder('replaced');
      const parent = join(base, 'parent');
      const root = join(parent, 'project');
      put(root, 'CLAUDE.md', 'Keep local.\n');
      const [file] = (await list(root)).files;
      const target = ancestor ? parent : root;
      renameSync(target, join(base, 'moved'));
      const replacement = linked ? join(base, 'outside') : target;
      const theirs = ancestor ? join(replacement, 'project') : replacement;
      put(theirs, 'CLAUDE.md', 'Keep local.\n');
      if (linked) link(replacement, target);
      const why = linked && !ancestor ? 'error.memory.refused' : 'error.memory.changed';
      await assert.rejects(edit(root, change(file!, 0, { text: null })), fails(why), `ancestor=${ancestor}, linked=${linked}`);
      assert.equal(text(theirs, 'CLAUDE.md'), 'Keep local.\n');
    }
});

test('a read-only note refuses to be edited or deleted', async () => {
  for (const words of [null, 'Changed.']) {
    const root = project({ 'CLAUDE.md': 'Keep local.\n' });
    const [file] = (await list(root)).files;
    chmodSync(join(root, 'CLAUDE.md'), 0o444);
    try {
      await assert.rejects(apply(root, change(file!, 0, { text: words })), fails('error.memory.readOnly'), String(words));
    } finally {
      chmodSync(join(root, 'CLAUDE.md'), 0o666);
    }
    assert.equal(text(root, 'CLAUDE.md'), 'Keep local.\n');
  }
});

test('an edit leaves the byte order mark, the mixed line ends, the blank lines and a missing last line end as they were', async () => {
  const words = '\ufeff# Rules\r\n\r\nA paragraph.\n\n- One.\r\n\r\n- Last.';
  const root = project({ 'CLAUDE.md': words });
  let [file] = (await list(root)).files;
  assert.equal(file!.entries.length, 3);
  await edit(root, change(file!, 0, { text: 'Changed paragraph.' }));
  const expected = words.replace('A paragraph.', 'Changed paragraph.');
  assert.equal(text(root, 'CLAUDE.md'), expected);
  [file] = (await list(root)).files;
  await edit(root, change(file!, 2, { text: '- Changed last.' }));
  assert.equal(text(root, 'CLAUDE.md'), expected.replace('- Last.', '- Changed last.'));
});

test('a note of very many short entries stops at 4096, says the list is not all, and keeps the line numbers', async () => {
  const found = await list(project({ '.github/AGENTS.md': '- a\n'.repeat(20_000) }));
  assert.equal(found.incomplete, true);
  const { entries } = found.files[0]!;
  assert.deepEqual([entries.length, entries.at(-1)!.line], [4096, 4096]);
});
