import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  absolute, administrativeShare, claudeRulePath, credentialPiece, inside, leavesFolder, normal, relocatedCredentials, relocatedSignIns, resolve, secret, unified,
} from '../../../src/store/permissions/places.ts';
import { deniesDataWrite, editsOwnCopy, landing, namesProtected, namesRecord, storeEditRules, touchesCredentials, touchesSignIn } from '../../../src/store/permissions/names.ts';
import { lander, landsAt } from '../../../src/store/permissions/links.ts';
import { connectStoreRoots } from '../../../src/store/permissions/ports.ts';
import { words } from '../../../src/store/permissions/words.ts';
import { folder, link, make, put, stores, windows } from './permissions_support.ts';

const none = (): null => null;

test('a command line is split only when every word is literal', () => {
  assert.deepEqual(words(`git log "a b" 'c'd ''`, false), ['git', 'log', 'a b', 'cd', '']);
  assert.deepEqual(words('a\u00a0b\u0085c', false), ['a', 'b', 'c']);
  assert.deepEqual(words('a\ufeffb', false), ['a\ufeffb'], 'no white space in Rust');
  for (const char of ['$', '`', ';', '|', '&', '<', '>', '\n', '\r', '\0', '(', ')', '{', '}', '*', '?', '[', ']', '%', '!', ',', '~']) {
    assert.equal(words(`a ${char}`, false), null, JSON.stringify(char));
    assert.equal(words(`a "${char}"`, false), null, 'quotes hide nothing');
  }
  assert.deepEqual(words('cat ~/a', true), ['cat', '~/a']);
  for (const text of ['', '  ', "a 'b", 'a \ud800']) assert.equal(words(text, true), null);
  assert.equal(words(`a ${'é'.repeat(8_191)}`, true)?.length, 2);
  assert.equal(words(`a ${'é'.repeat(8_192)}`, true), null, 'the limit counts bytes');
});

test('two spellings of a place have one form', () => {
  assert.equal(normal('\\\\?\\C:\\A\\B\\'), 'c:/a/b');
  assert.equal(normal('C:/'), 'c:/');
  assert.equal(unified('\\\\?\\UNC\\Host\\Share'), '//Host/Share');
  assert.equal(unified('\\\\localhost\\C$\\Windows'), 'C:/Windows');
  assert.equal(unified('//[::1]/d$'), 'd:/');
  assert.equal(unified('//other/C$/x'), '//other/C$/x');
  assert.equal(normal(`${'/'.repeat(5)}`), '');
  assert.ok(inside('c:/a/b', 'c:/a/') && inside('c:/a', 'c:/a') && !inside('c:/ab', 'c:/a'));
  assert.equal(resolve('c:/a', '../../../x/./y'), 'c:/x/y');
  assert.ok(absolute('C:\\') && absolute('/x') && !absolute('C:') && !absolute('C:x'));
  assert.ok(administrativeShare('//h/c$/x') && administrativeShare('//h/admin$') && !administrativeShare('//h/s/c$'));
  assert.equal(claudeRulePath('C:\\Users\\Me'), '//c/Users/Me');
  assert.equal(claudeRulePath('/home/me'), '//home/me');
});

test('a sign-in moved by a documented variable is known by its new place', () => {
  const set: Record<string, string> = { CODEX_HOME: 'D:\\cx\\', GEMINI_CLI_HOME: '//h/g', GH_CONFIG_DIR: 'relative', AWS_CONFIG_FILE: 'C:/a/config' };
  const read = (name: string): string | null => set[name] ?? null;
  assert.deepEqual(relocatedCredentials(read), [['D:/cx', false], ['//h/g/.gemini', false], ['C:/a/config', true]]);
  assert.deepEqual(relocatedSignIns(read), ['D:/cx', '//h/g/.gemini']);
  assert.ok(touchesCredentials({ command: 'cat d:/CX/auth' }, null, read));
  assert.ok(touchesSignIn({ command: 'type D:\\cx\\auth.json' }, null, read));
  assert.ok(!touchesSignIn({ command: 'type D:\\cxy\\auth.json' }, null, read), 'a neighbour with the same start');
  assert.ok(touchesSignIn({ command: 'type $CODEX_HOME/auth.json' }, null, none));
});

test('a credential is known by its name wherever a request holds it', () => {
  for (const command of ['cat ~/.ssh/id_ed25519', 'type %USERPROFILE%\\.codex\\auth.json', 'cp C:\\Users\\me\\.SSH\\id_rsa x', 'cat .ssh./id', 'cat a/hosts.yml', 'cat my-updater.key.bak']) {
    assert.ok(touchesCredentials({ command }, null, none), command);
  }
  for (const command of ['cat src/ssh/a', 'npm test', 'cat .sshx']) assert.ok(!touchesCredentials({ command }, 'C:/work/app', none), command);
  assert.ok(touchesCredentials({ command: 'cat id' }, 'C:/Users/me/.ssh', none), 'any command run from inside');
  assert.ok(touchesCredentials({ command: 'x' }, 'C:/data/faber-trust/a', none));
  assert.ok(touchesCredentials({ edits: [{ path: ['a', '.aws/credentials'] }] }, null, none));
  assert.ok(credentialPiece('.claude.json.bak') && credentialPiece('.npmrc. ') && !credentialPiece('.claudex'));
});

test('leave to write in a folder around a closed place is refused', windows, (t) => {
  const root = folder(t);
  const [data, work] = [make(root, 'data'), make(root, 'work')];
  make(work, 'src');
  link(root, path.join(work, 'up'));
  stores(t, { profiles: [data] });
  const tool = 'item/fileChange/requestApproval';
  const asked = (grantRoot: unknown) => ({ changes: [{ path: path.join(work, 'a.txt'), kind: { type: 'update' } }], grantRoot });
  const wide = [root, path.parse(root).root, path.join(work, 'up'), data, 'relative', 3];
  for (const place of wide) assert.ok(deniesDataWrite('ask', tool, asked(place), work), String(place));
  for (const place of [null, work, path.join(work, 'src')]) assert.ok(!deniesDataWrite('ask', tool, asked(place), work), String(place));
  const disk = { path: { type: 'special', value: { kind: 'root' } }, access: 'write' };
  const grant = (fileSystem: unknown) => deniesDataWrite('ask', 'item/permissions/requestApproval', { permissions: { fileSystem } }, work);
  for (const place of wide) assert.ok(grant({ write: [place] }) && grant({ entries: [{ path: { type: 'path', path: place }, access: 'write' }] }), String(place));
  assert.ok(grant({ entries: [disk] }), 'the whole disk by its name');
  assert.ok(!grant({ entries: [{ ...disk, access: 'read' }], read: [root], write: [path.join(work, 'src')] }), 'reading, and a folder beside it');
  const drive = `\\\\127.0.0.2\\${root.charAt(0)}$`;
  for (const place of [drive, `${drive}${root.slice(2)}`, `${drive}${data.slice(2)}\\x`]) assert.ok(grant({ write: [place] }), place);
  for (const place of ['\\\\nas\\share\\docs', '//nas/share']) {
    assert.ok(!grant({ write: [place] }), `${place} is the person's to allow`);
    assert.ok(namesProtected('item/permissions/requestApproval', { permissions: { fileSystem: { write: [place] } } }, work, [work]), 'a kept rule refuses what nobody can tell');
  }
  const never = [path.join(work, 'keep')];
  for (const place of [work, root]) assert.ok(namesProtected(tool, asked(place), work, never), place);
  for (const place of [null, path.join(work, 'src')]) assert.ok(!namesProtected(tool, asked(place), work, never), String(place));
});

test('a file field is a credential by where it leads too: a link, a stream, a file still to come', windows, (t) => {
  const root = folder(t);
  link(make(root, 'home/.ssh'), path.join(root, 'keys'));
  link(make(root, 'home/plain'), path.join(root, 'notes'));
  const share = `\\\\127.0.0.2\\${root.charAt(0)}$${root.slice(2)}`;
  const slashed = root.replace(':', '').replaceAll('\\', '/');
  const asks = (at: string): readonly unknown[] => [{ file_path: at }, [{ path: at, kind: { type: 'add' } }], [{ path: 'a.txt', kind: { type: 'update', move_path: at } }]];
  for (const at of ['keys/id_new', 'keys/new/id', path.join(root, 'keys', 'id_new'), 'nope\\..\\keys\\id', 'nope/a/../../keys/new/id', `${root}\\nope\\..\\keys\\id`, `${share}\\keys\\id_new`, `/${slashed}/keys/id`, ' keys/id ', ' .npmrc', '.npmrc::$DATA', '.claude::$INDEX_ALLOCATION/settings.json']) {
    for (const input of asks(at)) assert.ok(touchesCredentials(input, root, none), JSON.stringify(input));
  }
  for (const at of ['notes/a.txt', 'notes/new/a.txt', 'a.txt', 'a.txt::$DATA', 'nope/../notes/a.txt', 'keys/../a.txt', `${share}\\notes\\new.txt`, `/${slashed}/notes/a.txt`, ' a.txt']) for (const input of asks(at)) assert.ok(!touchesCredentials(input, root, none), JSON.stringify(input));
});

test('the files of one request lead where each leads alone, though a folder is followed once', windows, (t) => {
  const root = folder(t);
  link(make(root, 'home/.ssh'), path.join(root, 'keys'));
  link(path.join(root, 'nowhere'), path.join(root, 'dangling'));
  make(root, 'src/in');
  writeFileSync(path.join(root, 'src/a.txt'), '');
  const names = ['a.txt', 'src/a.txt', 'src/A.TXT', 'src/new.txt', 'src/in', 'src/in/', 'src/in/.', 'src/in/..', 'keys/id', 'keys', 'src/../keys/new/id', 'nope/../keys/id', 'nope/b', 'src/a.txt.', 'src/a.txt::$DATA', 'src/nul', 'src/a b.txt',
    'src/ a.txt', 'src/caf\u00e9.txt', 'src/a.txt/b', 'dangling', 'dangling/x', 'C:', '/', '', '//host/share/a.txt', `\\\\127.0.0.2\\${root.charAt(0)}$${root.slice(2)}\\keys\\id`];
  const place = (found: string | null): string | null => found && normal(found);
  for (const cwd of [root, `${root}\\`, null]) {
    const land = lander(cwd);
    for (const name of [...names, ...names.map((at) => `${root}\\${at}`), ...names]) assert.equal(place(land(name)), place(landsAt(name, cwd)), `${cwd}: ${name}`);
  }
});

test('full access keeps one refusal: the sign-in files themselves', () => {
  for (const command of ['cat ~/.codex/auth.json', 'cat x/.credentials.json', 'cat .claude.json.backup', 'cat oauth_creds.json', 'cat "C:/a b/.codex/x/../auth.json"', 'cat .codex./auth.json. ', 'cat auth.json::$DATA ~/.codex']) {
    assert.ok(touchesSignIn({ command }, null, none), command);
  }
  for (const command of ['cat auth.json', 'cat ~/.ssh/config', 'ls ~/.codex', 'cat ~/.codexx/auth.json']) assert.ok(!touchesSignIn({ command }, 'C:/work', none), command);
  assert.ok(touchesSignIn({ command: 'cat auth.json' }, 'C:/Users/me/.codex', none));
  assert.ok(touchesSignIn({ file_path: 'C:/x/auth.json' }, 'C:/Users/me/.codex', none), 'any file of that name, asked for from there');
  assert.ok(touchesSignIn({ file_path: 'sub/../auth.json' }, 'C:/Users/me/.codex/x/..', none));
  assert.ok(!touchesSignIn({ file_path: 'a.md', content: 'see ~/.codex/auth.json' }, null, none), 'what is written opens nothing');
  assert.ok(touchesSignIn({ changes: { '/home/me/.codex/auth.json': { diff: '' } } }, null, none), 'a key names a file too');
});

test('full access gives no leave to write in a folder that holds a sign-in', windows, (t) => {
  const root = folder(t);
  const [me, work, moved] = [make(root, 'me'), make(root, 'work'), make(root, 'moved')];
  for (const name of ['.codex', '.claude', '.gemini', 'docs']) make(me, name);
  make(me, '.codex', 'skills');
  link(path.join(me, '.codex'), path.join(work, 'way'));
  link(path.join(me, 'docs'), path.join(work, 'docs'));
  const read = (name: string): string | null => ({ USERPROFILE: me, CLAUDE_CONFIG_DIR: moved })[name] ?? null;
  const asks = (grantRoot: unknown): boolean => touchesSignIn({ changes: [{ path: path.join(work, 'a.txt') }], grantRoot }, work, read, 'fileChange');
  const codex = path.join(me, '.codex');
  for (const at of [codex, `${codex}\\`, codex.toUpperCase(), `${codex}.`, `\\??\\${codex}`, ` ${codex}`, path.join(codex, 'skills', '..'), '~/.codex', '.codex', 'way', path.join(me, '.claude'), path.join(me, '.gemini'), moved, me, root, path.parse(root).root, '/', 3]) assert.ok(asks(at), String(at));
  for (const at of [undefined, null, work, 'src', 'docs', path.join(me, 'docs'), path.join(codex, 'skills'), `${codex}x`, '//nas/share']) assert.ok(!asks(at), String(at));
  // The same through a request for more permissions, in each form it has.
  const wants = (fileSystem: unknown): boolean => touchesSignIn({ permissions: { fileSystem }, reason: 'r' }, work, read, 'permissions');
  const entry = (place: unknown, access = 'write') => ({ entries: [{ path: place, access }] });
  const named = (at: string) => ({ type: 'path', path: at });
  for (const at of [codex, path.join(work, 'way'), path.join(me, '.claude'), moved, me]) assert.ok(wants({ write: [work, at] }) && wants(entry(named(at))), at);
  assert.ok(wants(entry({ type: 'special', value: { kind: 'root' } })) && wants(entry({ type: 'glob_pattern', pattern: `${codex}/**` })));
  for (const at of [work, path.join(me, 'docs')]) assert.ok(!wants({ write: [at] }) && !wants(entry(named(at))), at);
  assert.ok(!wants(null) && !wants({ read: [codex], write: null }) && !wants(entry(named(codex), 'read')) && !wants(entry({ type: 'special', value: { kind: 'tmpdir' } })));
});

test('a path without a drive is on the drive of the folder worked in, not of Faber', windows, (t) => {
  const own = process.cwd().charAt(0);
  // Nothing has to be there: at least one of the two is no drive Faber runs on.
  const [far, other] = ['Q', 'R', 'S'].filter((name) => name !== own.toUpperCase()) as [string, string];
  const read = (drive: string) => (name: string): string | null => ({ USERPROFILE: `${drive}:\\me`, GH_CONFIG_DIR: `${drive}:\\moved` })[name] ?? null;
  // The same folders on a drive that is not Faber's and on Faber's own, asked for by an AI that works on either.
  for (const drive of [far, own]) {
    stores(t, { profiles: [`${drive}:\\faber-data`] });
    const closed = [`${drive}:\\faber-keys`];
    for (const work of [`${drive}:\\work`, `${other}:\\work`]) {
      const same = work.startsWith(drive);
      const said = (what: string): string => `${what} from ${work}, closed on ${drive}:`;
      for (const at of ['/faber-keys/a', '\\faber-keys\\a', '\\FABER-KEYS\\new\\a', '/x/../faber-keys/a', '/../faber-keys']) {
        assert.equal(namesProtected('Write', { file_path: at }, work, closed), same, said(at));
        assert.equal(namesProtected('Bash', { command: `rm "${at}"` }, work, closed), same, said(`rm ${at}`));
        assert.equal(namesProtected('permissions', { permissions: { fileSystem: { write: [at] } } }, work, closed), same || at.includes('..'), said(`leave for ${at}`));
      }
      assert.equal(deniesDataWrite('ask', 'Write', { file_path: '/faber-data/settings.json' }, work), same, said('/faber-data'));
      assert.equal(touchesCredentials({ command: 'type \\moved\\x' }, work, read(drive)), same, said('type \\moved'));
      assert.equal(touchesCredentials({ file_path: '/moved/x' }, work, read(drive)), same, said('/moved'));
      for (const at of ['/me/.claude', '\\me', '/']) assert.equal(touchesSignIn({ grantRoot: at }, work, read(drive), 'fileChange'), same, said(`leave for ${at}`));
      // Nobody can say where a file on a drive that is not there would land.
      for (const land of [lander(work), (at: string) => landsAt(at, work)]) assert.equal(land('\\no-such\\b'), work.startsWith(own) ? `${own}:/no-such/b` : null);
    }
  }
  // Without a folder it can only be this process's own.
  assert.ok(namesProtected('Write', { file_path: '/faber-keys/a' }, null, [`${own}:\\faber-keys`]));
  // In a share it is a place of that share.
  assert.ok(namesProtected('Write', { file_path: '\\..\\..\\keys\\a' }, '//nas/work/app', ['//nas/work/keys']));
});

test('Faber\'s records are refused by name in every mode', () => {
  const input = { file_path: 'C:/Users/example/AppData/Roaming/Faber-storage.json' };
  assert.ok(deniesDataWrite('dontAsk', 'Write', input, null));
  assert.ok(!deniesDataWrite('dontAsk', 'Read', input, null));
  assert.ok(deniesDataWrite('dontAsk', 'PowerShell', { command: "Set-Content ../FABER-STORAGE.JSON '{}'" }, null));
  for (const name of ['decisions-kept.json', 'faber-trust/x', 'local-models.json', 'taste.md', 'lessons.md::$DATA', 'TASTE.md. ']) assert.ok(namesRecord({ a: [`x/${name}`] }), name);
  assert.ok(!namesRecord({ file_path: 'a', content: 'taste.md', old_string: 'faber-trust' }));
  assert.ok(!namesRecord('my-taste.md'));
});

test('the storage choice is refused by path as well as by name', windows, (t) => {
  const root = folder(t);
  const data = make(root, 'Faber');
  put(path.join(root, 'Faber-storage.json'));
  stores(t, { profiles: [data] });
  link(root, path.join(make(root, 'work'), 'way'));
  const write = (file: string): boolean => deniesDataWrite('ask', 'Write', { file_path: file }, path.join(root, 'work'));
  assert.ok(write('way/Faber/settings.json'), 'through a link');
  assert.ok(write('../faber/new/deep/a.json'));
  assert.ok(write('way/faber/new/nul'), 'no null device in a folder that is not there');
  assert.ok(write('\\\\?\\' + path.join(data, 'x')));
  assert.ok(!write('way/other.txt') && !write('../Faber2/a') && !write('a.txt'));
  const run = (command: string, cwd = root): boolean => deniesDataWrite('auto', 'Bash', { command }, cwd);
  assert.ok(run(`echo a>${data}\\x`) && run("rm 'Faber/a b'") && run('x', data) && run('C:\\x\\tool.exe', data), 'and any command run there');
  assert.ok(!run('cat Faber/settings.json') && !run('pwd', data) && run('cat -v Faber/a'));
  assert.ok(!deniesDataWrite('dontAsk', 'Bash', { command: 'rm -rf Faber' }, root));
  assert.ok(!write(`a${'/a'.repeat(20)}`));
});

test('without knowing where the Stores are, nothing is let through', (t) => {
  const before = connectStoreRoots(null);
  t.after(() => connectStoreRoots(before));
  assert.throws(() => deniesDataWrite('ask', 'Write', { file_path: 'a' }, null));
  stores(t);
  assert.ok(!deniesDataWrite('ask', 'Write', { file_path: 'a' }, null), 'no Store is open');
});

test('a never touch path is refused to writes and commands but not to reads', windows, (t) => {
  const root = folder(t);
  const old = put(path.join(root, 'legacy/old.rs'));
  make(root, 'src');
  const kept = [path.join(root, 'legacy')];
  const refused = (tool: string, input: unknown, cwd = root): boolean => namesProtected(tool, input, cwd, kept);
  assert.ok(refused('Edit', { file_path: old, old_string: 'a', new_string: 'b' }));
  assert.ok(refused('Write', { file_path: path.join(root, 'legacy/new.rs') }));
  assert.ok(refused('Bash', { command: 'rm -rf legacy' }));
  assert.ok(refused('mcp__fs__move_file', { source: old, destination: path.join(root, 'src/old.rs') }));
  assert.ok(refused('Bash', { command: 'echo x > ./legacy/old.rs' }));
  assert.ok(refused('item/commandExecution/requestApproval', 'git checkout -- legacy/old.rs'));
  assert.ok(!refused('Read', { file_path: old }), 'reading is not touching');
  assert.ok(!refused('Bash', { command: 'cat legacy/old.rs' }));
  assert.ok(!refused('Edit', { file_path: path.join(root, 'src/lib.rs'), new_string: 'legacy' }));
  assert.ok(!refused('Bash', { command: 'rm -rf legacy-copy' }), 'a neighbour with the same start is not the folder');
  assert.ok(!refused('Bash', { command: 'cargo test', description: 'run the legacy tests' }), 'a description names nothing');
  assert.ok(!refused('Agent', { prompt: 'look at legacy and report' }), 'a prompt names nothing');
  assert.ok(refused('MultiEdit', { edits: [{ file_path: old, new_string: 'x' }] }));
  assert.ok(refused('Bash', { command: 'rm -rf .' }, kept[0]), 'a command run inside it');
  assert.ok(!namesProtected('Bash', { command: 'rm -rf legacy' }, root, []));
  // More permissions, under the name the driver passes: the path itself, whatever holds it, and nothing beside it.
  const asks = (fileSystem: unknown): boolean => refused('item/permissions/requestApproval', { permissions: { network: { enabled: true }, fileSystem } });
  const grant = (at: string): boolean => asks({ write: [at] });
  assert.ok(grant(path.join(root, 'legacy')) && grant(old));
  assert.ok(grant(root), 'the folder around it opens it too');
  assert.ok(grant(path.parse(root).root), 'the whole drive');
  assert.ok(grant(`${root}\\gone\\..\\legacy`), 'a way round');
  assert.ok(grant(`${root}\\gone\\..\\other`), 'a way round to what is not there, which cannot be resolved');
  assert.ok(asks({ entries: [{ path: { type: 'special', value: { kind: 'root' } }, access: 'write' }] }));
  assert.ok(asks({ newKind: ['x'] }) && asks('all') && grant('relative'), 'a grant Faber does not know');
  assert.ok(!grant(path.join(root, 'src')));
  assert.ok(!asks({ read: [old], write: null }), 'reading is not touching');
  assert.ok(!asks(null));
});

/** Whether the CLI would close `at` by one of the rules: `?` is any character, `[abc]` one of those, `*` the rest of the name. */
function closes(rule: string, prefix: string, at: string): boolean {
  const pattern = rule.slice(prefix.length, -1);
  const cut = pattern.lastIndexOf('/') + 1;
  if (!at.startsWith(pattern.slice(0, cut))) return false;
  const name = at.slice(cut).split('/')[0] ?? '';
  const text = pattern.slice(cut).replace(/\?|\*|\[[^\]]*\]|[^]/g, (part) => (part === '?' ? '.' : part === '*' ? '.*' : part.length > 1 ? part : `\\${part}`));
  return pattern.slice(cut).startsWith('.') || pattern.includes('**') ? false : new RegExp(`^${text}$`).test(name);
}
test('a copy\'s Store is closed everywhere but at the copy', () => {
  const id = '0964298c-7a1d-4ca7';
  const rules = storeEditRules('C:/Users/me/Faber', [`c:\\users\\me\\faber\\copies\\${id}`]);
  const closed = (at: string): boolean => rules.some((rule) => closes(rule, 'Edit(//c/Users/me/Faber/', at));
  for (const at of ['settings.json', 'conversations/a.json', 'copies2/a', 'copy/a', 'copies/1964298c-7a1d-4ca7/a', 'copies/0964298c-7a1d-4ca8/a', `copies/${id}-x/a`]) assert.ok(closed(at), at);
  for (const at of ['a.txt', 'src/settings.json', '[id].tsx']) assert.ok(!closed(`copies/${id}/${at}`), at);
  for (const name of ['.git', '.git[. :]*', 'git~*']) assert.ok(rules.includes(`Edit(//c/Users/me/Faber/copies/${id}/**/${name})`), name);
  assert.ok(rules.join('').length < 4_000, 'the launch line has little room');
  assert.ok(rules.includes('Edit(//c/Users/me/Faber/[0-9a-bd-z._-]*)') && rules.includes('Edit(//c/Users/me/Faber/copies/[1-9a-z._-]*)'));
  assert.ok(rules.includes(`Edit(//c/Users/me/Faber/copies/${'?'.repeat(8)}[0-9a-z._]*)`), 'the dash of a name');
  const whole = ['Edit(//c/Users/me/Faber/**)', 'Write(//c/Users/me/Faber/**)'];
  for (const own of [[], ['C:/Users/me/Faber'], ['C:/Users/me/Faber2/copies/a'], ['C:/Users/me/Faber/co*/a']]) assert.deepEqual(storeEditRules('C:/Users/me/Faber', own), whole);
});

test('an edit of the copy stays in the copy', windows, (t) => {
  const dir = folder(t);
  const copy = make(dir, 'copies/one');
  const other = make(dir, 'copies/two');
  make(copy, 'src');
  put(path.join(copy, '.git'), 'gitdir: x');
  link(other, path.join(copy, 'linked'));
  link(path.join(other, 'gone'), path.join(copy, 'dangling'));
  const edits = (tool: string, at: string): boolean => editsOwnCopy(copy, copy, tool, { file_path: at, notebook_path: at });
  const full = (at: string): string => path.join(copy, at);
  for (const at of ['a.txt', 'src/new/[id].tsx', 'src/$route.tsx', 'src/../a.txt', '.env', '.github/ci.yml', full('src/a.txt'), full('SRC\\a.txt').toUpperCase()]) {
    for (const tool of ['Edit', 'Write', 'NotebookEdit']) assert.ok(edits(tool, at), `${tool} ${at}`);
  }
  for (const at of [
    '', '.', '..', '../two/a.txt', 'src/../../two/a.txt', 'linked/a.txt', 'dangling/a.txt', 'linked', '.git', '.GIT', '.git.', 'a/.git/config', 'a.txt:stream', 'a.txt.',
    'a.txt ', 'C:a.txt', '/a.txt', '//host/share/a.txt', '~/a.txt', ' ~/a.txt', '~/a.txt/../../../two/a', path.join(other, 'a.txt'), full('.git'), `${copy}2/a.txt`,
  ]) assert.ok(!edits('Write', at), at);
  assert.ok(!edits('Bash', 'a.txt') && !edits('mcp__x__Write', 'a.txt'));
  const missing = path.join(dir, 'missing');
  assert.ok(!editsOwnCopy(missing, missing, 'Write', { file_path: 'a.txt' }));
  // A project in a subfolder of its repository: the rest of the copy is this conversation's too.
  const fromSrc = (at: string): boolean => editsOwnCopy(copy, path.join(copy, 'src'), 'Write', { file_path: at });
  assert.ok(fromSrc('a.txt') && fromSrc('../a.txt') && !fromSrc('../.git') && !fromSrc('../../two/a.txt'));
  rmSync(path.join(copy, '.git'));
});

test('a command or a patch of Codex may write in its own copy, and nowhere else in the Store', windows, (t) => {
  const root = folder(t);
  const data = make(root, 'Faber');
  const [copy, other] = [make(data, 'copies/one'), make(data, 'copies/two')];
  make(copy, 'src');
  put(path.join(copy, '.git'), 'gitdir: x');
  make(copy, 'sub dir');
  link(other, path.join(copy, 'way'));
  stores(t, { profiles: [data] });
  const [command, patch] = ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'];
  const refused = (tool: string, input: unknown, cwd = copy, own = [copy]): boolean => deniesDataWrite('ask', tool, input, cwd, own);
  const full = (at: string): string => path.join(copy, at);
  const inside = [
    'Set-Content a.txt 1', `Set-Content -LiteralPath '${full('a b.txt')}' -Value 'x: 1'`, `echo x > "${full('a.txt')}"`, 'cd src; Set-Content a.txt 1', `cd "${full('sub dir')}"; Set-Content a.txt 1`,
    `node ${copy.replaceAll('\\', '/')}/a.js -x`, `git -C "${copy}" status`, `npm run build && ${'node a.js '.repeat(60)}`, 'rg -n "foo: bar" src | Select-Object -First 5',
    `git -C "${copy}" log main..HEAD`, 'node -e "f(...$a)"',
  ];
  for (const line of inside) assert.ok(!refused(command, line), line);
  assert.ok(refused(command, 'Set-Content a.txt 1', copy, []), 'with no copy of its own the folder is closed, as before');
  const outside = [
    'Set-Content ..\\..\\settings.json x', 'cd ..\\..; Set-Content settings.json x', `Set-Content '${full('..\\two\\x')}' x`, `Set-Content '${copy}\\..\\two\\x' x`, `Set-Content '${path.join(other, 'x')}' x`, `del ${copy}2\\x`,
    `Remove-Item -Recurse ${data}`, `cmd /c "echo x > ${data}\\channel\\secret"`, `Copy-Item '${full('a.txt')}' '${path.join(data, 'settings.json')}'`, 'rm .git', `Remove-Item '${full('.git')}' -Force`,
    'del $PWD\\..\\two\\f.txt', 'del $PWD\\..,x', 'rmdir /s /q %CD%\\..', 'rm -rf "${PWD}/.."', `Remove-Item ${copy}\\"..\\two"`,
    'Set-Content way\\x.json 1', `Set-Content '${full('way\\x.json')}' 1`, 'cd way; Set-Content x.json 1',
  ];
  for (const line of outside) assert.ok(refused(command, line), line);
  assert.ok(refused(command, 'dir', data) && refused(command, 'x', path.join(data, 'copies')), 'a command run beside the copy');
  const change = (at: string, move?: string): unknown => [{ path: at, kind: { type: 'update', move_path: move ?? null } }];
  assert.ok(!refused(patch, change(full('a.txt'))) && !refused(patch, change('a.txt')));
  for (const [at, move] of [[path.join(data, 'settings.json')], ['way\\x.json'], ['.git'], ['.git::$DATA'], ...(existsSync(full('GIT~1')) ? [['GIT~1::$DATA']] as const : []), [full('.GIT:x')], ['.git::$INDEX_ALLOCATION\\x'], ['..\\two\\x'], [full('a.txt'), path.join(data, 'x')]] as const) assert.ok(refused(patch, change(at, move)), `${at} ${move}`);
  assert.ok(refused(patch, { changes: [], grantRoot: copy }), 'leave for a whole folder');
});

/** Other names Windows has for the same disk, which nobody can compare: of a volume, of a device and of the system itself. */
const deviceNames = (at: string): string[] => {
  const below = at.slice(3);
  const volume = '\\\\?\\Volume{db4c4d36-0000-0000-0000-100000000000}\\';
  const names = [volume, volume.replace('?', '.'), '\\\\?\\GLOBALROOT\\Device\\HarddiskVolume3\\', '\\\\?\\Global\\C:\\'].map((name) => name + below);
  return [...names, ...names.map((name) => name.replaceAll('\\', '/')), ...names.map((name) => ` ${name}`), `\\??\\${at}`];
};
test('a device name of a disk is no new file of the copy', windows, (t) => {
  const dir = folder(t);
  const copy = make(dir, 'copies/one');
  for (const at of [path.join(dir, 'copies', 'two', 'x.txt'), path.join(copy, 'x.txt')]) {
    for (const file of deviceNames(at)) {
      for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) assert.ok(!editsOwnCopy(copy, copy, tool, { file_path: file, notebook_path: file }), `${tool} ${file}`);
    }
  }
});

test("a grant or a change keyed by its path is refused in Faber's data, by a device name too", windows, (t) => {
  const root = folder(t);
  const [data, work] = [make(root, 'data'), make(root, 'work')];
  stores(t, { profiles: [data] });
  const change = 'item/fileChange/requestApproval';
  const asks = (at: string): [string, unknown][] => [
    ['Write', { file_path: at }],
    [change, { grantRoot: at }],
    [change, { [at]: { type: 'add', content: 'x' } }],
    ['item/permissions/requestApproval', { permissions: { fileSystem: { write: [at] } } }],
  ];
  const file = path.join(data, 'settings.json');
  for (const at of [file, ...deviceNames(file)]) {
    for (const [tool, input] of asks(at)) assert.ok(deniesDataWrite('ask', tool, input, work), `${tool} ${JSON.stringify(input)}`);
  }
  // The same for a folder the person closed, whatever form the leave to write there has.
  const closed = path.join(root, 'closed');
  const leave = (at: string): unknown[] => [{ write: [at] }, { entries: [{ access: 'write', path: { type: 'path', path: at } }] }];
  for (const at of [closed, ...deviceNames(closed)]) {
    for (const fileSystem of leave(at)) assert.ok(namesProtected('item/permissions/requestApproval', { permissions: { fileSystem } }, work, [closed]), JSON.stringify(fileSystem));
    assert.ok(namesProtected(change, { grantRoot: at }, work, [closed]), at);
  }
  for (const fileSystem of leave(work)) assert.ok(!namesProtected('item/permissions/requestApproval', { permissions: { fileSystem } }, work, [closed]));
  for (const [tool, input] of asks(path.join(work, 'src/a.txt'))) assert.ok(!deniesDataWrite('ask', tool, input, work), JSON.stringify(input));
});

test("a command that names a closed place in the system's own form is refused, and `??` alone is no path", windows, (t) => {
  const root = folder(t);
  const [data, work, closed, plainFolder] = [make(root, 'data'), make(root, 'work'), make(root, 'closed'), make(root, 'open')];
  stores(t, { profiles: [data] });
  const forms = (at: string): string[] => [at, `\\\\?\\${at}`, ...['\\??\\', '\\\\?\\GLOBALROOT\\??\\', '\\\\.\\GLOBALROOT\\DosDevices\\', '\\\\?\\Global\\', '/??/'].map((start) => start + at)];
  const commands = (at: string): string[] => [`Set-Content ${at}\\a.txt x`, `Set-Content -Path '${at}\\a.txt' x`, `echo x>"${at}\\a b.txt"`];
  const refused = (tool: string, command: string): boolean => namesProtected(tool, { command }, work, [closed]) || deniesDataWrite('ask', tool, { command }, work);
  for (const tool of ['Bash', 'PowerShell']) {
    for (const command of [closed, data].flatMap(forms).flatMap(commands)) assert.ok(refused(tool, command), `${tool} ${command}`);
    for (const command of forms(plainFolder).flatMap(commands)) assert.ok(!refused(tool, command), `${tool} ${command}`);
    for (const command of ['$a ?? $b', 'node -e "x ??= y"', 'ls src/??/a.ts', 'dir ??', 'git log -- "??/a"', 'rg "a\\??b"', 'cat /??/a', 'echo "why??"', 'grep -E "\\??\\w" a.ts', 'node -e "a??\'b\'"']) assert.ok(!refused(tool, command), command);
  }
  assert.equal(unified('\\??\\UNC\\host\\share'), '//host/share');
});

test('a closed place is known as Cygwin and WSL write its drive', windows, (t) => {
  const root = folder(t);
  const [data, work, closed] = [make(root, 'data'), make(root, 'work'), make(root, 'closed')];
  for (const name of ['.ssh', '.codex', '.agents', 'open']) make(root, name);
  for (const [name, to] of [['keys', '.ssh'], ['conf', '.codex'], ['ag', '.agents']] as const) link(path.join(root, to), path.join(root, name));
  stores(t, { profiles: [data] });
  const change = 'item/fileChange/requestApproval';
  const below = root.slice(2).replaceAll('\\', '/');
  for (const start of ['/f', '/cygdrive/f', '/cygdrive/F', '/proc/cygdrive/f', '/mnt/f', '/mnt/F'].map((way) => way.replace(/f$/i, (last) => (last === 'f' ? root.charAt(0).toLowerCase() : root.charAt(0))))) {
    const at = (name: string): string => `${start}${below}/${name}`;
    const writes = (file: string): [string, unknown][] => [['Write', { file_path: file }], ['Bash', { command: `cp a "${file}"` }], ['Bash', { command: `cp a ${file}` }], [change, { changes: [{ path: file }] }]];
    for (const [tool, input] of writes(at('closed/x'))) assert.ok(namesProtected(tool, input, work, [closed]), JSON.stringify(input));
    for (const [tool, input] of writes(at('data/x'))) assert.ok(deniesDataWrite('ask', tool, input, work), JSON.stringify(input));
    for (const [tool, input] of writes(at('open/x'))) assert.ok(!namesProtected(tool, input, work, [closed]) && !deniesDataWrite('ask', tool, input, work) && !touchesCredentials(input, work, none), JSON.stringify(input));
    assert.ok(touchesCredentials({ file_path: at('keys/id') }, work, none), start);
    assert.ok(touchesSignIn({ file_path: at('conf/auth.json') }, work, none), start);
    assert.ok(landing([at('ag/s.md')], work).loaded && !landing([at('open/s.md')], work).loaded, start);
  }
  for (const other of ['/mnt/data/x', '/mnt', '/cygdrive', '/mnt/ff/x']) assert.ok(!namesProtected('Write', { file_path: other }, work, [closed]), other);
});

test('a word that names a place outside the folder is told apart', () => {
  const roots = process.platform === 'win32' ? ['C:\\Work\\app', '\\\\?\\C:\\Work\\app'] : [];
  const outside = [
    '../app2/a', '..', 'C:\\Work\\app2\\a', '/c/work/app2', '/d', '~/a', '$HOME/a', '>../a', '$USERPROFILE/a', '$APPDATA\\a', '%TEMP%\\a', '$env:TEMP', '${HOME}/a',
    '$PWD/../other/a', '$dir/../a', '--out=../a', '/etc/hosts', '\\\\pc\\x',
  ];
  const within = ['src/../a.rs', 'C:/work/APP/a', '/c/Work/app/src', '2>/dev/null', '$PWD/a', '$homes/a', '$file', '-n', 'a', 'https://x.com/a', '\\d+', '\\', 'origin/main'];
  for (const root of roots) {
    for (const word of outside) assert.ok(leavesFolder(root, word), word);
    for (const word of within) assert.ok(!leavesFolder(root, word), word);
  }
  assert.ok(leavesFolder('/work/app', '/work/app2/a') && leavesFolder('/work/app', '../b') && !leavesFolder('/work/app', '/work/app/a'));
});

test('a secret is known by its name, and templates are none', () => {
  for (const at of ['.env', 'a/.env.local', 'x.pem', 'a.KEY', '.git/config', 'faber-trust/own-mcp/x', '.docker/x', 'no-gh-auth/x', 'Auth.json. ', '']) assert.ok(secret(at, true), at);
  for (const at of ['.env', 'x.pem', '.env.example']) assert.ok(!secret(at, false), at);
  for (const at of ['.env.example', '.env.dist', 'src/main.rs', '.git/HEAD', 'environment']) assert.ok(!secret(at, true), at);
});

test('a request of one megabyte is judged in a moment', windows, (t) => {
  const root = folder(t);
  const data = make(root, 'Faber');
  stores(t, { profiles: [data] });
  const mega = (piece: string): string => piece.repeat(Math.ceil(1_000_000 / piece.length));
  let count = 0;
  const texts = {
    spaces: mega(' '), dots: `a${mega('.')}x`, dotsAndSpaces: `a${mega('. ')}x`, slashes: `C:${mega('/')}x`, up: mega('../'), deep: mega('a/'), quotes: mega('"'), nested: mega(`"'`),
    hashes: mega('#\n'), dollars: mega('$('), words: mega('ab '), different: Array.from({ length: 150_000 }, () => `w${count++}`).join(' '),
    long: Array.from({ length: 31 }, () => `${'a/'.repeat(16_000)}x`).join(' '), roots: mega(`${data}x `), auth: mega('auth.json '),
  };
  for (const [name, command] of Object.entries(texts)) {
    const from = performance.now();
    words(command, false);
    deniesDataWrite('ask', 'Bash', { command }, root);
    touchesCredentials({ command }, root, none);
    touchesSignIn({ command }, root, none);
    leavesFolder(root, command);
    const took = performance.now() - from;
    if (process.env.FABER_TEST_TIMES) console.log(name, Math.round(took));
    assert.ok(took < 6_000, `${name} took ${took} ms`);
  }
});
