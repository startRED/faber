// A program that is running cannot be written over or deleted: an install moves it aside and puts the new one in its place.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { place, putBackCut } from '../../../src/store/install/place.ts';
import { temporaryFolder } from '../temp.ts';
import { pause, windows } from './helpers.ts';

test('a running program is replaced with the files beside it, and comes back when one of them fails', { skip: !windows }, async () => {
  const folder = temporaryFolder('place');
  const at = (name: string): string => path.join(folder, name);
  const [program, helper] = [at('tool.exe'), at('helper.txt')];
  copyFileSync(path.join(process.env.SystemRoot ?? '', 'System32', 'cmd.exe'), program);
  const old = readFileSync(program);
  writeFileSync(helper, 'old');
  writeFileSync(at('from.exe'), 'new');
  // It reads its input, which stays open.
  const child = spawn(program, ['/d', '/q', '/k'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const ended = once(child, 'exit');
  try {
    await once(child.stdout, 'data');
    const files = [{ from: at('from.exe'), to: program }, { from: at('from.exe'), to: helper }];
    await assert.rejects(place([...files, { from: at('missing'), to: at('other') }], { root: folder, replace: true }));
    await assert.rejects(place([...files, { from: at('from.exe'), to: folder }], { root: folder, replace: true }), /is a folder/);
    assert.ok(readFileSync(program).equals(old));
    assert.deepEqual([readFileSync(helper, 'utf8'), seen(folder)], ['old', ['from.exe', 'helper.txt', 'tool.exe']]);
    await assert.rejects(place(files, { root: folder, replace: false }), { code: 'AlreadyExists' });
    await place(files, { root: folder, replace: true });
    assert.deepEqual([readFileSync(program, 'utf8'), readFileSync(helper, 'utf8')], ['new', 'new']);
    assert.match(readdirSync(folder).join(' '), /tool\.exe\.[0-9a-f]{12}\.faber-old/, 'the one running keeps its file');
  } finally {
    child.stdin.end('exit\r\n');
    await ended;
  }
  await place([{ from: at('from.exe'), to: program }], { root: folder, replace: true });
  assert.deepEqual(seen(folder), ['from.exe', 'helper.txt', 'tool.exe'], 'the next install takes it away');
});

const LOCK = '.faber-install.lock';
/** What a person would see there; the lock stays, empty. */
const seen = (folder: string): string[] => readdirSync(folder).filter((name) => name !== LOCK).sort();

/** libuv's `UV_FS_O_EXLOCK`: shares the file with nobody, as a scanner may. */
const ALONE = 0x1000_0000;
/** Holds a file as a scanner may, for `ms`. Throws when it cannot. */
function hold(file: string, ms: number): Promise<void> {
  const held = openSync(file, ALONE);
  return pause(ms).then(() => closeSync(held));
}

test('a scanner that holds the old program or the new copy for a second does not fail the install', { skip: !windows }, async () => {
  for (const which of ['old', 'new']) {
    const folder = temporaryFolder('place');
    const at = (name: string): string => path.join(folder, name);
    writeFileSync(at('tool.exe'), 'old');
    writeFileSync(at('from.exe'), 'new');
    const scans: Promise<void>[] = which === 'old' ? [hold(at('tool.exe'), 1200)] : [];
    // The new copy is whole, and nothing has moved yet.
    const step = (): void => {
      const fresh = readdirSync(folder).find((name) => name.endsWith('.faber-new'));
      if (scans.length === 0) scans.push(hold(at(fresh!), 1200));
    };
    const started = performance.now();
    await place([{ from: at('from.exe'), to: at('tool.exe') }], { root: folder, replace: true, step });
    assert.ok(performance.now() - started > 1000, `the ${which} one was held meanwhile`);
    await Promise.all(scans);
    assert.equal(readFileSync(at('tool.exe'), 'utf8'), 'new');
    assert.deepEqual(seen(folder), ['from.exe', 'tool.exe']);
  }
});

const NEW = 'the new one';
const OLD: Readonly<Record<string, string>> = { 'helper.exe': 'old', 'tool.exe': 'old' };
/** A folder with what was there `before`, and the three files of a new install beside it. */
function installed(before: Readonly<Record<string, string>> = OLD) {
  const base = temporaryFolder('place');
  const [root, from] = [path.join(base, 'bin'), path.join(base, 'from')];
  for (const dir of [root, from]) mkdirSync(dir);
  const names = ['helper.exe', 'added.dll', 'tool.exe'];
  for (const name of names) writeFileSync(path.join(from, name), NEW);
  for (const [name, text] of Object.entries(before)) writeFileSync(path.join(root, name), text);
  const files = names.map((name) => ({ from: path.join(from, name), to: path.join(root, name) }));
  const now = (): Record<string, string> => Object.fromEntries(seen(root).map((name) => [name, readFileSync(path.join(root, name), 'utf8')]));
  return { root, files, now };
}
const WHOLE = { 'added.dll': NEW, 'helper.exe': NEW, 'tool.exe': NEW };
/** An install ended by the system after its three copies and so many renames, as when Faber is killed. Fewer than none are copies
 * not made. */
async function killed(after: number, { root, files }: ReturnType<typeof installed>): Promise<void> {
  const script = `import { place } from ${JSON.stringify(new URL('../../../src/store/install/place.ts', import.meta.url).href)};
    let steps = 0;
    await place(${JSON.stringify(files)}, { root: ${JSON.stringify(root)}, replace: true, step: () => ++steps === ${after + 3} && process.kill(process.pid, 'SIGKILL') });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore', windowsHide: true });
  const [code, signal] = await once(child, 'exit') as [number | null, string | null];
  assert.ok(code !== 0 || signal !== null, 'it was cut');
}

test('an install killed after any of its copies and renames is undone by the next look, or by the next install', { skip: !windows }, async () => {
  for (let after = -2; after <= 5; after++) {
    const looked = installed();
    await killed(after, looked);
    assert.notDeepEqual(looked.now(), OLD);
    await putBackCut(looked.root);
    assert.deepEqual(looked.now(), after === 5 ? WHOLE : OLD, `cut after ${after}`);
    if (after % 2 === 0) continue;
    const again = installed();
    await killed(after, again);
    await place(again.files, { root: again.root, replace: true });
    assert.deepEqual(again.now(), WHOLE, `cut after ${after}`);
  }
});

test('what another installer put there after the cut stays, whenever it was', { skip: !windows }, async () => {
  for (const before of [OLD, {}]) {
    for (const theirs of ['theirs', NEW]) {
      for (const after of before === OLD ? [1, 4, 5] : [1, 3]) {
        const cut = installed(before);
        await killed(after, cut);
        for (const { to } of cut.files) writeFileSync(to, theirs);
        await putBackCut(cut.root);
        assert.deepEqual(cut.now(), Object.fromEntries(Object.keys(WHOLE).map((name) => [name, theirs])), `${Object.keys(before).length} before, cut after ${after}, ${theirs}`);
      }
    }
  }
});

test('one that put only some of the files keeps them, and no place stays empty', { skip: !windows }, async () => {
  const cut = installed();
  // The program is aside.
  await killed(4, cut);
  writeFileSync(path.join(cut.root, 'helper.exe'), 'theirs');
  await putBackCut(cut.root);
  assert.deepEqual(cut.now(), { 'added.dll': NEW, 'helper.exe': 'theirs', 'tool.exe': 'old' });
});

test('the same program put there by hand after a cut among the copies stays', { skip: !windows }, async () => {
  for (const name of Object.keys(WHOLE)) {
    const cut = installed({});
    // One copy of three.
    await killed(-2, cut);
    writeFileSync(path.join(cut.root, name), NEW);
    await putBackCut(cut.root);
    assert.deepEqual(cut.now(), { [name]: NEW });
  }
});

test('a look leaves an install that is running alone', { skip: !windows }, async () => {
  const { root, files, now } = installed();
  const looks: Promise<void>[] = [];
  await place(files, { root, replace: true, step: () => void looks.push(putBackCut(root)) });
  await Promise.all(looks);
  assert.deepEqual([now(), looks.length], [WHOLE, 8]);
});

test('a note that cannot be read is waited for, and while it cannot no install starts over it', { skip: !windows }, async () => {
  const cut = installed();
  // The program is aside.
  await killed(4, cut);
  const before = cut.now();
  const holding = await open(path.join(cut.root, '.faber-swap.json'), ALONE);
  await putBackCut(cut.root);
  await assert.rejects(place(cut.files, { root: cut.root, replace: true }), { code: 'EBUSY' });
  await holding.close();
  assert.deepEqual(cut.now(), before);
  await putBackCut(cut.root);
  assert.deepEqual(cut.now(), OLD);
});

test('an install whose note is held at the end is done, and the next look only takes the note away', { skip: !windows }, async () => {
  for (const during of [true, false]) {
    const { root, files, now } = installed();
    const note = path.join(root, '.faber-swap.json');
    let [steps, held] = [0, -1];
    let letGo: Promise<void> | undefined;
    // Three copies and five renames: the last one is made.
    const step = (): void => {
      if (++steps !== 8) return;
      if (during) letGo = hold(note, 300);
      else held = openSync(note, ALONE);
    };
    await place(files, { root, replace: true, step });
    await letGo;
    if (!during) {
      closeSync(held);
      assert.deepEqual(now(), { ...WHOLE, '.faber-swap.json': readFileSync(note, 'utf8') });
      await putBackCut(root);
    }
    assert.deepEqual(now(), WHOLE);
  }
});

test('a note reaches no file outside its folder, and none that the install did not make', { skip: !windows }, async () => {
  const outside = temporaryFolder('outside');
  const id = '0123456789ab';
  const sha256 = createHash('sha256').update(NEW).digest('hex');
  for (const name of ['claude.exe', 'dir', path.join('link', 'x.exe'), 'link', '../beside.exe', 'claude.exe:stream', 'claude.exe.']) {
    const { root } = installed({ 'claude.exe': 'another CLI' });
    mkdirSync(path.join(root, 'dir'));
    writeFileSync(path.join(outside, 'x.exe'), NEW);
    writeFileSync(path.join(root, '../beside.exe'), NEW);
    symlinkSync(outside, path.join(root, 'link'), 'junction');
    writeFileSync(path.join(root, '.faber-swap.json'), JSON.stringify({ id, files: [{ name, had: false, sha256 }, { name: 'gone.exe', had: false, sha256 }] }));
    const before = seen(root).filter((one) => one !== '.faber-swap.json');
    await putBackCut(root);
    assert.deepEqual(seen(root), before, name);
    assert.equal(readFileSync(path.join(root, 'claude.exe'), 'utf8'), 'another CLI');
    for (const file of [path.join(outside, 'x.exe'), path.join(root, '../beside.exe')]) assert.equal(readFileSync(file, 'utf8'), NEW, name);
  }
});

test('an install goes through no link in its folder', { skip: !windows }, async () => {
  const [{ root, files }, outside] = [installed(), temporaryFolder('outside')];
  symlinkSync(outside, path.join(root, 'more'), 'junction');
  await assert.rejects(place([...files, { from: files[0]!.from, to: path.join(root, 'more', 'x.exe') }], { root, replace: true }), /outside/);
  assert.deepEqual([readdirSync(outside), readFileSync(path.join(root, 'tool.exe'), 'utf8')], [[], 'old']);
});

test('a note with nothing to say still gives the program back, and does not stop the next install', { skip: !windows }, async () => {
  for (const text of ['', '\0'.repeat(40), '{}', '{"id":"0123456789ab","files":[{"name":"../x","had":true}]}']) {
    const cut = installed();
    await killed(4, cut);
    writeFileSync(path.join(cut.root, '.faber-swap.json'), text);
    await putBackCut(cut.root);
    // The helper was swapped already; that nothing was where the library is, only the note knew.
    assert.deepEqual(cut.now(), { ...OLD, 'added.dll': NEW });
    await place(cut.files, { root: cut.root, replace: true });
    assert.deepEqual(cut.now(), WHOLE);
  }
});

test('with no note to read, the program put aside last comes back, whatever its name', { skip: !windows }, async () => {
  for (const ids of [['000000000000', 'ffffffffffff'], ['ffffffffffff', '000000000000']]) {
    const { root, now } = installed({ 'helper.exe': 'whole' });
    for (const [i, id] of ids.entries()) {
      // The first are an earlier install's.
      if (i === 1) writeFileSync(path.join(root, '.faber-swap.json'), '');
      for (const name of ['helper.exe', 'tool.exe']) {
        writeFileSync(path.join(root, name + i), `${name} ${i}`);
        renameSync(path.join(root, name + i), path.join(root, `${name}.${id}.faber-old`));
      }
      await pause(50);
    }
    await putBackCut(root);
    const left = ['helper.exe', 'tool.exe'].map((name) => [`${name}.${ids[0]}.faber-old`, `${name} 0`]);
    assert.deepEqual(now(), { 'helper.exe': 'helper.exe 1', 'tool.exe': 'tool.exe 1', ...Object.fromEntries(left) });
  }
});

test('with no note to read, what an earlier install put aside fills an empty place and goes over nothing', { skip: !windows }, async () => {
  const { root, now } = installed({ 'tool.exe': NEW, 'helper.exe': 'old' });
  const aside = (name: string): string => path.join(root, `${name}.0123456789ab.faber-old`);
  writeFileSync(aside('tool.exe'), 'old');
  // Taken away by somebody since.
  renameSync(path.join(root, 'helper.exe'), aside('helper.exe'));
  await pause(50);
  writeFileSync(path.join(root, '.faber-swap.json'), '');
  await putBackCut(root);
  assert.deepEqual(now(), { 'helper.exe': 'old', 'tool.exe': NEW, 'tool.exe.0123456789ab.faber-old': 'old' });
});

test('two files held at once leave a mix only until the next look', { skip: !windows }, async () => {
  const { root, files, now } = installed();
  const [tool, helper] = [path.join(root, 'tool.exe'), path.join(root, 'helper.exe')];
  // The old program cannot move aside, and then the new helper cannot leave its place.
  const holding = await open(tool, ALONE);
  let placed: number | undefined;
  const step = (): void => {
    if (statSync(helper, { throwIfNoEntry: false })?.size === NEW.length) placed ??= openSync(helper, ALONE);
  };
  await assert.rejects(place(files, { root, replace: true, step }));
  await holding.close();
  closeSync(placed!);
  assert.equal(now()['helper.exe'], NEW, 'it could not go back');
  await putBackCut(root);
  assert.deepEqual(now(), OLD);
});

test('a new program that already runs when its install fails does not stop the next one', { skip: !windows }, async () => {
  const { root, files, now } = installed();
  const [tool, helper] = [path.join(root, 'tool.exe'), path.join(root, 'helper.exe')];
  copyFileSync(path.join(process.env.SystemRoot ?? '', 'System32', 'cmd.exe'), files[0]!.from);
  let steps = 0;
  let child: ChildProcess | undefined;
  // Three copies, the old helper aside, the new one in its place. The next copy is gone then, as in a quarantine.
  const step = (): void => {
    if (++steps !== 5) return;
    child = spawn(helper, ['/d', '/q', '/k'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    rmSync(path.join(root, seen(root).find((name) => /^added.*new$/.test(name))!));
  };
  try {
    await assert.rejects(place(files, { root, replace: true, step }));
    assert.equal(child?.exitCode, null, 'it runs');
    assert.deepEqual([readFileSync(tool, 'utf8'), readFileSync(helper, 'utf8')], ['old', 'old']);
    assert.match(seen(root).filter((name) => !(name in OLD)).join(' '), /^helper\.exe\.[0-9a-f]{12}\.faber-new$/);
    await place(files, { root, replace: true });
    assert.equal(readFileSync(tool, 'utf8'), NEW);
  } finally {
    if (child) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
  }
  await place(files, { root, replace: true });
  assert.deepEqual(Object.keys(now()), Object.keys(WHOLE));
});

test('the lock of a folder is one file for good, whoever opened it when', { skip: !windows }, async () => {
  const { root, files } = installed();
  await place(files, { root, replace: true });
  const early = await open(path.join(root, LOCK));
  const { ino } = await early.stat();
  await early.close();
  await place(files, { root, replace: true });
  assert.equal(statSync(path.join(root, LOCK)).ino, ino);
});

test('a scanner that holds the lock for a moment does not fail the install', { skip: !windows }, async () => {
  const { root, files, now } = installed();
  writeFileSync(path.join(root, LOCK), '');
  const scan = hold(path.join(root, LOCK), 300);
  await place(files, { root, replace: true });
  await scan;
  assert.deepEqual(now(), WHOLE);
});

test('two installs at once to one folder both end, with one of them whole', { skip: !windows }, async () => {
  const [one, two] = [installed(), installed()];
  for (const { from } of two.files) writeFileSync(from, 'second');
  const there = two.files.map(({ from, to }) => ({ from, to: path.join(one.root, path.basename(to)) }));
  await Promise.all([place(one.files, { root: one.root, replace: true }), place(there, { root: one.root, replace: true })]);
  assert.deepEqual(Object.keys(one.now()), Object.keys(WHOLE));
  assert.equal(new Set(Object.values(one.now())).size, 1);
});
