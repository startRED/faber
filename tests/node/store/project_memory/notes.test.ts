// The list of a project's notes and the person's edits, on real folders with real links.
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type HeldFile, openMemoryDirectory } from '../../../../src/native/index.ts';
import { appendApproved, apply, edit, hasNotesIndex, keptForCard, list, listFaber, readAdoptedSource, removes, revision, writeFaberFile } from '../../../../src/store/project_memory.ts';
import { editWith } from '../../../../src/store/project_memory/edit.ts';
import { noteTarget } from '../../../../src/store/project_memory/entries.ts';
import { Project, checkOpened, normal, readUpTo } from '../../../../src/store/project_memory/folder.ts';
import { scan } from '../../../../src/store/project_memory/scan.ts';
import { createNote, replaceNote } from '../../../../src/store/project_memory/write.ts';
import { temporaryFolder } from '../../temp.ts';
import { DECISIONS, change, fails, keep, link, listed, project, put, text } from './support.ts';

const [REFUSED, CHANGED] = [fails('error.memory.refused'), fails('error.memory.changed')];
const windows = { skip: process.platform !== 'win32' };
const BROKEN = Uint8Array.of(0xff, 0x00);
const all = (root: string, places: string[] = []) => scan(root, places, false);
const notes = (root: string) => scan(root, [], true);
const paths = (found: { files: { path: string }[] }): string[] => found.files.map((file) => file.path);

test('what a link to a CLI folder points at is never listed, picked as a project or edited', async () => {
  for (const name of ['.claude', '.codex', 'relocated-profile']) {
    const base = temporaryFolder('linked');
    const root = join(base, 'repo');
    put(root, 'profile/CLAUDE.md', 'Global instructions.\n');
    // Listed before the folder became private: it must stop being editable too.
    const file = (await all(root)).files[0]!;
    link(join(root, 'profile'), join(base, 'home', name));
    const places = [normal(join(base, 'home', name))];
    assert.deepEqual((await all(root, places)).files, []);
    await assert.rejects(all(join(root, 'profile'), places), REFUSED);
    await assert.rejects(editWith(root, change(file, 0, { text: 'Changed.' }), places), REFUSED);
    assert.equal(text(root, 'profile/CLAUDE.md'), 'Global instructions.\n');
  }
});

test('a folder with too many files never hides the notes, and the nearest instructions come before the far ones', async () => {
  const root = project({ 'CLAUDE.md': 'Root.\n', '.claude/CLAUDE.md': 'Hidden.\n', '.faber/rules.md': '- One.\n', '.faber/notes/index.md': '# Map\n', 'zz/deep/CLAUDE.md': 'Far.\n', 'a/CLAUDE.md': 'Near.\n' });
  mkdirSync(join(root, 'zz/many'));
  for (let n = 0; n < 60; n++) writeFileSync(join(root, 'zz/many', `${n}.txt`), '');
  const found = await scan(root, [], false, 40);
  assert.deepEqual([paths(found), found.incomplete], [['.claude/CLAUDE.md', '.faber/notes/index.md', '.faber/rules.md', 'CLAUDE.md', 'a/CLAUDE.md', 'zz/deep/CLAUDE.md'], true]);
  assert.deepEqual([paths(await all(root)).length, (await all(root)).incomplete], [6, false], 'each note is listed once');
});

test('the packages of a Python kept inside the project are not searched for notes', async () => {
  const root = project({ 'env/pyvenv.cfg': '', 'env/CLAUDE.md': 'Mine.\n', 'env/Lib/site-packages/x/CLAUDE.md': 'Theirs.\n', 'py/python.exe': '', 'py/Lib/AGENTS.md': 'Theirs.\n' });
  assert.deepEqual(paths(await all(root)), ['env/CLAUDE.md']);
});

test('a private override of Codex is not even read to choose the active file', async () => {
  const root = project({ 'AGENTS.md': 'Project instructions.\n' });
  const file = (await all(root)).files[0]!;
  put(root, 'AGENTS.override.md', BROKEN);
  const places = [normal(join(root, 'AGENTS.override.md'))];
  await assert.rejects(all(root, places), REFUSED);
  await assert.rejects(editWith(root, change(file, 0, {}), places), REFUSED);
  assert.equal(text(root, 'AGENTS.md'), 'Project instructions.\n');
  put(root, 'AGENTS.override.md', ' \n');
  assert.deepEqual(paths(await all(root)), ['AGENTS.md'], 'an override that says nothing is no override');
  put(root, 'AGENTS.override.md', 'Mine.\n');
  assert.deepEqual(paths(await all(root)), ['AGENTS.override.md']);
  await assert.rejects(edit(root, change(file, 0, { text: 'Changed.' })), CHANGED);
});

test('the CLI folders stay private below a linked home, by a dotted path and when they are the project', async () => {
  const base = temporaryFolder('home');
  put(base, 'physical/home/.claude/CLAUDE.md', BROKEN);
  link(join(base, 'physical'), join(base, 'linked'));
  assert.deepEqual((await all(join(base, 'linked/home'), [normal(join(base, 'linked/home/.claude'))])).files, []);

  const root = project();
  const closed = ['person/.claude', 'person/.codex', 'profiles/agent'];
  for (const dir of closed) for (const name of ['CLAUDE.md', 'AGENTS.md']) put(root, `${dir}/${name}`, BROKEN);
  const places = closed.map((dir) => normal(join(root, dir)));
  assert.deepEqual((await all(root, places)).files, []);
  for (const dir of closed) {
    await assert.rejects(all(join(root, dir), places), REFUSED);
    await assert.rejects(all(`${root}/${dir.replace('/', '/./')}`, places), REFUSED);
    await assert.rejects(all(`${root}/${dir}/.`, places), REFUSED);
  }
  await assert.rejects(all('relative'), REFUSED);
  link(join(root, 'person'), join(root, 'alias'));
  await assert.rejects(all(join(root, 'alias')), REFUSED, 'the project itself is never a link');
  await assert.rejects(all(`${join(root, 'alias')}/.`), REFUSED);
});

test('each note has a size of its own, and only what is over it is marked', async (t) => {
  t.mock.method(performance, 'now', () => 0);
  const root = project();
  for (const [size, over] of [[7, false], [8, false], [9, true]] as const) {
    put(root, DECISIONS, 'x'.repeat(size * 1024));
    assert.deepEqual((await listed(root)).overLimit, over ? [size * 1024, 8 * 1024] : null);
  }
  const targets = { 'rules.md': 3, 'taste.md': 1, 'lessons.md': 2, 'tasks/next.md': 6, 'notes/index.md': 6, 'notes/a.md': 12 };
  for (const [name, target] of Object.entries(targets)) put(root, `.faber/${name}`, 'x'.repeat(target * 1024 + 1));
  const found = await list(root);
  assert.equal(found.incomplete, false);
  for (const [name, target] of Object.entries(targets)) {
    const file = found.files.find((one) => one.path === `.faber/${name}`);
    assert.ok(file, name);
    assert.deepEqual(file.overLimit, [target * 1024 + 1, target * 1024], name);
  }
  assert.deepEqual([noteTarget('sub/.faber/decisions.md'), noteTarget('sub/decisions.md'), noteTarget('.faber/tasks/a.txt')], [8 * 1024, undefined, undefined]);
  await assert.rejects(apply(root, change(await listed(root, '.faber/rules.md'), 0, {})), REFUSED, 'the rules are written by Faber alone');
  put(root, 'CLAUDE.md', 'x'.repeat(256 * 1024 + 1));
  const { tooLarge, revision: none, entries } = await listed(root, 'CLAUDE.md');
  assert.deepEqual([tooLarge, none, entries], [true, '', []]);
});

test("Faber's own list opens nothing else of a big project, and leaves out a note it cannot read", async () => {
  const root = project({ [DECISIONS]: '- Use Postgres [by AI]\n', 'CLAUDE.md': BROKEN, 'AGENTS.md': BROKEN });
  for (let i = 0; i < 300; i++) put(root, `big/${i}/CLAUDE.md`, '');
  const found = await notes(root);
  assert.deepEqual([paths(found), found.incomplete], [[DECISIONS], false]);
  await assert.rejects(all(root), fails('error.memory.read'));

  const broken = project({ '.faber/taste.md': BROKEN, '.faber/plans/one.md': '- A plan\n' });
  const partial = await notes(broken);
  assert.deepEqual([paths(partial), partial.incomplete], [['.faber/plans/one.md'], true]);
  assert.deepEqual(await notes(project()), { files: [], incomplete: false });
  const older = ['plans', 'recipes', 'learning', 'memory'].map((name) => `.faber/${name}.md`);
  assert.deepEqual(paths(await listFaber(project(Object.fromEntries(older.map((path) => [path, '- Older note\n']))))), older.toSorted());
});

test('the list reports an incomplete scan at five seconds', async (t) => {
  const root = project({ [DECISIONS]: '- A decision\n' });
  t.mock.method(performance, 'now', () => 5_000).mock.mockImplementationOnce(() => 0);
  assert.deepEqual(await all(root), { files: [], incomplete: true });
});

test('the list stops at its number of files, and says so', async (t) => {
  // It also stops after 5 seconds, which a busy PC can reach before the 256 files.
  t.mock.method(performance, 'now', () => 0);
  const root = project();
  for (let i = 0; i < 300; i++) put(root, `.faber/tasks/${i}.md`, '- Task\n');
  const found = await listFaber(root);
  assert.deepEqual([found.files.length, found.incomplete], [256, true]);
});

test('nothing from outside comes in through a link', async () => {
  const base = temporaryFolder('outside');
  put(base, 'outside/decisions.md', '- Secret [by AI]\n');
  link(join(base, 'outside'), join(base, 'linked/.faber'));
  assert.deepEqual((await notes(join(base, 'linked'))).files, []);
  link(join(base, 'outside'), join(base, 'project/.faber/decisions'));
  assert.deepEqual((await notes(join(base, 'project'))).files, []);
  linkSync(join(base, 'outside/decisions.md'), join(base, 'project/.faber/taste.md'));
  assert.deepEqual((await notes(join(base, 'project'))).files, [], 'nor by a second name');
  await assert.rejects(writeFaberFile(join(base, 'linked'), 'rules.md', Buffer.from('x')), REFUSED);
  assert.deepEqual(readdirSync(join(base, 'outside')), ['decisions.md']);
});

test('at every point of a save the name holds the old words or the new ones', async () => {
  const root = project({ 'CLAUDE.md': 'Original.\n' });
  const path = join(root, 'CLAUDE.md');
  const seen: string[] = [];
  using dir = await openMemoryDirectory(realpathSync(root));
  await replaceNote(dir, 'CLAUDE.md', Buffer.from('Replacement.\n'), revision('Original.\n'), (stage) => {
    if (stage === 'checked') assert.throws(() => writeFileSync(path, 'Another program.\n'), 'nobody can write between the last check and the move');
    seen.push(`${stage} ${readFileSync(path, 'utf8')}`);
  });
  assert.deepEqual(seen, ['created Original.\n', 'prepared Original.\n', 'checked Original.\n', 'installed Replacement.\n']);
  assert.deepEqual(readdirSync(root), ['CLAUDE.md']);
  const late = replaceNote(dir, 'CLAUDE.md', Buffer.from('Third.\n'), revision('Replacement.\n'), (stage) => {
    if (stage === 'prepared') writeFileSync(path, 'Another program.\n');
  });
  await assert.rejects(late, CHANGED);
  assert.deepEqual([readFileSync(path, 'utf8'), readdirSync(root)], ['Another program.\n', ['CLAUDE.md']]);
});

const MARKED = '- Use SQLite for the cache. [by AI]\n- Keep the old export, it is\n  what customers use. [By Person]\n- Ship on Fridays\n- Drop the beta flag [by AI, reviewed]\n- Mixed [by AI] words\n- Odd [by robot]\n- Twice [by AI, reviewed, x]\n';

test('the author of a decision is its mark, and never a guess', async () => {
  const root = project({ [DECISIONS]: MARKED, 'CLAUDE.md': '- Note [by AI]\n' });
  const file = await listed(root);
  assert.deepEqual(
    file.entries.map((e) => [e.author, e.reviewed, e.body]),
    [
      ['ai', false, '- Use SQLite for the cache.'],
      // A person's mark with no record is an agent's claim.
      ['ai', false, '- Keep the old export, it is\n  what customers use.'],
      [undefined, false, undefined],
      ['ai', false, '- Drop the beta flag'],
      [undefined, false, undefined],
      [undefined, false, undefined],
      [undefined, false, undefined],
    ],
  );
  assert.equal(file.entries[0]!.text, '- Use SQLite for the cache. [by AI]');
  assert.deepEqual(file.entries.map((e) => e.line), [1, 2, 4, 5, 6, 7, 8]);
  assert.equal((await listed(root, 'CLAUDE.md')).entries[0]!.author, undefined, 'only the list of decisions has authors');
});

test('a Keep writes nothing in the project and holds only while the words are the same', async () => {
  const root = project({ [DECISIONS]: MARKED, 'CLAUDE.md': '- Note [by AI]\n' });
  const file = await listed(root);
  for (const i of [2, 4, 5, 6]) await assert.rejects(keep(root, file, i), REFUSED);
  await assert.rejects(keep(root, await listed(root, 'CLAUDE.md'), 0), REFUSED);
  const [first, person, old] = [await keep(root, file, 0), await keep(root, file, 1), await keep(root, file, 3)];
  assert.equal(text(root, DECISIONS), MARKED);
  assert.deepEqual((await listed(root, DECISIONS, [first])).entries.map((e) => e.reviewed), [true, false, false, false, false, false, false]);
  const theirs = (await listed(root, DECISIONS, [person])).entries[1]!;
  assert.deepEqual([theirs.author, theirs.reviewed], ['person', false]);
  assert.equal((await listed(root, DECISIONS, [old])).entries[3]!.reviewed, true);
  put(root, DECISIONS, MARKED.replace('SQLite', 'Postgres'));
  const after = (await listed(root, DECISIONS, [first])).entries[0]!;
  assert.deepEqual([after.author, after.reviewed], ['ai', false]);
  await assert.rejects(keep(root, file, 0), CHANGED, 'nobody keeps words they did not see');
});

test("words the person writes and marks as theirs are recorded as theirs, with the note's line ends", async () => {
  const root = project({ [DECISIONS]: '- Old decision. [by AI]\r\n- Second [by AI]\r\n', 'src/lib.rs': '' });
  assert.equal(await apply(root, change(await listed(root), 0, { text: '- Still open. [by AI]' })), undefined);
  const record = await apply(root, change(await listed(root), 0, { text: '- Preserve `src/lib.rs`\n  and the API. [by person]\n\n' }));
  assert.equal(text(root, DECISIONS), '- Preserve `src/lib.rs`\r\n  and the API. [by person]\r\n- Second [by AI]\r\n');
  assert.deepEqual(record, { id: revision('Preserve `src/lib.rs`'), hash: revision('- Preserve `src/lib.rs`\r\n  and the API.'), files: ['src/lib.rs'] });
  assert.equal((await listed(root, DECISIONS, [record!])).entries[0]!.author, 'person');
  await edit(root, change(await listed(root), 0, {}));
  assert.equal(text(root, DECISIONS), '- Second [by AI]\r\n');
  for (const words of ['  ', 'a\0b', 'x'.repeat(256 * 1024 + 1)]) await assert.rejects(edit(root, change(await listed(root), 0, { text: words })), REFUSED);
});

test('taste and lessons go over their size only when the person agrees', async () => {
  const rest = '- Other.\n';
  for (const [name, target] of [['taste', 1024], ['lessons', 2048]] as const) {
    const path = `.faber/${name}.md`;
    const root = project({ [path]: `- Small.\n${rest}` });
    const request = async (words?: string, more = {}) => change(await listed(root, path), 0, { ...(words ? { text: words } : {}), ...more });
    const exact = `- ${'x'.repeat(target - rest.length - 3)}`;
    await edit(root, await request(exact));
    assert.equal(text(root, path).length, target);
    await assert.rejects(edit(root, await request(`${exact}x`)), REFUSED);
    await assert.rejects(removes(root, await request(`${exact}x`)), REFUSED);
    await edit(root, await request(`${exact}x`, { overTarget: true }));
    assert.equal(text(root, path).length, target + 1);
    await assert.rejects(edit(root, await request(`- ${'x'.repeat(256 * 1024 - 3)}`, { overTarget: true })), REFUSED);
    await edit(root, await request());
    assert.equal(text(root, path), rest);
  }
});

test('an edit takes away the review of words that change, and of no others', async () => {
  const root = project({ [DECISIONS]: '- One\n  more. [by AI]\n- Two\n', '.faber/taste.md': '- Short words.\n' });
  const file = await listed(root);
  const [taste] = [await listed(root, '.faber/taste.md')];
  const decision = { id: revision('One'), hash: revision('- One\n  more.') };
  assert.deepEqual(await removes(root, change(file, 0, {})), { decision });
  assert.deepEqual(await removes(root, change(file, 0, { text: '- One\n  less. [by AI]' })), { decision });
  assert.equal(await removes(root, change(file, 0, { text: '- One\r\n  more. [by person]' })), undefined, 'another mark or line end is not another decision');
  assert.deepEqual(await removes(root, change(taste, 0, {})), { kind: 'taste', hash: revision('- Short words.') });
  assert.equal(await removes(root, change(taste, 0, { text: ' - Short words. ' })), undefined);
  assert.equal(await removes(root, change(file, 0, { keep: true })), undefined);
  assert.equal(await removes(root, { path: 'CLAUDE.md', revision: '', start: 0, end: 1 }), undefined);
  await assert.rejects(removes(root, { ...change(file, 0, {}), end: 3 }), REFUSED);
  await assert.rejects(removes(root, { ...change(file, 0, {}), revision: 'old' }), CHANGED);
});

test('the notes folder is listed and edited, without what other programs keep in it', async () => {
  const root = project({ '.faber/notes/index.md': '- [Combat](systems/combat.md)\n', '.faber/notes/systems/combat.md': '- Cooldown is 1.5s.\n' });
  for (const dir of ['.obsidian/plugins/demo', '.trash', '.claude', '.gemini', '.codex', '.git']) put(root, `.faber/notes/${dir}/secret.md`, '- Not a note\n');
  link(project({ 'secret.md': '- Outside\n' }), join(root, '.faber/notes/linked'));
  assert.deepEqual(paths(await listFaber(root)), ['.faber/notes/index.md', '.faber/notes/systems/combat.md']);
  const refused = ['.FABER/rules.md', '.FABER/notes/index.md', '.CLAUDE/CLAUDE.md', ...['.OBSIDIAN', '.TRASH', '.CLAUDE', '.GEMINI', '.CODEX', '.GIT'].map((dir) => `.faber/notes/${dir}/secret.md`)];
  for (const path of refused) await assert.rejects(edit(root, { path, revision: '', start: 0, end: 1, text: '- edited' }), REFUSED, path);
  const file = await listed(root, '.faber/notes/systems/combat.md');
  await edit(root, change(file, 0, { text: '- Cooldown is 1.2s.' }));
  assert.equal(text(root, '.faber/notes/systems/combat.md'), '- Cooldown is 1.2s.\n');
});

test('the notes index counts only when it is a file of the project that says something', async () => {
  const root = project();
  const outside = project({ 'index.md': '# Outside\n' });
  assert.equal(await hasNotesIndex(root), false);
  put(root, '.faber/notes/index.md', '   \n\t ');
  assert.equal(await hasNotesIndex(root), false);
  put(root, '.faber/notes/index.md', '# Notes\n');
  assert.equal(await hasNotesIndex(root), true);
  rmSync(join(root, '.faber/notes/index.md'));
  linkSync(join(outside, 'index.md'), join(root, '.faber/notes/index.md'));
  assert.equal(await hasNotesIndex(root), false);
  const linked = project();
  link(outside, join(linked, '.faber/notes'));
  assert.equal(await hasNotesIndex(linked), false);
});

test("a file of Faber's is written once, and again only when it differs", async () => {
  const root = project();
  assert.equal(await writeFaberFile(root, 'rules.md', Buffer.from('One\n')), true);
  assert.equal(await writeFaberFile(root, 'rules.md', Buffer.from('One\n')), false);
  assert.equal(await writeFaberFile(root, 'rules.md', Buffer.from('Two\n')), true);
  assert.deepEqual([text(root, '.faber/rules.md'), readdirSync(join(root, '.faber'))], ['Two\n', ['rules.md']]);
  await assert.rejects(writeFaberFile(root, 'rules.md', Buffer.alloc(256 * 1024 + 1)), REFUSED);
  mkdirSync(join(root, '.faber/taste.md'));
  await assert.rejects(writeFaberFile(root, 'taste.md', Buffer.from('x')), REFUSED);
  assert.equal(existsSync(join(root, '.faber/taste.md')), true);
});

test('a note another program has open for a moment is saved and listed all the same', windows, async () => {
  const root = project({ [DECISIONS]: '- One [by AI]\n' });
  const file = await listed(root);
  using faber = await openMemoryDirectory(join(realpathSync(root), '.faber'));
  const reader = await faber.file('decisions.md', false);
  setTimeout(() => reader.close(), 80);
  await edit(root, change(file, 0, { text: '- Two [by AI]' }));
  assert.equal(text(root, DECISIONS), '- Two [by AI]\n');
  // Made and still being written: nobody else may open it.
  const writer = await faber.file('taste.md', true);
  setTimeout(() => writer.close(), 80);
  assert.deepEqual(paths(await all(root)), [DECISIONS, '.faber/taste.md']);
});

test('a line end that is a lone CR stays between two entries', async () => {
  const root = project({ [DECISIONS]: '- One\r- Two\r' });
  await edit(root, change(await listed(root), 0, { text: '- Other' }));
  assert.equal(text(root, DECISIONS), '- Other\r- Two\r');
});

test('a private place inside the project is not listed, opened for an edit, read for the card or adopted', async (t) => {
  const root = project({ [DECISIONS]: '- One [by AI]\n', 'docs/a.md': 'words', 'sub/CLAUDE.md': BROKEN, 'CLAUDE.md': 'Mine.\n' });
  assert.deepEqual(paths(await all(root, [normal(join(root, 'sub/CLAUDE.md'))])), [DECISIONS, 'CLAUDE.md']);
  const file = await listed(project({ [DECISIONS]: '- One [by AI]\n' }));
  const before = process.env.CODEX_HOME;
  t.after(() => (before === undefined ? delete process.env.CODEX_HOME : (process.env.CODEX_HOME = before)));
  process.env.CODEX_HOME = join(root, '.faber');
  await assert.rejects(removes(root, change(file, 0, {})), REFUSED);
  await assert.rejects(keptForCard(root, ['any']), REFUSED);
  process.env.CODEX_HOME = join(root, 'docs');
  await assert.rejects(readAdoptedSource(root, 'docs/a.md'), REFUSED);
});

test('an open file counts only where it really is inside the project and private to nobody', async () => {
  const root = project({ 'a.md': '' });
  using held = await Project.open(root, [normal(join(root, 'closed'))]);
  checkOpened(held, join(held.root, 'a.md'));
  for (const place of [null, `${held.root}x`, join(held.root, '..', 'a.md'), join(held.root, '.git', 'a.md'), join(held.root, '.env'), join(held.root, 'closed', 'a.md')])
    assert.throws(() => checkOpened(held, place), REFUSED, String(place));
});

test('the walk skips what tools build, folders too deep, and stops at four megabytes of text', async (t) => {
  t.mock.method(performance, 'now', () => 0);
  const deep = (n: number): string => `${'a/'.repeat(n)}CLAUDE.md`;
  const root = project({ 'node_modules/x/CLAUDE.md': '- a\n', 'target/CLAUDE.md': '- a\n', [deep(64)]: '- a\n', [deep(65)]: '- a\n' });
  assert.deepEqual(paths(await all(root)), [deep(64)]);
  const size = 250 * 1024;
  const long = project(Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`.faber/notes/${i}.md`, 'x'.repeat(size)])));
  const found = await notes(long);
  const texts = found.files.flatMap((file) => file.entries).reduce((sum, entry) => sum + entry.text.length, 0);
  assert.deepEqual([texts, found.incomplete], [size * 16, true]);
});

test('a file that grows while it is read is read to its limit and one byte more', async () => {
  const bytes = Buffer.from('0123456789');
  const grown = { metadata: async () => ({ size: 2 }), read: async (at: number, count: number) => bytes.subarray(at, at + count) } as unknown as HeldFile;
  assert.equal((await readUpTo(grown, 5)).length, 6);
});

test('lines approved at the same moment are all kept', async () => {
  const root = project();
  await Promise.all(Array.from({ length: 12 }, (_, i) => appendApproved(root, 'lessons', `Line ${i}.`, false)));
  assert.equal((await listed(root, '.faber/lessons.md')).entries.length, 12);
});

test('a new file has its name only once its words are on the disk', async () => {
  const root = project({ 'taken.md': 'theirs' });
  using dir = await openMemoryDirectory(realpathSync(root));
  await createNote(dir, 'new.md', Buffer.from('words'), (stage) => assert.ok(!existsSync(join(root, 'new.md')), stage));
  await assert.rejects(createNote(dir, 'taken.md', Buffer.from('ours')), CHANGED);
  assert.deepEqual([text(root, 'new.md'), text(root, 'taken.md'), readdirSync(root).toSorted()], ['words', 'theirs', ['new.md', 'taken.md']]);
});
