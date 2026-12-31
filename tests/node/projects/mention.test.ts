// `@` in the composer, over git answered from a script and a folder on the disk.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { after, test } from 'node:test';
import type { Mention } from '../../../src/shared/projects.ts';
import { LIMIT, find, rank } from '../../../src/projects/mention.ts';
import { temporaryFolder } from '../temp.ts';
import { scripted } from './git_support.ts';

const inside = temporaryFolder('mention');
let made = 0;
const folder = (files: readonly string[], base = inside): string => {
  const root = join(base, String(++made));
  mkdirSync(root);
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), 'x');
  }
  return root;
};
/** The checkout is itself a repository: a folder that is in none has to be elsewhere. */
const outside = (() => {
  const up = (dir: string): string[] => (dir === parse(dir).root ? [dir] : [dir, ...up(dirname(dir))]);
  const chosen = up(tmpdir()).find((dir) => !up(dir).some((one) => existsSync(join(one, '.git'))));
  assert.ok(chosen, 'a folder outside every repository');
  const root = mkdtempSync(join(chosen, 'faber-mention-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  return root;
})();
const names = (found: readonly Mention[]): string[] => found.map(({ path }) => path);

test('in a repository git lists the files, without the ignored ones', async () => {
  const root = folder(['src/parser.rs', 'src/lexer.rs', 'README.md']);
  const git = scripted(() => 'src/parser.rs\0src/lexer.rs\0README.md\0src/parsed-gone.rs\0');
  assert.deepEqual(await find(root, git, 'pars'), [{ path: 'src/parser.rs', dir: false }], 'a file deleted since is not offered');
  writeFileSync(join(root, 'lib'), 'now a file');
  assert.deepEqual(await find(root, scripted(() => 'lib/a.rs\0'), 'lib'), [], 'a folder that became a file is not offered');
  assert.deepEqual(git.calls[0]?.args, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  assert.ok(git.calls[0]?.whole.args.some((arg) => arg.startsWith('core.hooksPath=')));
  assert.deepEqual((await find(root, git, ''))[0], { path: 'src/', dir: true });
});

test('elsewhere a walk leaves out dependencies and build output', async () => {
  const root = folder(['notes.md', 'src/app.ts', 'node_modules/x/app.ts', 'target/debug/app.exe', 'dist/app.js'], outside);
  assert.deepEqual(names(await find(root, scripted(() => false), 'app')), ['src/app.ts']);
  assert.deepEqual(names(await find(root, null, '')), ['src/', 'notes.md', 'src/app.ts']);
  mkdirSync(join(root, 'assets'));
  assert.deepEqual(names(await find(root, null, 'assets')), ['assets/'], 'an empty folder is offered too');
});

test('a path that would leave the folder is never offered, nor a walk inside a repository', async () => {
  const root = folder(['ok.txt', 'private.txt']);
  assert.deepEqual(names(await find(root, scripted(() => '..\\outside.txt\0../up.txt\0/etc/passwd\0C:/x.txt\0a/../b.txt\0ok.txt\0'), '')), ['ok.txt']);
  assert.deepEqual(await find(root, scripted(() => null), 'private'), [], 'a repository git cannot list shows nothing');
});

test('nothing is offered through a linked folder, and such entries take no place in the list', async () => {
  const [root, other] = [folder(['own.txt']), folder(Array.from({ length: 60 }, (_, i) => `${i}.txt`))];
  symlinkSync(other, join(root, 'd'), 'junction');
  assert.deepEqual(names(await find(root, scripted(() => `${Array.from({ length: 60 }, (_, i) => `d/${i}.txt\0`).join('')}own.txt\0`), '')), ['own.txt']);
});

test('a name that starts with the query comes first, and the list stays small', async () => {
  const files = [...Array.from({ length: 80 }, (_, i) => `deep/tests/case_${i}_main.rs`), 'main.rs', 'src/lexer.rs'];
  const found = names(await find(folder(files, outside), null, 'MAIN'));
  assert.equal(found.length, LIMIT);
  assert.equal(found[0], 'main.rs');
  assert.ok(!found.includes('src/lexer.rs'));
  assert.deepEqual((await rank(files, 'lex').next()).value, { path: 'src/lexer.rs', dir: false });
  const order: Mention[] = [];
  for await (const mention of rank(['b/x', 'a/xb', 'x/y/z'], 'x')) order.push(mention);
  assert.deepEqual(names(order), ['x/', 'b/x', 'a/xb', 'x/y/', 'x/y/z']);
  const all: Mention[] = [];
  for await (const mention of rank(['.env', '.tool/a.json', 'contact.html', 'index.html'], '')) all.push(mention);
  assert.deepEqual(names(all), ['index.html', 'contact.html', '.env', '.tool/', '.tool/a.json'], 'the files a tool hides come after the person\'s own');
});
