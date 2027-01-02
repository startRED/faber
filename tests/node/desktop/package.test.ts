// The package holds every file the app opens (scripts/release/package-files.mjs): a missing one would only show on a person's PC.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { APP, CLI, fileList, joinApp, packedFor, previousFiles, stageApp } from '../../../scripts/dist.mjs';
import { needsOf, readsOf } from '../../../scripts/release/package-files.mjs';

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
let cliFiles: string[] | undefined;
/** What the command line needs of the app as it was staged. */
const ofCli = (): string[] => (cliFiles ??= packedFor([CLI], staged));

test('the package holds everything the app and the command line open', () => {
  const app = packedFor(APP, staged);
  // One of each kind: a script, the screen, the words, a guide a session reads, a program, a theme, a package.
  for (const file of ['src/desktop/preload.cjs', 'dist/assets/main.js', 'ui/locales/startup-refusal.json', 'src/projects/guide/guide.md',
    'src/engine/dictation/worker.py', 'assets/themes.json', 'assets/tray-32.png', 'node_modules/marked/lib/marked.esm.js']) {
    assert.ok(app.includes(file), file);
  }
  const cli = ofCli();
  assert.ok(cli.length < app.length / 2, `the command line carries ${cli.length} files`);
});

test('the installer puts the command line in place after the program it starts, and that one after all else', () => {
  assert.deepEqual(fileList(['faber.exe', 'bin/faber.exe', 'resources/app.asar', 'a.dll']).slice(-3), ['uninstall.exe', 'faber.exe', 'bin\\faber.exe']);
  assert.throws(() => fileList(['faber.exe']), /bin/);
});

const installer = readFileSync(path.resolve(import.meta.dirname, '../../../installer/windows/faber.nsi'), 'utf8');
const transaction = readFileSync(path.resolve(import.meta.dirname, '../../../installer/windows/transaction.nsh'), 'utf8');
const uninstall = installer.slice(installer.indexOf('Section Uninstall'));
const body = (name: string) => transaction.split('Function ${un}' + name)[1]?.split('FunctionEnd')[0] ?? '';

test('repair publishes the whole package after saving the old manifest, including stale files', () => {
  assert.match(body('Save'), /inspect before[\s\S]*?PhaseChange preparing saving[\s\S]*?save before/);
  assert.match(installer, /Call Save[\s\S]*?PhaseChange saving publishing[\s\S]*?publish after[\s\S]*?PhaseChange publishing installed/);
  assert.doesNotMatch(installer, /RemoveStale/);
});

test('a blocked rollback leaves the journal, both trees and the next sign-in intact, without opening a mixed version', () => {
  const rollback = body('Rollback');
  assert.match(rollback, /withdraw after[\s\S]*?\$Blocked = 1\s+Return[\s\S]*?publishing saving[\s\S]*?restore before[\s\S]*?\$Blocked = 1\s+Return[\s\S]*?saving preparing[\s\S]*?Clean/);
  assert.doesNotMatch(rollback, /Delete|RMDir/);
  assert.match(installer, /Function OpenAgain\s+\$\{If\} \$Incomplete = 1[\s\S]*?Return[\s\S]*?Exec /);
  assert.match(installer, /Call Rollback\s+\$\{If\} \$Incomplete = 1[\s\S]*?\$\{Else\}[\s\S]*?install-undone the failed install was undone/);
  assert.match(rollback, /saving preparing\s+\$\{EndIf\}\s+!if "\$\{un\}" == ""\s+\$\{If\} \$Aside != ""[^!]*!insertmacro Walk "" back after "\$Aside"[^!]*!endif\s+Call \$\{un\}ClearRetry\s+Call \$\{un\}Clean/);
});

test('the old transaction is recovered before the disk check or any new staging', () => {
  assert.match(installer, /Section Install[\s\S]*?Call LockFolder[\s\S]*?GetDiskFreeSpaceExW[\s\S]*?Call Prepare/);
  assert.match(body('LockFolder'), /Call .*Recover/);
  assert.match(body('Recover'), /\.installed[\s\S]*?Finish[\s\S]*?\.removed[\s\S]*?Finish[\s\S]*?\.publishing[\s\S]*?\.saving[\s\S]*?Rollback/);
});

test('only profile cleanup recurses, and only the two profile roots can reach it', () => {
  assert.doesNotMatch(installer + transaction, /RMDir \/r|\.faber-\*|FindFirst/);
  const roots = [...uninstall.matchAll(/Push "([^"]+)"\s+Call un\.RemoveTree/g)].map((match) => match[1]);
  assert.deepEqual(roots, ['$APPDATA\\${BUNDLEID}', '$LOCALAPPDATA\\${BUNDLEID}']);
  assert.equal(uninstall.match(/Call un\.RemoveTree/g)?.length, roots.length);
  assert.match(body('Clean'), /clean after "\$New"[\s\S]*?clean before "\$Old"/);
  assert.match(body('CheckPath'), /0x410[\s\S]*?0x400/);
});

test('existing destinations require ownership before the swap, with just three names for 2.0', () => {
  assert.deepEqual(previousFiles.two, ['uninstall.exe', 'faber.exe', 'bin\\faber.exe']);
  assert.match(installer, /Call PreviousFiles[\s\S]*?check after[\s\S]*?Abort[\s\S]*?Call SwapIn/);
  assert.match(installer, /aside after[\s\S]*?\$Blocked = 1\s+Return[\s\S]*?Call Save/);
  assert.match(transaction, /Function MoveAside[^!]*\$Aside == ""[^!]*CreateDirectoryW/);
  assert.match(body('OneFile'), /"aside"[\s\S]*?before\.txt[\s\S]*?FileRead[\s\S]*?\$3 == "\$R1\$/);
  for (const file of ['../other', 'bin/*', 'C:/data', '/file', 'a?b']) {
    assert.throws(() => fileList([...previousFiles.two, file]), /cannot name/);
  }
});

test('uninstall stages the whole list before committing removal, including the edition', () => {
  assert.match(uninstall, /CopyFileW[\s\S]*?Call un\.Save[\s\S]*?Call un\.Rollback[\s\S]*?Abort[\s\S]*?Call un\.CommitRemoval[\s\S]*?edition_remove[\s\S]*?Call un\.Finish/);
  assert.match(body('Finish'), /DeleteRegKey HKCU "\$\{UNINSTKEY\}"[\s\S]*?removed preparing[\s\S]*?Clean/);
  assert.doesNotMatch(uninstall, /Delete "\$INSTDIR|UNFILES/);
});

test('both operations hold one exclusive, delete-on-close file in the destination', () => {
  assert.match(installer, /Section Install[\s\S]*?Call LockFolder/);
  assert.match(uninstall, /Section Uninstall\s+Call un\.LockFolder/);
  assert.match(body('LockFolder'), /CreateFileW\(w "\$INSTDIR\\\.faber-install\.lock", i 0x10080, i 0, p 0, i 4, i 0x00200000[\s\S]*?SetFileInformationByHandle\(p r0, i 4, \*i 1, i 1\)[\s\S]*?EXIT_BUSY/);
});

test('a stale lock is reopened without following or deleting a link', () => {
  assert.match(body('LockFolder'), /P<> -1[\s\S]*?GetFileInformationByHandle[\s\S]*?\$2 <> 0[\s\S]*?& 0x410\s+\$\{If\} \$2 = 0\s+System::Call 'kernel32::SetFileInformationByHandle[\s\S]*?\$2 <> 0\s+StrCpy \$Lock \$0/);
});

test('only completed cleanup can yield its folder to another transaction', () => {
  assert.match(body('LockFolder'), /Call \$\{un\}Recover\s+\$\{If\} \$Blocked = 1[\s\S]*?EXIT_RUNNING\}\s+Abort[\s\S]*?\.preparing"\s+IntOp \$Slot \$Slot \+ 1[\s\S]*?IntOp \$Slot \$Slot - 1/);
  assert.match(body('Recover'), /\.preparing"[\s\S]*?FileExists\} "\$NextTxn"[\s\S]*?Return[\s\S]*?Call \$\{un\}Rollback/);
  assert.match(body('Clean'), /FileExists\} "\$Txn\\before\.txt"\s+\$\{AndIfNot\} \$\{FileExists\} "\$Txn\\after\.txt"[\s\S]*?RMDir .*\.preparing"/);
});

test('extraction waits for both lists and registration to reach disk', () => {
  assert.match(installer, /File "\/oname=\$Txn\\after\.txt".*\s+\$\{If\} \$\{Errors\}\s+Abort\s+\$\{EndIf\}\s+Call FlushMetadata\s+\$\{If\} \$Blocked = 1\s+\$\{If\} \$Held == ""\s+StrCpy \$Reason "blocked"\s+Push ".*"\s+Call Note\s+MessageBox .*\s+\$\{EndIf\}\s+Abort\s+\$\{EndIf\}\s+SetOutPath \$New\s+File \/r/);
  assert.match(body('FlushMetadata'), /before\.txt"\s+Call \$\{un\}Flush[\s\S]*?after\.txt"\s+Call Flush[\s\S]*?package\.ini"\s+Call Flush/);
  assert.match(body('Save'), /Call un\.FlushMetadata[\s\S]*?Return[\s\S]*?PhaseChange preparing saving/);
});

test('only a sharing violation retries the exclusive lock, for at most two seconds', () => {
  assert.match(body('LockFolder'), /\$\{For\} \$2 0 20\s+.*CreateFileW.*\.faber-install\.lock.*p \.r0 \? e'\s+Pop \$1\s+\$\{If\} \$0 P<> -1\s+\$\{OrIf\} \$1 <> 32.*\s+\$\{OrIf\} \$2 = 20\s+\$\{Break\}\s+\$\{EndIf\}[\s\S]*?Sleep 100\s+\$\{Next\}/);
});

test('a failed metadata flush reports the file once before extraction', () => {
  assert.match(body('Flush'), /FlushFileBuffers.*i \.r2[\s\S]*?\$\{If\} \$2 = 0\s+StrCpy \$Blocked 1\s+\$\{EndIf\}\s+Return/);
  assert.match(installer, /Call FlushMetadata\s+\$\{If\} \$Blocked = 1\s+\$\{If\} \$Held == ""\s+StrCpy \$Reason "blocked"\s+Push "install-failed could not flush metadata: \$R3"\s+Call Note\s+MessageBox MB_ICONSTOP "\$\(otherFolder\)" \/SD IDOK\s+\$\{EndIf\}\s+Abort/);
});

test('the legacy sidecar gets a bounded retry and a holder lookup before exit 81', () => {
  assert.match(installer, /faber-sidecar\.exe"\s+;.*\s+\$\{For\} \$1 0 10\s+.*CreateFileW.*faber-sidecar\.exe.*\s+\$\{If\} \$0 P<> -1\s+\$\{OrIf\} \$1 = 10\s+\$\{Break\}[\s\S]*?Sleep 100\s+\$\{Next\}\s+\$\{If\} \$0 P= -1\s+StrCpy \$R3 "\$INSTDIR\\resources\\faber-sidecar\.exe"\s+Call FileHeld\s+Push .*open in: \$Holder"\s+Call Note\s+SetErrorLevel \$\{EXIT_FOLDER\}\s+Abort/);
});

test('recovery accepts only an empty unmarked journal after checking its attributes', () => {
  assert.match(body('Recover'), /0x410[\s\S]*?\.preparing"[\s\S]*?\$\{Else\}\s+ClearErrors\s+RMDir "\$Txn"\s+\$\{If\} \$\{Errors\}\s+StrCpy \$Blocked 1\s+Return/);
});

test('a blocked sign-in retries under the other name with the current installer', () => {
  assert.match(body('LockFolder'), /ReadRegStr .*"\$\{ONCE\}"\s+StrCpy \$RetryName "\$\{ONCE\}"\s+\$\{If\} \$0 != ""\s+StrCpy \$RetryName "\$\{ONCE\}-2"/);
  assert.match(body('LockFolder'), /Recover\s+\$\{If\} \$Blocked = 1[\s\S]*?\$Incomplete = 1[\s\S]*?after\.txt"\s+Call ScheduleRetry/);
  assert.match(installer, /Function ScheduleRetry[\s\S]*?WriteRegStr HKCU "\$\{ONCEKEY\}" "\$RetryName" '"\$EXEPATH" \/S \/UPDATE \/D=\$INSTDIR'[\s\S]*?DeleteRegValue .*"\$\{ONCE\}-2"[\s\S]*?DeleteRegValue .*"\$\{ONCE\}"/);
});

test('completed rollback and registration retire both retries without restoring a previous installer', () => {
  assert.doesNotMatch(installer + transaction, /PreviousOnce/);
  assert.match(body('ClearRetry'), /DeleteRegValue HKCU "\$\{ONCEKEY\}" "\$\{ONCE\}"\s+DeleteRegValue HKCU "\$\{ONCEKEY\}" "\$\{ONCE\}-2"\s+StrCpy \$Incomplete ""/);
  for (const name of ['Rollback', 'Finish']) assert.match(body(name), /Call \$\{un\}ClearRetry\s+Call \$\{un\}Clean/);
});

test('the 1.0 sidecar is checked only after the desktop has had a chance to close', () => {
  assert.doesNotMatch(installer.slice(0, installer.indexOf('Section Install')), /faber-sidecar\.exe/);
  assert.match(installer, /Section Install[\s\S]*?CloseProgram "" "\$INSTDIR\\faber\.exe" 1[\s\S]*?\$Legacy != ""[\s\S]*?faber-sidecar\.exe[\s\S]*?Call SwapIn/);
});

test('a staged write lock gets a bounded retry and the existing held-file message', () => {
  assert.match(body('Flush'), /\$\{For\} \$1 1 10\s+.*CreateFileW[\s\S]*?FlushFileBuffers[\s\S]*?Return[\s\S]*?Sleep 100\s+\$\{Next\}\s+Call \$\{un\}FileHeld/);
  assert.match(body('FileHeld'), /StrCpy \$Held \$R3[\s\S]*?HolderOf\s+Pop \$Holder\s+StrCpy \$Blocked 1/);
  assert.match(installer, /check after "\$New"[\s\S]*?\$Held == ""\s+Push ".*"\s+Call Note\s+MessageBox .*\$\(otherFolder\)[\s\S]*?Function \.onInstFailed[\s\S]*?!insertmacro TellHeld/);
});

test('the proof waits for reader exits and runs only a newly pending recovery after rollback', () => {
  const proof = readFileSync(path.resolve(import.meta.dirname, '../../../scripts/release/prove-install.mjs'), 'utf8');
  assert.match(proof, /await pause\(500\);\s+assert\.ok\(lives\(reader\)/);
  assert.match(proof, /reader\.send\('read'[\s\S]*?assert\.ok\(sizeRead > 0/);
  assert.match(proof, /asset\(BAD\)[\s\S]*?reg\(ONCE, '!Faber-install'\), undefined[\s\S]*?reg\(ONCE, '!Faber-install-2'\), undefined[\s\S]*?die-once[\s\S]*?const retry = reg\(ONCE, '!Faber-install'\)[\s\S]*?retry\.slice/);
});

test('only Faber can inherit 1.0, in place and after the sidecar is closed', () => {
  assert.ok(previousFiles.one.includes('resources\\faber-sidecar.exe'));
  assert.match(installer, /Function FindLegacy[\s\S]*?!if "\$\{PRODUCT\}" == "Faber"[\s\S]*?UninstallString[\s\S]*?\/currentuser/);
  assert.match(installer, /Function FolderFits[\s\S]*?\$0 != \$Legacy\s+StrCpy \$2 0/);
  assert.match(installer, /CreateFileW\(w "\$INSTDIR\\resources\\faber-sidecar\.exe", i 0x40000000[\s\S]*?EXIT_FOLDER[\s\S]*?Abort/);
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

for (const [file, target] of [
  ['desktop/edition/first', './bring.js'],
  ['worker/entry', './jobs.js'],
  ['desktop/pane/app-view', '../../contract/commands.js'],
] as const) {
  test(`${file} waits for its bundled code without a timeout`, () => {
    const code = readFileSync(path.join(staged, 'src', `${file}.js`), 'utf8');
    assert.ok(code.includes(`await import('${target}')`));
  });
}

test('a start reads a few scripts, not one for each module of the engine', async () => {
  const before = packedFor(['src/host/main.js'], staged).filter((file) => file.endsWith('.js')).length;
  const cli = ofCli();
  const act = readFileSync(path.join(staged, 'src/host/pane/act.js'), 'utf8');
  const packed = new Set(['.', ...(readdirSync(staged, { recursive: true }) as string[]).map((name) => name.replaceAll('\\', '/'))]);
  // The last test here, so the app itself is joined and not a copy of it. Named from the working folder, as
  // `dist.mjs --out <folder>` names it.
  const here = process.cwd();
  process.chdir(folder);
  const { files } = await joinApp(path.basename(staged)).finally(() => process.chdir(here));
  const text = (file: string) => readFileSync(path.join(staged, file), 'utf8');
  const imported = new Map<string, string[]>();
  const importsOf = (file: string): string[] => {
    if (!imported.has(file)) imported.set(file, readsOf(file, text(file)).imports.filter((name) => name.startsWith('.')));
    return imported.get(file)!;
  };
  /** What is loaded before the first line of `file` runs, and what it goes on to load at once. */
  const loadedBy = (file: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(file)) return seen;
    seen.add(file);
    for (const name of importsOf(file)) {
      const to = path.posix.join(path.posix.dirname(file), name);
      if (!to.includes('/locales/')) loadedBy(to, seen);
    }
    return seen;
  };
  assert.ok(before > 500, `the engine alone is ${before} scripts`);
  for (const entry of APP) {
    const { size } = loadedBy(entry);
    assert.ok(size <= 40, `${entry} loads ${size} scripts`);
  }

  // Every place a thread or another process starts from is still there, beside what it opens.
  for (const file of ['src/worker/entry.js', 'src/engine/rewind/thread.js', CLI, 'src/desktop/preload.cjs']) assert.ok(existsSync(path.join(staged, file)), file);
  assert.deepEqual(packedFor([CLI], staged), cli, 'the command line is as it was');
  assert.equal(text('src/host/pane/act.js'), act, 'what a page is given is no module');
  const main = text('src/host/main.js');
  assert.ok(!/^import .*joined/m.test(main), 'the rules of the memory come before the rest of the engine');
  // A joined file says the places of the modules inside it from where it is itself.
  const places = files.flatMap((file) => [...text(file).matchAll(/import\.meta\.dirname, "([^"]+)"|new URL\("([^"]+)", import\.meta\.url\)\.href/g)]
    .map(([, dir, address]) => path.posix.join(path.posix.dirname(file), dir ?? path.posix.dirname(address!))));
  assert.ok(places.length > 10);
  for (const place of places) assert.ok(packed.has(place.replace(/\/$/, '')), place);
});
