// What Faber takes from the notes: adopted files, the start card, protected paths, stale names and tasks for later.
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { KeptDecision } from '../../../../src/shared/kept.ts';
import {
  type FollowUp, appendApproved, existsInside, faberFileHash, followUpReady, keptForCard, keptMatches, keptOf, keptProtected, list, markLearning, presentKept, readAdoptedSource,
  markNote, readAdoptedTasks, readSources, readyFollowUps, refreshStale as refresh, staleNotes, removeFollowUp, revision, taskFile, tasteForCard, upgradeKept, writeFollowUp,
} from '../../../../src/store/project_memory.ts';
import type { NoteMarks } from '../../../../src/store/project_memory/edit.ts';
import { temporaryFolder } from '../../temp.ts';
import { DECISIONS, fails, keep, link, listed, project, put, refreshStale, text } from './support.ts';

const REFUSED = fails('error.memory.refused');
const PRIVATE = 'synthetic private record, never a real credential';

test('an approved line is added as an item of its own, or not at all', async () => {
  const root = project();
  const outside = project({ 'note.md': 'Outside.' });
  mkdirSync(join(root, '.faber'));
  const taste = join(root, '.faber/taste.md');
  linkSync(join(outside, 'note.md'), taste);
  await assert.rejects(appendApproved(root, 'taste', 'New.', false), REFUSED);
  assert.equal(text(outside, 'note.md'), 'Outside.');
  rmSync(taste);
  put(root, '.faber/taste.md', '```\nunclosed\n');
  await assert.rejects(appendApproved(root, 'taste', 'New.', false), REFUSED);
  assert.equal(text(root, '.faber/taste.md'), '```\nunclosed\n');
  rmSync(taste);
  for (const line of ['', ' ', 'a\nb', 'a\0b']) await assert.rejects(appendApproved(root, 'taste', line, false), REFUSED);
  await appendApproved(root, 'taste', 'é'.repeat(510), false);
  assert.equal(Buffer.byteLength(text(root, '.faber/taste.md')), 1023);
  await assert.rejects(appendApproved(root, 'taste', 'New.', false), REFUSED);
  assert.equal(await appendApproved(root, 'taste', ' New. ', true), revision('- New.'));
  assert.ok(text(root, '.faber/taste.md').endsWith('é\n\n- New.\n'));
  assert.deepEqual(await tasteForCard(root, { taste: [revision('- New.')] }), ['- New.']);
  put(root, '.faber/lessons.md', 'Text\r\nwithout an end');
  await appendApproved(root, 'lessons', 'One.', false);
  assert.equal(text(root, '.faber/lessons.md'), 'Text\r\nwithout an end\r\n\r\n- One.\r\n');
  const linked = project();
  link(outside, join(linked, '.faber'));
  await assert.rejects(appendApproved(linked, 'lessons', 'New.', false), REFUSED);
  assert.deepEqual(readdirSync(outside), ['note.md']);
});

test('only the lines the records name are approved, whole', async () => {
  const records = { taste: [revision('- Approved taste.')] };
  const root = project({ '.faber/taste.md': '- Approved taste.\n- Hand-written taste. [by person]\n' });
  assert.deepEqual(await tasteForCard(root, {}), []);
  assert.deepEqual(await tasteForCard(root, records), ['- Approved taste.']);
  const all = await list(root);
  markLearning(all, records);
  assert.deepEqual(all.files[0]!.entries.map((e) => e.reviewed), [true, false]);
  put(root, '.faber/taste.md', '- Approved taste.\n  Changed continuation.\n');
  assert.deepEqual(await tasteForCard(root, records), []);
});

test('private folders and files are never read as adopted notes', async () => {
  const root = project();
  const closed = [
    '.ssh/id_ed25519', '.aws/credentials', '.docker/config.json', '.azure/session.json', '.kube/config', '.credentials.json', 'auth.json', 'credentials.json',
    '.env', '.env.local', 'private.pem', 'private.key', 'private.p12', 'private.pfx', '.npmrc', '.git-credentials', 'hosts.yml', 'update/updater.key',
    '.claude/private.json', '.codex/private.json', '.gemini/private.json', '.git/private.json',
  ];
  for (const path of closed) {
    put(root, path, PRIVATE);
    await assert.rejects(readAdoptedSource(root, path), REFUSED, path);
  }
  for (const folder of ['.claude', '.codex', '.gemini', '.git']) await assert.rejects(readAdoptedSource(join(root, folder), 'private.json'), REFUSED, folder);
  for (const path of ['notes about .ssh.md', '.env.example', '.env.sample', '.env.template', '.env.dist']) {
    put(root, path, 'ordinary');
    assert.equal(await readAdoptedSource(root, path), 'ordinary');
  }
  for (const folder of ['.git/tasks', '.claude/tasks', '.codex/tasks', '.gemini/tasks', '.env.d/../.git/tasks']) {
    put(root, `${folder}/task.md`, PRIVATE);
    await assert.rejects(readAdoptedTasks(root, folder), REFUSED, folder);
  }
  // Only where Windows still makes short names; elsewhere there is no such file, which is refused as well.
  await assert.rejects(readAdoptedSource(root, 'CLAUDE~1/private.json'), REFUSED);
  await assert.rejects(readAdoptedTasks(root, 'CLAUDE~1'), REFUSED);
});

test('an adopted file is read where it is, and never through a link, a second name or a longer path', async () => {
  const root = project({ 'docs/decisions.md': 'inside', 'large.md': 'x'.repeat(512 * 1024 + 1), 'invalid.md': Uint8Array.of(0xff) });
  const outside = project({ 'decisions.md': 'outside' });
  assert.equal(await readAdoptedSource(root, 'docs/decisions.md'), 'inside');
  for (const path of ['', '.', '../outside.md', 'docs/../decisions.md', 'docs\\decisions.md', 'docs/missing.md', join(root, 'docs/decisions.md'), 'docs'])
    await assert.rejects(readAdoptedSource(root, path), REFUSED, path);
  renameSync(join(root, 'docs'), join(root, 'original'));
  link(outside, join(root, 'docs'));
  await assert.rejects(readAdoptedSource(root, 'docs/decisions.md'), REFUSED);
  linkSync(join(outside, 'decisions.md'), join(root, 'linked.md'));
  await assert.rejects(readAdoptedSource(root, 'linked.md'), REFUSED);
  for (const path of ['large.md', 'invalid.md']) await assert.rejects(readAdoptedSource(root, path), fails('error.memory.read'));
});

test('a task folder is read by name, within its budget, and says when something was left out', async () => {
  const root = project({ 't/020.md': '# Second\n', 't/010.md': '# First\n', 't/queue.txt': 'no', 't/nested/hidden.md': 'no' });
  assert.deepEqual(await readAdoptedTasks(root, 't'), { files: [['010.md', '# First\n'], ['020.md', '# Second\n']], incomplete: false });
  for (const path of ['', '.', '../outside', 't/../t', 't\\nested', join(root, 't')]) await assert.rejects(readAdoptedTasks(root, path), REFUSED, path);

  const outside = project({ 'outside.md': 'must not be read' });
  const odd = project({ 't/safe.md': '# Safe\n', 't/.env.md': PRIVATE, 't/invalid.md': Uint8Array.of(0xff, 0xfe) });
  linkSync(join(outside, 'outside.md'), join(odd, 't/linked.md'));
  assert.deepEqual(await readAdoptedTasks(odd, 't'), { files: [['safe.md', '# Safe\n']], incomplete: true });

  const big = project({ 't/010.md': 'a'.repeat(300 * 1024), 't/020.md': 'b'.repeat(300 * 1024), 't/030.md': '# Small\n' });
  const bounded = await readAdoptedTasks(big, 't');
  assert.deepEqual([bounded.files.map(([name]) => name), bounded.incomplete], [['010.md', '030.md'], true]);
  const spent = project({ 't/010.md': Buffer.alloc(512 * 1024, 0xff), 't/020.md': 'after the budget' });
  assert.deepEqual(await readAdoptedTasks(spent, 't'), { files: [], incomplete: true });
  const many = project(Object.fromEntries(Array.from({ length: 270 }, (_, i) => [`t/${i}.txt`, ''])));
  assert.deepEqual(await readAdoptedTasks(many, 't'), { files: [], incomplete: true });
});

test('a task folder of 256 files and half a megabyte is read whole, and one more says so', async () => {
  const name = 'ação'.repeat(20);
  const files = Object.fromEntries(Array.from({ length: 256 }, (_, n) => [`t/${String(n).padStart(3, '0')}-${name}.md`, 'á'.repeat(1024)]));
  const root = project({ ...files, 'decisions.md': 'é'.repeat(131 * 1024) });
  const whole = await readAdoptedTasks(root, 't');
  assert.deepEqual([whole.files.length, whole.files.reduce((sum, [, words]) => sum + Buffer.byteLength(words), 0), whole.incomplete], [256, 512 * 1024, false]);
  put(root, 't/overflow.md', 'overflow');
  const cut = await readAdoptedTasks(root, 't');
  assert.deepEqual([cut.files.length, cut.incomplete], [256, true]);
  assert.equal(await readAdoptedSource(root, 'decisions.md'), 'é'.repeat(131 * 1024));
});

test('the sources of the rules are the named files and the first of a folder, without what cannot be read', async () => {
  const root = project({ 'a.json': '1', 'b.json': Uint8Array.of(0xff), 'w/2.yml': 'two', 'w/1.yml': 'one', 'w/3.yml': 'three', 'w/no.txt': '', '.faber/rules.md': 'R' });
  const yml = (name: string): boolean => name.endsWith('.yml');
  assert.deepEqual(await readSources(root, ['a.json', 'b.json', 'c.json'], 'w', yml, 2), [['a.json', '1'], ['w/1.yml', 'one'], ['w/2.yml', 'two']]);
  assert.deepEqual(await readSources(root, ['a.json'], 'gone', yml, 2), [['a.json', '1']]);
  assert.equal(await faberFileHash(root, 'rules.md'), revision('R'));
  await assert.rejects(faberFileHash(root, 'none.md'), REFUSED);
});

test('a kept decision is its first line and all its words, whatever the bullet and spacing', async () => {
  const root = project({ [DECISIONS]: '- Keep exports\n  for older customers. [by AI]\n' });
  const record = await keep(root, await listed(root), 0);
  assert.deepEqual(record, { id: revision('Keep exports'), hash: revision('- Keep exports\n  for older customers.') });
  assert.deepEqual(keptOf('*  Keep\t exports'), { id: revision('Keep exports'), hash: revision('*  Keep\t exports') });
  const { hash } = record as { hash: string };
  assert.equal((await listed(root, DECISIONS, [{ id: revision('other'), hash }])).entries[0]!.reviewed, false);
  const [old] = [hash.slice(0, 32)];
  assert.ok(keptMatches(old, record) && keptMatches(old, old) && !keptMatches(record, old));
  assert.deepEqual(upgradeKept(await list(root), [old, 'unknown']), [record, 'unknown']);
  const all = await list(root);
  assert.deepEqual(presentKept(all, [record, keptOf('- Gone')]), [record]);
  assert.equal(presentKept({ ...all, incomplete: true }, [record]), undefined, 'a partial read proves nothing');
  put(root, DECISIONS, '- Keep exports\n  but not for them. [by person]\n');
  const changed = (await listed(root, DECISIONS, [record])).entries[0]!;
  assert.deepEqual([changed.author, changed.reviewed], ['ai', false]);
});

test('a kept decision enters the card while every file it names is there', async () => {
  const body = '- Preserve `src/lib.rs`, `src\\lib.rs`, `cargo test`, `setting.name` and `.env`.';
  const root = project({ [DECISIONS]: `${body} [by AI]\n`, 'src/lib.rs': 'public API', '.env': PRIVATE });
  const file = await listed(root);
  const record = await keep(root, file, 0);
  assert.deepEqual((record as { files?: string[] }).files, ['src/lib.rs']);
  const old = keptOf(body);
  assert.deepEqual(await keptForCard(root, [record]), [body]);
  for (const path of ['../outside', 'src/../src/lib.rs', '.env', 'C:/outside', '/outside', 'src/lib.rs:stream'])
    assert.deepEqual(await keptForCard(root, [old, { ...old, files: [path] }]), [], path);
  rmSync(join(root, 'src/lib.rs'));
  assert.deepEqual(await keptForCard(root, [old.hash.slice(0, 32), record]), []);
  assert.deepEqual(await keptForCard(root, [old, old.hash.slice(0, 32)]), [body]);
  linkSync(join(project({ private: PRIVATE }), 'private'), join(root, 'src/lib.rs'));
  assert.deepEqual(await keptForCard(root, [record]), [], 'a second name of a file elsewhere is not the file');
  assert.deepEqual(await keep(root, file, 0), { ...old, stale: true }, 'kept while its file is gone, it is stale from the start');
});

test("the person's own decisions come first on the card, and old lists never enter it", async () => {
  const words = ['- No extra libraries. [by person]', ...[0, 1, 2].map((n) => `- AI choice ${n}. [by AI]`), '- Portuguese only. [by person]'];
  const root = project({ [DECISIONS]: `${words.join('\n')}\n`, '.faber/decisions-old.md': '- Use remote exports. [by person]\n' });
  const kept = [...words, '- Use remote exports. [by person]'].map((line) => keptOf(line.slice(0, line.indexOf(' [by'))));
  assert.deepEqual(await keptForCard(root, kept), ['- Portuguese only.', '- No extra libraries.', '- AI choice 2.', '- AI choice 1.', '- AI choice 0.']);
  assert.deepEqual(await keptForCard(project(), []), []);
  assert.equal((await listed(root, '.faber/decisions-old.md', kept)).entries[0]!.author, 'person', 'but Memory lists them');
});

test('only the kept "never touch" rules of the person protect paths, and only paths that are there', async () => {
  const root = project({
    [DECISIONS]:
      '- Nunca mexa em `legacy/` nem em `config/prod.toml`. [by person]\n- Never touch `src/` [by AI]\n- Use `docs/` for notes. [by person]\n' +
      '- Don\u2019t edit `../outside`, `missing/`, `.`, `src/*` or `link`. [by person]\n- Never change `docs/`. [by person]\n',
    'config/prod.toml': '', 'legacy/a': '', 'src/a': '', 'docs/a': '',
  });
  link(join(root, 'docs'), join(root, 'link'));
  const file = await listed(root);
  assert.deepEqual(await keptProtected(root, []), []);
  const kept: KeptDecision[] = [];
  for (const i of [0, 1, 2, 3]) kept.push(await keep(root, file, i));
  assert.deepEqual(await keptProtected(root, kept), ['config/prod.toml', 'legacy']);
  rmSync(join(root, 'config/prod.toml'));
  assert.deepEqual(await keptProtected(root, kept), ['legacy']);
  assert.deepEqual(await keptProtected(root, [], true), ['docs', 'legacy'], 'nobody knows what was kept: all the person wrote counts, and nothing of an agent');
  const pattern = join(temporaryFolder('pattern'), 'a (b)');
  put(pattern, DECISIONS, '- Never touch `src/`. [by person]\n');
  put(pattern, 'src/a', '');
  assert.deepEqual(await keptProtected(pattern, [await keep(pattern, await listed(pattern), 0)]), []);
});

const stale = async (root: string, path = DECISIONS, kept: KeptDecision[] = []): Promise<boolean[]> => (await listed(root, path, kept)).entries.map((e) => e.text.includes(' (stale?)'));

test("a note that names a missing file says so until the file is back, but the person's words are left alone", async () => {
  const root = project({
    [DECISIONS]:
      '- Missing `src/gone.rs`. [by AI]\n- Existing `src/live.rs`. [by AI]\n- Mine `src/mine.rs`. [by person]\n' +
      '- Ignore `../x`, `https://host/x.rs`, `cargo test`, `setting.name` and `/abs/x.rs`. [by AI]\n',
    'src/live.rs': '',
  });
  const kept = [await keep(root, await listed(root), 2)];
  await refreshStale(root, kept);
  assert.deepEqual(await stale(root), [true, false, false, false]);
  const mine = (await listed(root, DECISIONS, kept)).entries[2]!;
  assert.deepEqual([mine.text, mine.author, mine.stale], ['- Mine `src/mine.rs`. [by person]', 'person', true]);
  assert.deepEqual(await keptForCard(root, kept), []);
  put(root, 'src/gone.rs', '');
  put(root, 'src/mine.rs', '');
  await refreshStale(root, kept);
  assert.deepEqual(await stale(root), [false, false, false, false]);
  assert.deepEqual(await keptForCard(root, kept), ['- Mine `src/mine.rs`.']);
});

test('the approval of an AI decision follows the mark, there and back', async () => {
  const root = project({ [DECISIONS]: '- Kept `src/lib.rs`. [by AI]\n', 'src/lib.rs': '' });
  const kept = [await keep(root, await listed(root), 0)];
  const original = structuredClone(kept);
  rmSync(join(root, 'src/lib.rs'));
  await refreshStale(root, kept);
  const [entry] = (await listed(root, DECISIONS, kept)).entries;
  assert.deepEqual([entry!.reviewed, entry!.text], [true, '- Kept `src/lib.rs`. (stale?) [by AI]']);
  put(root, 'src/lib.rs', '');
  await refreshStale(root, kept);
  assert.deepEqual(kept, original);
});

test("the same words of the person and of the AI keep the person's record, in both orders", async () => {
  const [person, ai] = ['- Use `src/gone.rs`. [by person]', '- Use `src/gone.rs`. [by AI]'];
  for (const lines of [[person, ai], [ai, person]]) {
    const root = project({ [DECISIONS]: `${lines.join('\n')}\n` });
    const i = lines.indexOf(person);
    const kept = [await keep(root, await listed(root), i)];
    await refreshStale(root, kept);
    const { entries } = await listed(root, DECISIONS, kept);
    assert.deepEqual([entries[i]!.text, entries[i]!.author, entries.map((e) => e.stale)], [person, 'person', [true, true]]);
  }
});

test('one closing checks two hundred names, never through a link, and leaves the tasks alone', async () => {
  const root = project({ '.faber/memory.md': `- Refuse \`linked/secret.rs\`.\n${Array.from({ length: 201 }, (_, i) => `- Missing \`src/${i}.rs\`.\n`).join('')}` });
  link(project({ 'secret.rs': PRIVATE }), join(root, 'linked'));
  const task = await writeFollowUp(root, { title: 'Create export', files: '`src/new.rs`', done: '`src/new.rs` exists' });
  await refreshStale(root, []);
  const marks = await stale(root, '.faber/memory.md');
  assert.deepEqual([marks.filter(Boolean).length, marks[0], marks[200]], [200, true, false]);
  assert.equal((await readyFollowUps(root, [task])).length, 1);
  const luau = project({ '.faber/notes/combat.md': '- Live `src/server/combat.luau`.\n- Missing `balance.lua`.\n', 'src/server/combat.luau': '' });
  await refreshStale(luau, []);
  assert.deepEqual(await stale(luau, '.faber/notes/combat.md'), [false, true]);
});

test('tasks for later are whole, wait for the ones they name, and go only while nobody changed them', async () => {
  const root = project();
  const task: FollowUp = { title: 'Fix export!', area: 'Projects', files: 'ui/Export.tsx', depends: [], size: 'small', done: 'Export opens correctly.' };
  const first = await writeFollowUp(root, task);
  assert.equal(first.file, '.faber/tasks/001-fix-export.md');
  assert.equal(text(root, first.file), '# Fix export!\n\nArea: Projects\nFiles: ui/Export.tsx\nDepends: none\nSize: small\n\nExport opens correctly.\n');
  const second = await writeFollowUp(root, { ...task, depends: ['001-fix-export.md'] });
  assert.equal(second.file, '.faber/tasks/002-fix-export.md');
  assert.deepEqual((await readyFollowUps(root, [first, second])).map((t) => t.file), [first.file]);
  await removeFollowUp(root, first);
  await removeFollowUp(root, first);
  assert.deepEqual(await readyFollowUps(root, [second, { ...second, sent: true }]), [{ ...second, ready: true }]);
  await assert.rejects(writeFollowUp(root, { ...task, done: 'é'.repeat(3000) }), /6,000 bytes/);
  for (const wrong of [{ title: ' ' }, { done: '' }, { area: 'a\nb' }, { depends: ['a,b'] }]) assert.throws(() => taskFile({ ...task, ...wrong }), /needs a title/);
  assert.deepEqual(readdirSync(join(root, '.faber/tasks')), ['002-fix-export.md']);
  put(root, second.file, 'Person edited this task');
  await assert.rejects(removeFollowUp(root, second), fails('error.memory.changed'));
  assert.deepEqual([text(root, second.file), await readyFollowUps(root, [second])], ['Person edited this task', []]);
  for (const file of ['.faber/tasks/../x.md', 'x.md', '.faber/tasks/x.txt']) await assert.rejects(removeFollowUp(root, { ...second, file }), REFUSED, file);
  assert.deepEqual([['a'], ['001-b.md'], ['b.md'], ['2-c.md']].map((files) => followUpReady('Depends: 001, b, none\n', files)), [true, false, false, true]);

  const linked = project();
  const outside = project();
  link(outside, join(linked, '.faber/tasks'));
  await assert.rejects(writeFollowUp(linked, task), REFUSED);
  assert.deepEqual(readdirSync(outside), []);
});

test('a path is inside only when the project holds it', async () => {
  const root = project({ 'src/lib.rs': '', '.env': PRIVATE });
  link(project({ 'a.rs': '' }), join(root, 'linked'));
  const there = async (path: string): Promise<boolean> => existsInside(root, path);
  assert.deepEqual(await Promise.all(['src', 'src/', 'src/lib.rs'].map(there)), [true, true, true]);
  assert.deepEqual(await Promise.all(['', '.', '..', 'gone', '.env', 'linked', 'linked/a.rs', join(root, 'src')].map(there)), Array(8).fill(false));
  assert.equal(await existsInside('relative', 'src'), false);
});

test('a list of decisions too long to read is an error for the card, and proves nothing was lost', async () => {
  const root = project({ [DECISIONS]: `- One [by AI]\n${'x'.repeat(256 * 1024)}` });
  const kept = [keptOf('- One')];
  await assert.rejects(keptForCard(root, kept), fails('error.memory.read'));
  assert.equal(presentKept(await list(root), kept), undefined);
  put(root, '.faber/rules.md', 'x'.repeat(256 * 1024 + 1));
  await assert.rejects(faberFileHash(root, 'rules.md'), fails('error.memory.read'));
});

test('the protected paths have a limit, and none is one that a permission rule reads as a pattern', async () => {
  const names = Array.from({ length: 34 }, (_, i) => `d${String(i).padStart(2, '0')}`);
  const root = project({ [DECISIONS]: `- Never touch \`a[1]\`, ${names.map((name) => `\`${name}\``).join(', ')}. [by person]\n`, 'a[1]/x': '', ...Object.fromEntries(names.map((name) => [`${name}/x`, ''])) });
  const found = await keptProtected(root, [await keep(root, await listed(root), 0)]);
  // How many fit in the command line also hangs on how long the project's own path is.
  assert.ok(found.length > 0 && found.length <= 32);
  assert.deepEqual(found, names.slice(0, found.length));
});

test('rebuilt approvals come first under both protected path limits', async () => {
  for (const length of [1, 110]) {
    const names = Array.from({ length: 32 }, (_, i) => 'a'.repeat(length) + i);
    const rule = '- Never touch `secret`.';
    const root = project({
      [DECISIONS]: [rule, ...names.map((name) => `- Never touch \`${name}\`.`)].map((line) => `${line} [by person]\n`).join(''),
      secret: '', ...Object.fromEntries(names.map((name) => [name, ''])),
    });
    const found = await keptProtected(root, [keptOf(rule)], true);
    assert.equal(found[0], 'secret');
    assert.ok(found.length > 1 && found.length <= 32);
    assert.ok(found.reduce((size, name) => size + root.length + 1 + name.length, 0) <= 2048);
  }
});

test('the marks of a closing stop between two notes, and nobody waits for the look at the files', async () => {
  const root = project({ '.faber/memory.md': '- `src/a.rs`\n- `src/b.rs`\n', '.faber/plans.md': '- `src/c.rs`\n' });
  const stop = new AbortController();
  let writes = 0;
  const work = {
    find: () => staleNotes(root, []),
    mark: async (note: NoteMarks) => {
      writes++;
      stop.abort();
      return markNote(root, note);
    },
    move: async () => {},
  };
  await refresh(work, stop.signal);
  assert.deepEqual([writes, await stale(root, '.faber/memory.md'), await stale(root, '.faber/plans.md')], [1, [true, true], [false]]);
  await refresh({ ...work, find: () => new Promise(() => {}) }, stop.signal);
  assert.equal(writes, 1);
});

test('a note without room for every mark takes the ones that fit, and one changed meanwhile takes none', async () => {
  const root = project({ '.faber/taste.md': `- \`a.rs\`\n- \`b.rs\`\n- ${'x'.repeat(987)}\n` });
  const moved: unknown[] = [];
  const move = async (records: readonly unknown[]): Promise<void> => void moved.push(...records);
  await refresh({ find: () => staleNotes(root, []), mark: (note) => markNote(root, note), move });
  assert.deepEqual(await stale(root, '.faber/taste.md'), [false, true, false]);
  const other = project({ [DECISIONS]: '- Gone `a.rs` [by AI]\n' });
  await refresh({
    find: () => staleNotes(other, [keptOf('- Gone `a.rs`')]),
    mark: (note) => {
      put(other, DECISIONS, '- Theirs [by AI]\n');
      return markNote(other, note);
    },
    move,
  });
  assert.deepEqual([text(other, DECISIONS), moved], ['- Theirs [by AI]\n', []]);
});
