// The package holds every file the app opens (scripts/package-files.mjs): a missing one would only show on a person's PC.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { APP, CLI, fileList, joinApp, packedFor, stageApp } from '../../../scripts/dist.mjs';
import { needsOf, readsOf } from '../../../scripts/package-files.mjs';

const folder = mkdtempSync(path.join(tmpdir(), 'faber-package-'));
const staged = path.join(folder, 'app');
const put = (root: string, files: Record<string, string>) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
};
before(() => {
  const screen = path.join(folder, 'screen');
  put(screen, { 'index.html': '', 'assets/main.js': 'const load = (name) => import(name);' });
  stageApp(staged, '3.0.0', screen);
});
after(() => rmSync(folder, { recursive: true, force: true }));

test('the package holds everything the app and the command line open', () => {
  const app = packedFor(APP, staged);
  // One of each kind: a script, the screen, the words, a guide a session reads, a program, a theme, a package.
  for (const file of ['src/desktop/preload.cjs', 'dist/assets/main.js', 'ui/locales/startup-refusal.json', 'src/projects/guide/guide.md',
    'src/engine/dictation/worker.py', 'assets/themes.json', 'assets/tray-32.png', 'node_modules/marked/lib/marked.esm.js']) {
    assert.ok(app.includes(file), file);
  }
  const cli = packedFor([CLI], staged);
  assert.ok(cli.length < app.length / 2, `the command line carries ${cli.length} files`);
});

test('the installer puts the command line in place after the program it starts, and that one after all else', () => {
  assert.deepEqual(fileList(['faber.exe', 'bin/faber.exe', 'resources/app.asar', 'a.dll']).slice(-3), ['uninstall.exe', 'faber.exe', 'bin\\faber.exe']);
  assert.throws(() => fileList(['faber.exe']), /bin/);
});

// NSIS's own `RMDir /r` goes through a junction and empties the folder it leads to.
test('the uninstaller removes whole folders without going through a link in them', () => {
  const script = readFileSync(path.resolve(import.meta.dirname, '../../../installer/windows/faber.nsi'), 'utf8');
  const uninstall = script.slice(script.indexOf('Section Uninstall'));
  assert.doesNotMatch(uninstall, /RMDir \/r/);
  assert.equal(uninstall.match(/Call un\.RemoveTree/g)?.length, 3);
});

// Windows' Restart Manager ends everybody who has a file open: a backup that reads faber.exe would be closed with it.
test('the installer hands Restart Manager the processes of Faber, never its file, to be ended', () => {
  const windows = path.resolve(import.meta.dirname, '../../../installer/windows');
  const text = readdirSync(windows).filter((name) => /\.ns[ih]$/.test(name)).map((name) => readFileSync(path.join(windows, name), 'utf8')).join('\n');
  assert.equal(text.match(/RmShutdown/g)?.length, 1);
  const before = text.slice(0, text.indexOf('RmShutdown'));
  assert.match(before.slice(before.lastIndexOf('RmRegisterResources')), /^RmRegisterResources\(i r2, i 0, p 0, i r9, p r6,/);
  assert.doesNotMatch(text, /taskkill|KillProcess/i);
});

test('a file that is not packed is named, whatever opens it', () => {
  const taken = ['assets/tray-24.png', 'src/projects/guide/guide.md', 'src/worker/entry.js', 'src/desktop/preload.cjs', 'node_modules/marked/lib/marked.esm.js'];
  const aside = (file: string) => path.join(folder, path.basename(file));
  for (const file of taken) renameSync(path.join(staged, file), aside(file));
  try {
    assert.throws(() => packedFor(APP, staged), (e: Error) => taken.every((file) => e.message.includes(`\n  ${file} (`)));
  } finally {
    for (const file of taken) renameSync(aside(file), path.join(staged, file));
  }
});

test('the files a script opens are read from its text', () => {
  const read = (text: string) => readsOf('src/a/b.js', text);
  assert.deepEqual(read(`
    import x from './x.js'; export * from '../y.js'; const z = await import('./z.js');
    import { readFileSync } from 'node:fs';`).imports, ['./x.js', '../y.js', './z.js', 'node:fs']);
  const named = (text: string) => read(text).places;
  assert.deepEqual(named("readFileSync(new URL('./guide.md', import.meta.url))"), [{ at: 'src/a/guide.md', open: false }]);
  assert.deepEqual(named("const root = path.join(import.meta.dirname, '..', '..'); path.join(root, 'assets', `tray-${size}.png`)").at(-1), { at: 'assets/tray-', open: true });
  assert.deepEqual(named("const root = path.resolve(import.meta.dirname, '../..'); const DOCS = 'docs/x'; join(root, DOCS, name)").at(-1), { at: 'docs/x/', open: true });
  assert.throws(() => read('await import(name)'), /only known when it runs/);
});

test('a folder whose files are chosen at run time is needed whole, as the repository has it', () => {
  const [source, lacking] = [path.join(folder, 'source'), path.join(folder, 'lacking')];
  put(source, { 'src/a.ts': '', 'words/en.json': '{}', 'words/pt.json': '{}' });
  const text = "import { join } from 'node:path'; read(join(import.meta.dirname, '../words', name));";
  put(lacking, { 'src/a.js': text, 'words/en.json': '{}' });
  const { needed, missing } = needsOf(['src/a.js'], { staged: lacking, source });
  assert.deepEqual(needed, ['src/a.js', 'words/en.json', 'words/pt.json']);
  assert.deepEqual(missing, ['words/pt.json (src/a.js)']);
  put(lacking, { 'src/a.js': "import { join } from 'node:path'; read(join(import.meta.dirname, '..', name));" });
  assert.throws(() => needsOf(['src/a.js'], { staged: lacking, source }), /name the folder/);
});

test('desktop startup defers agent commands and test edition migration', () => {
  for (const [file, target] of [
    ['src/desktop/pane/app-view.js', '../../contract/commands.js'],
    ['src/desktop/edition/first.js', './bring.js'],
  ] as const) {
    const code = readFileSync(path.join(staged, file), 'utf8');
    assert.ok(readsOf(file, code).imports.includes(target), target);
    assert.ok(!readsOf(file, code.replaceAll('import(', 'deferred(')).imports.includes(target), target);
  }
});

test('a start reads a few scripts, not one for each module of the engine', async () => {
  const joined = path.join(folder, 'joined');
  cpSync(staged, joined, { recursive: true });
  // Named from the working folder, as `dist.mjs --out <folder>` names it.
  const here = process.cwd();
  process.chdir(folder);
  const { files } = await joinApp('joined').finally(() => process.chdir(here));
  const text = (file: string) => readFileSync(path.join(joined, file), 'utf8');
  /** What is loaded before the first line of `file` runs, and what it goes on to load at once. */
  const loadedBy = (file: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(file)) return seen;
    seen.add(file);
    for (const name of readsOf(file, text(file)).imports.filter((name) => name.startsWith('.'))) {
      const to = path.posix.join(path.posix.dirname(file), name);
      if (!to.includes('/locales/')) loadedBy(to, seen);
    }
    return seen;
  };
  const before = packedFor(['src/host/main.js'], staged).filter((file) => file.endsWith('.js')).length;
  assert.ok(before > 500, `the engine alone is ${before} scripts`);
  for (const entry of APP) assert.ok(loadedBy(entry).size <= 40, `${entry} loads ${loadedBy(entry).size} scripts`);

  // Every place a thread or another process starts from is still there, beside what it opens.
  for (const file of ['src/worker/entry.js', 'src/engine/rewind/thread.js', CLI, 'src/desktop/preload.cjs']) assert.ok(existsSync(path.join(joined, file)), file);
  assert.deepEqual(packedFor([CLI], joined), packedFor([CLI], staged), 'the command line is as it was');
  assert.equal(text('src/host/pane/act.js'), readFileSync(path.join(staged, 'src/host/pane/act.js'), 'utf8'), 'what a page is given is no module');
  const main = text('src/host/main.js');
  assert.ok(!/^import .*joined/m.test(main), 'the rules of the memory come before the rest of the engine');
  // A joined file says the places of the modules inside it from where it is itself.
  const places = files.flatMap((file) => [...text(file).matchAll(/import\.meta\.dirname, "([^"]+)"|new URL\("([^"]+)", import\.meta\.url\)\.href/g)]
    .map(([, dir, address]) => path.posix.join(path.posix.dirname(file), dir ?? path.posix.dirname(address!))));
  assert.ok(places.length > 10);
  for (const place of places) assert.ok(existsSync(path.join(staged, place)), place);
});
