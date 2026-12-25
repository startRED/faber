// A command that moves to another folder first: its words are judged from there too, as well as from where it starts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { namesProtected as namesProtectedSoon } from '../../../src/store/permissions.ts';
import { moves } from '../../../src/store/permissions/moves.ts';
import { deniesDataWrite, namesProtected, touchesCredentials, touchesSignIn } from '../../../src/store/permissions/names.ts';
import { folder, held, link, make, stores, windows } from './permissions_support.ts';

test('a move is read in the words of every shell', () => {
  for (const [command, folder] of [
    ['cd sub && npm test', 'sub'], ['cd /d D:\\a & dir', 'D:\\a'], ['cd..&&dir', '..'], ['cd\\a', '\\a'], ['CHDIR /D "a b"', 'a b'], ["cd 'a b'; ls", 'a b'], ['cd a\\ b && ls', 'a b'], ['cd a\\ && dir', 'a'],
    ['cd my notes && dir', 'my notes'], ['pushd ..\\a', '..\\a'], ['(cd "$HOME"/a; ls)', '$HOME/a'], ['Set-Location -LiteralPath ../a; ls', '../a'], ['sl a', 'a'], ['Push-Location a', 'a'],
    ['bash -c "cd a && ls"', 'a'], ['bash -c \'cd "a b" && ls\'', 'a b'], ['cmd /c "cd \\"a b\\" && dir"', 'a b'], ['git -C ../a status', '../a'], ['git -c x=y -C "a b" log', 'a b'], ['D: && dir', 'D:'], ['cd -- a', 'a'], ['cd && ls', '~'],
    ['ls\ncd a\nls', 'a'], ['\\cd a && ls', 'a'], ['env --chdir=../a ls', '../a'], ['env --chdir a ls', 'a'], ['Set-Location -LiteralPath:../a; ls', '../a'],
  ] as const) assert.ok(moves({ command }).flat().includes(folder), `${command}: ${JSON.stringify(moves({ command }))}`);
  assert.deepEqual(moves(['git', '-C', '../a', 'rm', 'x']), [['../a']]);
  for (const command of ['npm run cd-tools', 'ls abcd', 'cat x/cd', 'python -c "print(1)"', 'echo http://a', 'cd -']) assert.deepEqual(moves({ command }), [], command);
  assert.deepEqual(moves({ file_path: 'cd a', content: 'cd a' }), []);
});

test('what a command names after a move is judged from where it moved to', windows, (t) => {
  const root = folder(t);
  const work = make(root, 'work', 'sub', 'deep');
  const start = path.join(root, 'work');
  const keys = [make(root, 'keys')];
  link(root, path.join(start, 'up'));
  stores(t, { profiles: [make(root, 'data')] });
  const read = (name: string): string | null => ({ CODEX_HOME: path.join(root, 'moved'), GH_CONFIG_DIR: path.join(root, 'moved'), USERPROFILE: root })[name] ?? null;
  const below = root.slice(2);
  const bash = `/${root.charAt(0).toLowerCase()}${below.replaceAll('\\', '/')}`;
  for (const [move, up = ''] of [
    ['cd ..'], ['cd /d ..'], ['cd..'], [`cd ${root}`], [`cd "${root}"`], [`cd ${bash}`], [`cd ${below}`], ['pushd ..'], ['Set-Location ..'], ['Set-Location -Path ".."'], ['cd up'], ['cd sub && cd ../..'], ['cd sub/deep; cd ..', '../../'], ['cd sub; cd /; cd ..'],
    ['cd new-folder', '../../'],
  ] as const) {
    const rm = (name: string): object => ({ command: `${move} && rm ${up}${name}/a` });
    assert.ok(namesProtected('Bash', rm('keys'), start, keys), move);
    assert.ok(deniesDataWrite('ask', 'PowerShell', rm('data'), start), move);
    assert.ok(touchesCredentials(rm('moved'), start, read), move);
    assert.ok(touchesSignIn({ command: `${move} && cat ${up}moved/auth.json` }, start, read), move);
    // The same words about any other folder.
    assert.ok(!namesProtected('Bash', rm('other'), start, keys) && !deniesDataWrite('ask', 'Bash', rm('other'), start) && !touchesCredentials(rm('other'), start, read), move);
    assert.ok(!touchesSignIn({ command: `${move} && cat ${up}other/auth.json` }, start, read), move);
  }
  assert.ok(namesProtected('Bash', { command: 'git -C .. rm keys/a' }, start, keys) && namesProtected('Bash', { command: 'git -C .. -C work rm ../keys/a' }, start, keys));
  assert.ok(namesProtected('Bash', { command: 'git -C sub status && rm ../keys/a' }, start, keys), 'the shell itself did not move');
  assert.ok(namesProtected('PowerShell', { command: `${root.slice(0, 2)}; rm ${below.slice(1)}\\keys\\a` }, 'Q:\\', keys), 'a drive alone');

  for (const command of ['cd sub && npm test', 'cd sub/deep && git status && cat a.txt', 'cd .. && ls', 'cd / && ls', 'cd ~ && ls', 'git -C sub log -- a.ts', 'cd sub && cd deep && npm run build -- --out=dist', 'cd "sub" ; node -e "1"', 'pushd sub && npm ci && popd']) {
    for (const folder of [start, work]) {
      assert.ok(!namesProtected('Bash', { command }, folder, keys) && !deniesDataWrite('ask', 'Bash', { command }, folder) && !touchesCredentials({ command }, folder, read) && !touchesSignIn({ command }, folder, read), command);
    }
  }
  // Another tool moves nowhere, whatever its text says.
  assert.ok(!namesProtected('Write', { file_path: 'a.md', content: 'cd .. && rm keys/a' }, start, keys));
});

test('one or two moves are followed on the main loop, and more in the worker, each folder once', windows, async (t) => {
  stores(t);
  const root = folder(t);
  link(root, path.join(root, 'loop'));
  const keys = [path.join(root, 'keys')];
  const { mock } = t.mock.method(Worker.prototype, 'postMessage');
  for (const [command, sent] of [
    ['cd sub && npm test', 0], ['cd client && npm ci && cd ../server && npm ci', 0], ['cd a; cd b; cd c', 1], ['cd /a/z;'.repeat(8), 1], ['cd a\\ b;'.repeat(7), 1], [`cd lo""op;${'cd a\\ b;'.repeat(6)}`, 1], ['cd loop;'.repeat(12), 1],
  ] as const) {
    mock.resetCalls();
    const { answer, most } = await held(() => namesProtectedSoon('Bash', { command }, root, keys));
    assert.deepEqual([answer, mock.callCount()], [false, sent], command);
    assert.ok(most < 32, `${command} held the main loop for ${most} ms`);
    // However many moves lead to the same few places, those places are asked about, and not every way there.
    const asked = t.mock.method(fs, 'lstatSync');
    syncBuiltinESMExports();
    namesProtected('Bash', { command }, root, keys);
    const count = asked.mock.callCount();
    asked.mock.restore();
    syncBuiltinESMExports();
    assert.ok(count < 2_500, `${command}: ${count} looks`);
  }
  assert.ok(await namesProtectedSoon('Bash', { command: 'cd sub && cd deep && cd ../.. && rm keys/a' }, root, keys));
});

test('a word is read once, whatever its quotes and backslashes', () => {
  const many = 120_000;
  for (const command of [`cd "${'\\'.repeat(many)}`, `cd "${'`'.repeat(many)}`, `cd "${'\\'.repeat(many)}a"`, `cd '${'\\ '.repeat(many)}`, `cd ${'-a '.repeat(many)}`, 'cd "'.repeat(many / 4)]) {
    const from = performance.now();
    moves({ command });
    // The first of them took 37 seconds.
    assert.ok(performance.now() - from < 1_000, `${command.slice(0, 12)}: ${performance.now() - from} ms`);
  }
});

test('a command of many moves ends, and holds nothing else', windows, async (t) => {
  stores(t);
  const root = folder(t);
  const command = `${Array.from({ length: 3_000 }, (_, n) => `cd d${n} && rm a${n}`).join(' && ')} && cd ${root} && rm x`;
  const { answer, most } = await held(() => namesProtectedSoon('Bash', { command }, root, [path.join(root, 'keys')]));
  assert.equal(answer, false);
  assert.ok(most < 100, `held for ${most} ms`);
});
