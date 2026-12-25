// Removing a folder an AI worked in, against what only a real Windows does: a program that is still inside it, and a link it
// refuses to delete.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { antigravityDriver } from '../../../src/drivers/agy/open.ts';
import { agyFolder } from '../../../src/drivers/agy/folders.ts';
import type { Session } from '../../../src/drivers/contract.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { removeTree, spawn } from '../../../src/native/index.ts';
import { removeFolder } from '../../../src/store/removal.ts';
import { folder, server } from '../drivers/agy_support.ts';
import { identityOf, launcherOf, launchOf } from '../drivers/open_support.ts';
import { FakeProcess, Heard } from '../drivers/replay.ts';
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
    // Nothing waits here: the next try finds the link in the place of the folder it began in.
    renameSync(above, aside);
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
 * the empty folder where it stands, which holding a folder open does not prevent. Says 0 when it did.
 */
const EXCHANGER = `param([string]$Sub, [string]$Away, [string]$To)
Add-Type @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Text; using Microsoft.Win32.SafeHandles;
public static class Exchanger {
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern SafeFileHandle CreateFileW(string n, uint a, uint s, IntPtr p, uint c, uint f, IntPtr t);
  [DllImport("kernel32", SetLastError=true)] static extern bool DeviceIoControl(SafeFileHandle h, uint c, byte[] i, int n, IntPtr o, int m, out int r, IntPtr v);
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool MoveFileExW(string a, string b, uint f);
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
"said " + [Exchanger]::Run($Sub, $Away, $To)
`;

for (const how of ['removeFolder', 'removeTree with keepRoot'] as const) {
  test(`a folder made a link where it stands while it is emptied leads nowhere: ${how}`, { skip: !windows, timeout: 90_000 }, async (t) => {
    const outer = folder(t);
    const script = join(outer, 'exchanger.ps1');
    writeFileSync(script, EXCHANGER);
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
      const program = await spawn({ file: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, sub, away, theirs], cwd: outer });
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
