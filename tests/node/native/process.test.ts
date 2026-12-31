import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, fstatSync, readFileSync } from 'node:fs';
import { constants, getPriority } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createDesktop, heldBytes, processes, residentBytes, spawn, spawnDetached } from '../../../src/native/index.ts';
import {
  alive, all, atEnd, batchFolder, cmd, eventually, folder, garbageCollector, kidOf, node, noneLeft, ownChildren, parent, pause, until, windows, withBrokenSocket,
} from './helpers.ts';

const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

test('several megabytes cross input, output and error without losing a byte', async (t) => {
  const child = await node(t, `
    process.stdin.pipe(process.stdout);
    process.stderr.write(Buffer.alloc(3 << 20, 'error stream '));`);
  const sent = randomBytes(8 << 20);
  child.stdin.end(sent);
  const [out, err, code] = await Promise.all([all(child.stdout), all(child.stderr), child.exited]);
  assert.equal(code, 0);
  assert.equal(out.length, sent.length);
  assert.equal(hash(out), hash(sent));
  assert.equal(hash(err), hash(Buffer.alloc(3 << 20, 'error stream ')));
});

test('a child nobody reads stops writing instead of filling memory', async (t) => {
  const child = await node(t, `
    const { writeSync } = require('node:fs');
    const block = Buffer.alloc(65536, 'x');
    for (;;) writeSync(1, block);`);
  await eventually(() => child.stdout.readableLength > 0, 'the first output');
  await pause(200);
  const waiting = child.stdout.readableLength;
  assert.ok(waiting <= 1 << 20, `${waiting} bytes are held for a reader that never came`);
  await pause(100);
  assert.equal(child.stdout.readableLength, waiting);
});

test('closing the tree ends the child and its grandchild, and both are counted before', async (t) => {
  const child = await node(t, parent('setInterval(() => {}, 1000);'));
  const kid = kidOf(await until(child.stdout, /kid \d+\n/));
  assert.ok(child.tree.activeCount() >= 2);
  const members = child.tree.members();
  assert.ok(members.some((member) => member.pid === child.pid && member.created === child.tree.root.created));
  const descendants = child.tree.descendants().map((member) => member.pid);
  assert.ok(descendants.includes(kid) && !descendants.includes(child.pid));
  assert.ok(alive(child.pid) && alive(kid));
  child.tree.close();
  await eventually(() => !alive(child.pid) && !alive(kid), 'the whole tree ends');
  assert.throws(() => child.tree.members(), { code: 'Closed' });
});

test('killing a child in the middle of its output ends every stream', async (t) => {
  const child = await node(t, `
    const block = Buffer.alloc(65536, 'x');
    const more = () => { while (process.stdout.write(block)); process.stdout.once('drain', more); };
    more();`);
  await until(child.stdout, 'xxxx');
  const rest = Promise.all([all(child.stdout), all(child.stderr)]);
  child.kill();
  assert.equal(await child.exited, 1);
  await rest;
  assert.equal(await child.tree.finish(), true);
  assert.equal(child.tree.retired, true);
  assert.deepEqual(child.tree.members(), []);
});

test('a grandchild holding the output open is ended with the root, unless asked otherwise', async (t) => {
  const [ended, kept] = await Promise.all([
    node(t, parent('process.exit(3);')),
    node(t, parent('process.exit(4);'), { endTreeWithRoot: false }),
  ]);
  const text = (await all(ended.stdout)).toString();
  assert.equal(await ended.exited, 3);
  await eventually(() => !alive(kidOf(text)), 'the grandchild ends with its root');

  const kid = kidOf(await until(kept.stdout, /kid \d+\n/));
  assert.equal(await kept.exited, 4);
  await pause(100);
  assert.ok(alive(kid));
  assert.equal(kept.stdout.readableEnded, false);
  assert.equal(await kept.tree.finish(), true);
  await eventually(() => !alive(kid), 'the grandchild ends when the tree is finished');
});

test('arguments, folder and environment arrive as given', async (t) => {
  const cwd = folder(t);
  const args = ['', 'a b', 'quo"te', 'back\\', 'both\\" x', '%PATH%', '^&|<>', 'é 日本 🙂'];
  process.env.FABER_NATIVE_REMOVED = 'inherited';
  atEnd(t, () => { delete process.env.FABER_NATIVE_REMOVED; });
  const child = await spawn({
    file: process.execPath,
    args: ['-e', 'console.log(JSON.stringify([process.argv.slice(1), process.cwd(), process.env.FABER_NATIVE_ADDED, process.env.FABER_NATIVE_REMOVED ?? null, !!process.env.PATH]))', '--', ...args],
    cwd,
    env: { FABER_NATIVE_ADDED: 'é=1', FABER_NATIVE_REMOVED: null },
  });
  atEnd(t, () => { child.close(); });
  assert.deepEqual(JSON.parse((await all(child.stdout)).toString()), [args, cwd, 'é=1', null, true]);
});

test('only an executable at an absolute path starts, and a failure keeps its codes', async (t) => {
  await assert.rejects(spawn({ file: 'node' }), { name: 'NativeError', code: 'InvalidInput' });
  await assert.rejects(spawn({ file: path.join(folder(t), 'nothing.exe') }), { code: 'NotFound', osCode: 2 });
  for (const file of ['run.cmd', 'run.BAT', 'run.cmd. .']) {
    await assert.rejects(spawn({ file: path.join(folder(t), file) }), { code: 'InvalidInput' }, file);
  }
});

test('priority, memory cap, accounting and memory of a tree', { skip: !windows }, async (t) => {
  const [low, capped] = await Promise.all([
    node(t, 'console.log("up"); setInterval(() => {}, 1000)', { belowNormal: true }),
    node(t, 'const all = []; for (;;) all.push(Buffer.alloc(16 << 20, 1));', { memoryCap: 300 << 20 }),
  ]);
  await until(low.stdout, 'up');
  assert.equal(getPriority(low.pid), constants.priority.PRIORITY_BELOW_NORMAL);
  low.tree.setCpuCap(50);
  low.tree.setCpuCap(null);
  const [bytes] = await residentBytes([low.tree.root]);
  assert.ok(bytes !== undefined && bytes > 1 << 20);
  const [held] = await heldBytes([low.tree.root]);
  assert.ok(held !== undefined && held > bytes + (1 << 20), 'the program itself is mapped, so it is shared memory');
  await assert.rejects(residentBytes([{ pid: low.pid, created: low.tree.root.created + 1n }]), { code: 'Other' });
  const listed = (await processes()).find((process) => process.pid === low.pid);
  assert.equal(listed?.created, low.tree.root.created);
  assert.equal(listed.parent, process.pid);

  assert.notEqual(await capped.exited, 0);
  // Windows counts the allocation it refused in the peak.
  const peak = capped.tree.peakMemory() / (1 << 20);
  assert.ok(peak > 100 && peak < 340, `${peak} MB`);
  const used = capped.tree.accounting();
  assert.ok(used.processes >= 1 && used.cpuSeconds > 0);
});

test('many children at once each keep their own streams', async (t) => {
  await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const child = await node(t, 'process.stdin.pipe(process.stdout)');
    const sent = Buffer.alloc(300_000, String(i));
    child.stdin.end(sent);
    assert.ok((await all(child.stdout)).equals(sent));
    assert.equal(await child.exited, 0);
  }));
});

test('closing a child early rejects its exit, and writing to an ended one harms nothing', async (t) => {
  const child = await node(t, 'setInterval(() => {}, 1000)');
  child.close();
  await assert.rejects(child.exited, { code: 'Closed' });
  await eventually(() => !alive(child.pid), 'a closed child ends');
  const gone = await node(t, 'process.exit(0)');
  await gone.exited;
  gone.stdin.write('nobody reads this');
  await pause(50);
});

test('a program on a desktop of its own runs', { skip: !windows }, async (t) => {
  const name = `faber-native-${process.pid}`;
  using desktop = createDesktop(name);
  assert.ok(desktop);
  const child = await node(t, 'console.log("hidden")', { desktop: name });
  assert.equal((await all(child.stdout)).toString(), 'hidden\n');
  assert.equal(await child.exited, 0);
});

test('a detached program runs outside every tree', async (t) => {
  const file = path.join(folder(t), 'detached');
  await spawnDetached({ file: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(file)}, process.env.FABER_MARK)`], env: { FABER_MARK: 'ran' } });
  await eventually(() => existsSync(file) && readFileSync(file, 'utf8') === 'ran', 'the detached program writes its file');
});

const NATIVE = JSON.stringify(new URL('../../../src/native/index.ts', import.meta.url).href);
const module = (script: string): string[] => ['--input-type=module', '-e', script];

test('a process ended while it starts programs leaves none, however it ends', async (t) => {
  // FABER_ENDINGS=200 is the long proof.
  const endings = Number(process.env.FABER_ENDINGS ?? 16);
  const cwd = folder(t);
  let next = 0;
  const one = async (i: number): Promise<void> => {
    const end = i % 2 ? 'process.exit(0)' : "process.kill(process.pid, 'SIGKILL')";
    using child = await spawn({ file: process.execPath, endTreeWithRoot: false, args: module(`
      import { openPty, spawn } from ${NATIVE};
      const file = process.execPath, args = ['-e', 'setInterval(() => {}, 1000)'], cwd = ${JSON.stringify(cwd)};
      (await spawn({ file, args, cwd })).stdout.resume();
      process.stdout.write('ready');
      for (let n = 0; n < 3; n++) void spawn({ file, args, cwd, memoryCap: 256 << 20 });
      void openPty({ file, args, cwd, cols: 80, rows: 24 });
      const from = performance.now();
      while (performance.now() - from < ${((i * 7) % 30).toString()});
      ${end};`) });
    child.stderr.resume();
    await until(child.stdout, 'ready');
    await child.exited;
    await eventually(() => child.tree.activeCount() === 0, `ending ${i} leaves no program`);
  };
  await Promise.all(Array.from({ length: 3 }, async () => { while (next < endings) await one(next++); }));
});

test('of two spellings of one variable the last one counts, every time', { skip: !windows }, async (t) => {
  const read = async (env: Record<string, string | null>): Promise<string> => {
    const child = await spawn({ file: process.execPath, args: ['-p', 'process.env.FABER_CASE'], env });
    atEnd(t, () => { child.close(); });
    return (await all(child.stdout)).toString().trim();
  };
  for (let i = 0; i < 10; i++) {
    const [set, removed] = await Promise.all([read({ Faber_Case: 'first', FABER_CASE: 'last' }), read({ Faber_Case: 'first', FABER_CASE: null })]);
    assert.deepEqual([set, removed], ['last', 'undefined']);
  }
});

test('a child whose streams cannot be made is ended, not left running', { skip: !windows }, async () => {
  const before = await ownChildren();
  const given = await withBrokenSocket(3, async () => {
    await assert.rejects(spawn({ file: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] }), /no socket/);
  });
  await noneLeft(before);
  assert.throws(() => fstatSync(given[2] ?? -1), { code: 'EBADF' });
});

test('a forgotten child runs on until it ends, and `using` ends it when its block fails', async () => {
  const gc = garbageCollector();
  const { exited } = await spawn({ file: process.execPath, args: ['-e', 'setTimeout(() => process.exit(5), 300)'] });
  for (let i = 0; i < 5; i++) { gc(); await pause(10); }
  assert.equal(await exited, 5);

  let pid = 0;
  await assert.rejects(async () => {
    using child = await spawn({ file: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] });
    pid = child.pid;
    throw new Error('between start and use');
  }, /between start and use/);
  await eventually(() => !alive(pid), 'the child ends with the block');
});

test('no way of naming a batch file runs one', { skip: !windows }, async (t) => {
  const { dir, refused } = batchFolder(t);
  for (const [file, code] of Object.entries(refused)) {
    await assert.rejects(spawn({ file }), { code }, JSON.stringify(file));
    await assert.rejects(spawnDetached({ file }), { code }, JSON.stringify(file));
  }
  await pause(100);
  assert.equal(existsSync(path.join(dir, 'ran')), false);
});

test('a detached program gets a command line exactly as written, on one line', { skip: !windows }, async (t) => {
  const dir = folder(t);
  const out = path.join(dir, 'out');
  const line = `/d /s /c "echo a "b  c" ^& d,e;f=g> "${out}""`;
  await spawnDetached({ file: cmd, verbatim: line, cwd: dir });
  await eventually(() => existsSync(out) && readFileSync(out, 'utf8').endsWith('\n'), 'the line runs');
  assert.equal(readFileSync(out, 'utf8'), 'a "b  c" & d,e;f=g\r\n');
  for (const bad of ['/c echo\0x', '/c echo a\r', '/c echo a\nb']) {
    await assert.rejects(spawnDetached({ file: cmd, verbatim: bad }), { code: 'InvalidInput' }, JSON.stringify(bad));
  }
  await assert.rejects(spawnDetached({ file: cmd, args: ['/c'], verbatim: 'echo' }), { code: 'InvalidInput' });
});
