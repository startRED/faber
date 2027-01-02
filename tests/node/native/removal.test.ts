// Removing a folder an AI worked in, against what only a real Windows does: a program that is still inside it, and a link it
// refuses to delete.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { antigravityDriver } from '../../../src/drivers/agy/open.ts';
import { agyFolder } from '../../../src/drivers/agy/folders.ts';
import type { Session } from '../../../src/drivers/contract.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { openMemoryDirectory, openRemoval, removeTree, spawn } from '../../../src/native/index.ts';
import { allowRemovals, endRemovals, removeFolder, removeWithin, removing } from '../../../src/store/removal.ts';
import { folder, server } from '../drivers/agy_support.ts';
import { identityOf, launcherOf, launchOf } from '../drivers/open_support.ts';
import { FakeProcess, Heard, TEMPORARY } from '../drivers/replay.ts';
import { atEnd, node, until, windows } from './helpers.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });
const run = promisify(execFile);
const file = (...names: string[]): string => {
  const path = join(...names);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'words');
  return path;
};
/** A program that works in `path`, so Windows does not let the folder go. The returned function ends it. */
const inside = async (t: TestContext, path: string): Promise<() => Promise<void>> => {
  const program = await node(t, "console.log('here'); setInterval(() => {}, 1000)", { cwd: path });
  await until(program.stdout, 'here');
  return async () => {
    program.kill();
    await program.exited;
  };
};
const took = async (work: Promise<unknown>): Promise<number> => {
  const from = performance.now();
  await work;
  return performance.now() - from;
};
const eventually = async (what: () => boolean, ms: number, why: string): Promise<void> => {
  for (const until = performance.now() + ms; !what(); await new Promise((resolve) => setTimeout(resolve, 20))) assert.ok(performance.now() < until, why);
};

test('one folder in use holds the removal for one limit, and all the rest goes', { skip: !windows }, async (t) => {
  const tree = join(folder(t), 'tree');
  const busy = join(tree, 'm', 'one', 'two', 'three');
  mkdirSync(busy, { recursive: true });
  const words = [file(tree, 'a.txt'), file(tree, 'm', 'b.txt'), file(tree, 'm', 'one', 'two', 'z.db'), file(tree, 'm', 'one', 'two', 'three', 'in.txt'), file(tree, 'z', 'c.txt')];
  const leave = await inside(t, busy);
  const spent = await took(assert.rejects(removeFolder(tree, 1_000)));
  assert.ok(spent < 2_500, `${spent} ms`);
  assert.deepEqual(words.filter((one) => existsSync(one)), []);
  const again = removeFolder(tree, 5_000);
  await leave();
  await again;
  assert.ok(!existsSync(tree), 'it goes once the program is gone');
  await removeFolder(tree);
  await removeFolder(join(tree, 'never', 'there'));
  const spentOnFile = await took(assert.rejects(removeFolder(file(tree)), { code: 'NotADirectory' }));
  assert.ok(spentOnFile < 1_500 && existsSync(tree), `a file in its place is refused at once, not after ${spentOnFile} ms`);
});

test('a large folder nothing refuses goes whole, in parts that leave the disk to others, unless Faber closes', { skip: !windows, timeout: 120_000 }, async (t) => {
  const tree = join(folder(t), 'tree');
  for (let i = 0; i < 40; i++) {
    mkdirSync(join(tree, `${i}`), { recursive: true });
    for (let j = 0; j < 150; j++) writeFileSync(join(tree, `${i}`, `${j}`), '');
  }
  t.after(allowRemovals);
  endRemovals();
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  // Long after it began to close, one more folder still gets its moment, and no more than that.
  const spent = await took(removeFolder(tree, 60_000).catch(() => {}));
  assert.ok(spent < 4_000, `${spent} ms`);
  allowRemovals();
  mkdirSync(join(tree, 'more'), { recursive: true });
  for (let j = 0; j < 3_000; j++) writeFileSync(join(tree, 'more', `${j}`), 'words');
  // Far less than it takes: only what refuses to go is a reason to stop.
  await removeFolder(tree, 1);
  assert.ok(!existsSync(tree));
});

const large = async (tree: string, folders: number): Promise<void> => {
  for (let i = 0; i < folders; i++) {
    const dir = join(tree, String(i));
    await mkdir(dir, { recursive: true });
    for (let j = 0; j < 200; j += 20) {
      await Promise.all(Array.from({ length: 20 }, (_, n) => writeFile(join(dir, String(j + n)), '')));
    }
  }
};

test('a quiet removal runs behind everything else, any other does not', { skip: !windows, timeout: 120_000 }, async (t) => {
  // The lowest priority any thread of this process has, looked at from outside until it is the one of background mode or the
  // folder is gone.
  const look = (tree: string, seconds: number): string => `$target = [Diagnostics.Process]::GetProcessById(${process.pid})
    [Console]::Out.WriteLine('looks'); $low = 99; $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
      $target.Refresh()
      foreach ($one in $target.Threads) { if ($one.BasePriority -lt $low) { $low = $one.BasePriority } }
      [void][Threading.Thread]::Yield()
    } while ($low -gt 4 -and $watch.Elapsed.TotalSeconds -lt ${seconds} -and [IO.Directory]::Exists('${tree.replaceAll("'", "''")}'))
    [Console]::Out.WriteLine("lowest $low")`;
  const lowest = async (quiet: boolean): Promise<number> => {
    const tree = join(folder(t), 'tree');
    await large(tree, 30);
    const eye = await spawn({ file: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-Command', look(tree, quiet ? 20 : 3)] });
    atEnd(t, () => { eye.close(); });
    let said = '';
    eye.stdout.on('data', (words: Buffer) => { said += words; });
    await eventually(() => said.includes('looks'), 30_000, 'it looks');
    await removeFolder(tree, 0, quiet);
    assert.ok(!existsSync(tree));
    await eventually(() => said.includes('lowest'), 40_000, 'it has looked');
    return Number(/lowest (\d+)/.exec(said)?.[1]);
  };
  assert.ok((await lowest(false)) > 4);
  assert.equal(await lowest(true), 4);
});

test('closing cuts a quiet removal, and what it left goes later, with nothing outside touched', { skip: !windows, timeout: 120_000 }, async (t) => {
  const [outer, elsewhere] = [folder(t), folder(t)];
  const [tree, kept] = [join(outer, 'tree'), file(elsewhere, 'kept.txt')];
  await large(tree, 60);
  symlinkSync(elsewhere, join(tree, '0', 'link'), 'junction');
  symlinkSync(elsewhere, join(tree, 'zz'), 'junction');
  const beside = file(outer, 'tree-2', 'near.txt');
  t.after(allowRemovals);
  const going = removeFolder(tree, 0, true).then(() => 'gone', (error: { code?: string }) => error.code);
  await eventually(() => !existsSync(join(tree, '0')), 30_000, 'it began');
  const spent = await took((endRemovals(), going));
  assert.equal(await going, 'TimedOut');
  assert.ok(spent < 1_500, `${spent} ms`);
  await assert.rejects(removeFolder(tree, 60_000, true), { code: 'TimedOut' }, 'none begins any more');
  allowRemovals();
  assert.ok(existsSync(tree), 'it was cut halfway');
  // The part under way when Faber closed may still hold what it is at.
  await removeFolder(tree, 5_000, true);
  assert.deepEqual([existsSync(tree), readFileSync(kept, 'utf8'), readFileSync(beside, 'utf8')], [false, 'words', 'words']);
});

test('what is asked before each part ends the removal there, and its own words come out', async () => {
  let [asked, parts] = [0, 0];
  const endless = { attempt: async () => { parts += 1; throw Object.assign(new Error('more is left'), { code: 'TimedOut' }); }, close: () => {}, [Symbol.dispose]: () => {} };
  // Also one that sounds like a folder that is gone, which counts as removed.
  const back = Object.assign(new Error('the chat is back'), { code: 'ENOENT' });
  await assert.rejects(removing(async () => endless, 60_000, false, async () => { if (++asked === 3) throw back; }), (error) => error === back);
  assert.deepEqual([asked, parts], [3, 2]);
});

test('closing waits a second for a removal, however long its part takes', async (t) => {
  t.after(allowRemovals);
  // Far longer than the part was given, as on a slow disk.
  const slow = { attempt: () => new Promise<void>((resolve) => setTimeout(resolve, 5_000)), close: () => {}, [Symbol.dispose]: () => {} };
  const going = removing(async () => slow, 60_000).then(() => 'gone', (error: { code?: string }) => error.code);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const spent = await took((endRemovals(), going));
  assert.equal(await going, 'TimedOut');
  assert.ok(spent > 800 && spent < 2_000, `${spent} ms`);
});

test('a link Windows does not let go is never gone through', { skip: !windows }, async (t) => {
  const [outer, elsewhere] = [folder(t), folder(t)];
  const tree = join(outer, 'tree');
  const theirs = file(elsewhere, 'deep', 'work.txt');
  const words = file(tree, 'sub', 'z.txt');
  const link = join(tree, 'sub', 'link');
  symlinkSync(elsewhere, link, 'junction');
  symlinkSync(elsewhere, join(outer, 'root-link'), 'junction');
  // Everyone may delete neither the link nor anything by right of its folder.
  const rule = async (on: string, ...what: string[]): Promise<void> => void (await run('icacls.exe', [on, ...what, '/L'], { windowsHide: true }));
  await rule(link, '/deny', '*S-1-1-0:(DE)');
  await rule(join(tree, 'sub'), '/deny', '*S-1-1-0:(DC)');
  try {
    await assert.rejects(removeFolder(tree, 300));
    assert.equal(readFileSync(theirs, 'utf8'), 'words', 'what it leads to stays');
    assert.ok(!existsSync(words), 'what is beside it goes');
  } finally {
    await rule(join(tree, 'sub'), '/remove:d', '*S-1-1-0');
    await rule(link, '/remove:d', '*S-1-1-0');
  }
  await removeFolder(tree);
  await removeFolder(join(outer, 'root-link'));
  assert.ok(!existsSync(tree) && !existsSync(join(outer, 'root-link')));
  assert.equal(readFileSync(theirs, 'utf8'), 'words');
});

test('the folder above exchanged for a link between two tries leads nowhere else', { skip: !windows, timeout: 60_000 }, async (t) => {
  const [outer, elsewhere] = [folder(t), folder(t)];
  let exchanged = 0;
  for (let round = 0; round < 6; round++) {
    const above = join(outer, `above${round}`);
    const [tree, aside] = [join(above, 'Documents'), join(outer, `aside${round}`)];
    file(tree, 'busy', 'in.txt');
    const theirs = file(elsewhere, `${round}`, 'Documents', 'work.txt');
    const leave = await inside(t, join(tree, 'busy'));
    const removal = removeFolder(tree, 5_000).catch(() => {});
    await eventually(() => !existsSync(join(tree, 'busy', 'in.txt')), 3_000, 'the first try did not come');
    await leave();
    // Nothing waits here: the next try finds the link in the place of the folder it began in. While a try is at work Windows
    // refuses the rename.
    const moved = (): boolean => {
      try {
        renameSync(above, aside);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EPERM') return false;
        throw e;
      }
    };
    if (!moved()) await eventually(moved, 3_000, 'the folder was never let go');
    symlinkSync(join(elsewhere, `${round}`), above, 'junction');
    exchanged += Number(existsSync(join(aside, 'Documents')));
    await removal;
    assert.equal(readFileSync(theirs, 'utf8'), 'words', `round ${round}`);
    assert.ok(!existsSync(join(aside, 'Documents')), 'the folder it was asked for goes, wherever it is now');
  }
  assert.ok(exchanged >= 3, `${exchanged} rounds were exchanged in time`);
});

/**
 * Works in `sub\\a`, when there is one. Once the first file of `sub\\b` goes it takes all of `sub` away, and makes a junction of
 * the empty folder where it stands, which holding a folder open does not prevent. Says 0 when it did. With two
 * names it only tries to make the junction.
 */
const EXCHANGER = `Add-Type -OutputType ConsoleApplication -OutputAssembly exchanger.exe @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Text; using Microsoft.Win32.SafeHandles;
public static class Exchanger {
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern SafeFileHandle CreateFileW(string n, uint a, uint s, IntPtr p, uint c, uint f, IntPtr t);
  [DllImport("kernel32", SetLastError=true)] static extern bool DeviceIoControl(SafeFileHandle h, uint c, byte[] i, int n, IntPtr o, int m, out int r, IntPtr v);
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool MoveFileExW(string a, string b, uint f);
  public static void Main(string[] a) { Console.WriteLine("said " + (a.Length == 2 ? Set(a[0], a[1]) : Run(a[0], a[1], a[2]))); }
  static int Set(string at, string to) {
    using (var h = CreateFileW(at, 0x100, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
      if (h.IsInvalid) return Marshal.GetLastWin32Error();
      var s = Encoding.Unicode.GetBytes("\\\\??\\\\" + to); var b = new byte[20 + s.Length];
      BitConverter.GetBytes(0xA0000003u).CopyTo(b, 0); BitConverter.GetBytes((ushort)(12 + s.Length)).CopyTo(b, 4);
      BitConverter.GetBytes((ushort)s.Length).CopyTo(b, 10); BitConverter.GetBytes((ushort)(s.Length + 2)).CopyTo(b, 12);
      s.CopyTo(b, 16); int r;
      return DeviceIoControl(h, 0x900A4, b, b.Length, IntPtr.Zero, 0, out r, IntPtr.Zero) ? 0 : Marshal.GetLastWin32Error();
    }
  }
  public static int Run(string sub, string away, string to) {
    var first = Directory.GetFiles(sub + "\\\\b")[0];
    var names = Directory.GetFileSystemEntries(sub);
    if (Directory.Exists(sub + "\\\\a")) Directory.SetCurrentDirectory(sub + "\\\\a");
    Console.Out.WriteLine("here"); Console.Out.Flush();
    var from = Environment.TickCount;
    while (File.Exists(first)) if (Environment.TickCount - from > 20000) return -1;
    Directory.SetCurrentDirectory(away);
    int said;
    do {
      foreach (var name in names) MoveFileExW(name, away + "\\\\" + Path.GetFileName(name), 0);
      said = Set(sub, to);
    } while (said != 0 && Directory.Exists(sub) && Environment.TickCount - from < 25000);
    return said;
  }
}
'@
`;
let made: Promise<string> | undefined;
let madeIn: string | undefined;
/** The program, compiled once for all the tests here: that takes seconds, or a minute when the PC is busy. */
const exchanger = (): Promise<string> =>
  (made ??= (async () => {
    mkdirSync(TEMPORARY, { recursive: true });
    madeIn = mkdtempSync(join(TEMPORARY, 'exchanger-'));
    writeFileSync(join(madeIn, 'make.ps1'), EXCHANGER);
    await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'make.ps1'], { cwd: madeIn, windowsHide: true });
    return join(madeIn, 'exchanger.exe');
  })());
after(() => (madeIn === undefined ? undefined : removeFolder(madeIn)));

for (const how of ['removeFolder', 'removeTree with keepRoot'] as const) {
  test(`a folder made a link where it stands while it is emptied leads nowhere: ${how}`, { skip: !windows, timeout: 90_000 }, async (t) => {
    const outer = folder(t);
    const exe = await exchanger();
    const many = Array.from({ length: 1_500 }, (_, i) => join('b', `${i}`));
    const names = Array.from({ length: 20 }, (_, i) => `c${i}`);
    let exchanged = 0;
    for (let round = 0; round < 2; round++) {
      const [tree, away, theirs] = ['tree', 'away', 'theirs'].map((name) => join(outer, `${name}${round}`)) as [string, string, string];
      const sub = join(tree, 'sub');
      for (const dir of [join(sub, 'b'), away, theirs]) mkdirSync(dir, { recursive: true });
      // What is in use makes a removal go piece by piece. Emptying stops at it, so there the program works elsewhere.
      if (how === 'removeFolder') mkdirSync(join(sub, 'a'));
      for (const name of many) writeFileSync(join(sub, name), '');
      // The same names on both sides: one read in the folder must not be removed through the link.
      for (const name of names) for (const dir of [sub, theirs]) writeFileSync(join(dir, name), '');
      const program = await spawn({ file: exe, args: [sub, away, theirs], cwd: outer });
      atEnd(t, () => { program.close(); });
      const said = until(program.stdout, /said -?\d+/);
      await until(program.stdout, 'here');
      await (how === 'removeFolder' ? removeFolder(tree, 4_000) : removeTree(sub, { keepRoot: true })).catch(() => {});
      exchanged += Number((await said).includes('said 0'));
      await program.exited;
      if (how === 'removeFolder') assert.ok(!existsSync(tree), 'the link itself goes');
      assert.equal(readdirSync(theirs).length, names.length, `round ${round}`);
    }
    assert.ok(exchanged > 0, 'the folder was never made a link in time');
  });
}

test('a folder on the way exchanged for a link without stopping leads nowhere', { skip: !windows, timeout: 60_000 }, async (t) => {
  const outer = folder(t);
  const [project, outside] = [join(outer, 'project'), join(outer, 'outside')];
  const names = Array.from({ length: 80 }, (_, i) => `s${i}`);
  for (const name of names) for (const root of [join(project, '.agents', 'skills'), outside]) file(root, name, 'in.txt');
  const count = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`
    const { parentPort, workerData: [project, outside, count] } = require('node:worker_threads');
    const fs = require('node:fs');
    const [skills, aside] = [project + '/.agents/skills', project + '/aside'];
    const sure = (work) => { for (let i = 0; i < 100000; i++) try { return work(); } catch {} };
    let [done, stop] = [0, false];
    parentPort.on('message', () => { stop = true; });
    const again = () => {
      try { fs.renameSync(skills, aside); } catch { return stop ? parentPort.postMessage(done) : setImmediate(again); }
      // Node makes a folder first and then the link of it: one it could not finish, because a removal held it, is in the way.
      sure(() => {
        try { fs.symlinkSync(outside, skills, 'junction'); } catch (error) { fs.rmdirSync(skills); throw error; }
      });
      sure(() => fs.rmdirSync(skills));
      sure(() => fs.renameSync(aside, skills));
      done++;
      Atomics.add(count, 0, 1);
      stop ? parentPort.postMessage(done) : setImmediate(again);
    };
    parentPort.postMessage('here');
    again();`, { eval: true, workerData: [project, outside, count] });
  atEnd(t, async () => { await worker.terminate(); });
  const next = (): Promise<unknown> => new Promise((resolve, reject) => { worker.once('message', resolve).once('error', reject); });
  await next();
  for (const name of names) {
    // A removal holds the way, so nothing is exchanged while one runs: each begins at any moment of a new exchange.
    const before = Atomics.load(count, 0);
    await eventually(() => Atomics.load(count, 0) > before, 5_000, 'nothing was exchanged');
    for (const until = performance.now() + Math.random() * 10; performance.now() < until; );
    await removeWithin(project, `.agents/skills/${name}`, 200).catch(() => {});
  }
  const last = next();
  worker.postMessage('stop');
  const done = Number(await last);
  assert.ok(done > 20, `${done} exchanges`);
  assert.equal(names.filter((name) => existsSync(join(outside, name, 'in.txt'))).length, names.length);
  const stayed = readdirSync(join(project, '.agents', 'skills')).length;
  assert.ok(stayed < names.length, `${stayed} stayed`);
});

test('while a folder and the way to it are held, none of them can become a link', { skip: !windows }, async (t) => {
  const outer = realpathSync(folder(t));
  const [exe, outside] = [await exchanger(), join(outer, 'outside')];
  mkdirSync(outside);
  const way = ['.agents', '.agents/skills', '.agents/skills/one'].map((name) => join(outer, name));
  mkdirSync(way[2]!, { recursive: true });
  const set = async (at: string): Promise<string> => (await run(exe, [at, outside], { windowsHide: true })).stdout.trim();
  const held = await openMemoryDirectory(outer, { relative: '.agents/skills/one' });
  try {
    for (const at of way) assert.throws(() => { renameSync(at, join(outer, 'aside')); }, at);
    // ERROR_DIR_NOT_EMPTY
    for (const at of way.slice(0, 2)) assert.equal(await set(at), 'said 145', at);
  } finally {
    held.close();
  }
  renameSync(way[2]!, join(outer, 'aside'));
  assert.equal(await set(way[1]!), 'said 0', 'it can once nothing is held');
});

test('long removals keep no other work with files waiting', { skip: !windows, timeout: 60_000 }, async (t) => {
  const outer = folder(t);
  for (const how of ['removeTree', 'attempt'] as const) {
    // More than the four threads all of Node's own work with files shares.
    const trees = Array.from({ length: 6 }, (_, i) => join(outer, `${how}${i}`));
    for (const tree of trees) {
      mkdirSync(tree);
      for (let i = 0; i < 400; i++) writeFileSync(join(tree, `${i}`), 'words');
    }
    const removals = how === 'attempt' ? await Promise.all(trees.map((tree) => openRemoval(tree))) : [];
    let ended = 0;
    const all = Promise.all(trees.map((tree, i) => (removals[i]?.attempt(30_000) ?? removeTree(tree)).then(() => { ended++; })));
    await stat(outer);
    // The seventh call on four threads begins when three have ended.
    assert.ok(ended < 3, `${how}: a look at a folder waited for ${ended} removals`);
    await all;
    for (const removal of removals) removal.close();
    assert.deepEqual(trees.filter((tree) => existsSync(tree)), []);
  }
});

test('names that no path of Windows can say go too while something else is in use', { skip: !windows }, async (t) => {
  const tree = join(folder(t), 'tree');
  const busy = join(tree, 'a');
  mkdirSync(busy, { recursive: true });
  for (const name of ['nul', 'dot.', 'space ']) writeFileSync(`\\\\?\\${join(tree, 'x').slice(0, -1)}${name}`, 'words');
  mkdirSync(`\\\\?\\${join(tree, 'x').slice(0, -1)}folder.`);
  writeFileSync(`\\\\?\\${join(tree, 'x').slice(0, -1)}folder.\\in`, 'words');
  assert.equal(readdirSync(tree).length, 5);
  const leave = await inside(t, busy);
  await assert.rejects(removeFolder(tree, 300));
  assert.deepEqual(readdirSync(tree), ['a']);
  await leave();
  await removeFolder(tree);
  assert.ok(!existsSync(tree));
});

/** A temporary chat of Antigravity whose played process has started, and the two folders it was given. */
const chat = async (t: TestContext, data: string) => {
  const [process, heard] = [new FakeProcess(), new Heard()];
  const launcher = launcherOf(() => process);
  const driver = antigravityDriver({ launcher, server, dataDir: data, bringsOwnConfig: async () => false });
  const session: Session = driver.open({ launch: launchOf({ area: 'chat', helper: 'off', temporary: true }), sink: heard.sink, identity: identityOf() });
  t.after(() => session.close());
  assert.equal((await process.read()).method, 'initialize');
  const [start] = launcher.starts;
  assert.ok(start);
  return { driver, session, profile: start.args.at(-1) ?? '', tmp: String(start.env?.['TEMP']) };
};

test('a chat starts though a folder left behind is in use, and the other ones go', { skip: !windows, timeout: 30_000 }, async (t) => {
  const data = folder(t);
  const root = await agyFolder(data);
  const left = (kind: string, n: number): string => join(root, kind, `7-00000000-0000-4000-8000-00000000000${n}`);
  const busy = join(left('temporary', 1), 'antigravity-cli', 'conversations');
  const words = [file(busy, 'one.db'), file(left('temporary', 2), 'antigravity-cli', 'conversations', 'two.db'), file(left('tmp', 3), 'three.txt')];
  const leave = await inside(t, busy);
  let made: Awaited<ReturnType<typeof chat>> | undefined;
  const spent = await took(chat(t, data).then((one) => (made = one)));
  assert.ok(spent < 2_000, `${spent} ms`);
  await eventually(() => !words.some((one) => existsSync(one)), 8_000, 'the words of the others are still there');
  assert.ok(made && existsSync(made.profile) && existsSync(made.tmp), 'its own folders are not among them');
  await leave();
  made.session.close();
  await made.driver.close();
});

test('the words of a closed temporary chat go though its temp folder is in use', { skip: !windows, timeout: 30_000 }, async (t) => {
  const { driver, session, profile, tmp } = await chat(t, folder(t));
  file(profile, 'antigravity-cli', 'conversations', 'chat.db');
  const leave = await inside(t, tmp);
  session.close();
  await eventually(() => !existsSync(profile), 1_500, 'the chat is still there');
  assert.ok(existsSync(tmp));
  assert.ok((await took(driver.close())) < 4_000);
  await leave();
});
