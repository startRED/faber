// The adapter between a real child and what the drivers see of one.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { driverProcess } from '../../../src/drivers/native_process.ts';
import { type DriverProcess, WriteError } from '../../../src/drivers/process.ts';
import { processes, programsNamed } from '../../../src/native/index.ts';
import { alive, eventually, kidOf, node, parent } from './helpers.ts';

/** The lines heard so far, and the end of the output. */
const heard = (process: DriverProcess): { lines: string[]; over: Promise<void> } => {
  const lines: string[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  process.onLine((line) => void lines.push(line));
  process.onExit(resolve);
  return { lines, over: promise };
};
const started = async (t: TestContext, script: string): Promise<DriverProcess> => driverProcess(await node(t, script), processes, programsNamed);

test('lines cross both ways whole, also one of several megabytes and a last one without an end', async (t) => {
  const process = await started(t, `
    process.stdin.once('data', function more(bytes) {
      process.stdout.write(bytes);
      if (!bytes.includes(10)) return process.stdin.once('data', more);
      process.stdout.write('é'.repeat(2 << 20) + '\\r\\nlast', () => process.exit(3));
    });`);
  const { lines, over } = heard(process);
  await process.stdin.write('{"hello":"olá"}\n');
  await over;
  assert.deepEqual([lines[0], lines[1]?.length, lines[2], lines.length], ['{"hello":"olá"}', 2 << 20, 'last', 3]);
  assert.equal(await process.kill(), true);
  assert.equal((await process.ended()).code, '3');
});

test('the code of a CLI that ended by itself is still known when its tree is ended at once', async (t) => {
  const process = await started(t, `process.stderr.write('x'.repeat(5000) + 'why'); process.exitCode = 7;`);
  await heard(process).over;
  assert.equal(await process.kill(), true);
  const { code, stderr } = await process.ended();
  assert.equal(code, '7');
  assert.ok(stderr.endsWith('why') && stderr.length <= 2_000, 'only the end of what it said is kept');
});

test('ending it ends what it started too, and nothing is left to write to', async (t) => {
  const child = await node(t, parent('setInterval(() => {}, 1000);'));
  const process = driverProcess(child, processes);
  const { lines } = heard(process);
  await eventually(() => lines.some((line) => line.startsWith('kid ')), 'its own child');
  const kid = kidOf(`${lines.find((line) => line.startsWith('kid '))}\n`);
  assert.ok(process.descendants?.().some((member) => member.pid === kid));
  assert.equal(await process.kill(), true);
  assert.deepEqual([alive(child.pid), alive(kid)], [false, false]);
  assert.deepEqual(process.descendants?.(), []);
  assert.equal(await process.kill(), true, 'a second time finds nothing to do');
  await assert.rejects(process.stdin.write('late\n'), (e) => e instanceof WriteError && !e.torn);
});

test('output that is no text ends the reading instead of the program', async (t) => {
  const process = await started(t, `process.stdout.write(Buffer.from([0x6f, 0x6b, 10, 0xff, 0xfe, 10])); setInterval(() => {}, 1000);`);
  const { lines, over } = heard(process);
  await over;
  assert.deepEqual(lines, ['ok']);
  await process.kill();
});

test('the console Windows gives a CLI is no work of its own, and what it starts is', async (t) => {
  // Keep the real tree and process list. The addon's path list otherwise depends on every other Windows session.
  let readable = true;
  const launch = async (script: string) => {
    let consoles = 0;
    return driverProcess(await node(t, script), async () => {
      const listed = await processes();
      consoles = listed.filter((one) => one.name.toLowerCase() === 'conhost.exe').length;
      return listed;
    }, async (name) => Array<string>(consoles).fill(readable ? `${process.env['SystemRoot']}\\System32\\${name}` : ''));
  };
  const quiet = await launch("process.stdout.write('ready\\n'); setInterval(() => {}, 1000);");
  const ready = heard(quiet);
  await eventually(() => ready.lines.includes('ready') && quiet.descendants?.().length === 0, 'a CLI at rest');
  await quiet.kill();
  readable = false;
  const busy = await launch(parent('setInterval(() => {}, 1000);'));
  const { lines } = heard(busy);
  await eventually(() => lines.some((line) => line.startsWith('kid ')), 'its worker');
  await busy.named?.();
  assert.deepEqual(busy.descendants?.(), busy.tree?.descendants(), 'every unverified child counts');
  readable = true;
  await eventually(() => busy.descendants?.().length === 1, 'its worker alone');
  assert.equal(busy.descendants?.()[0]?.pid, kidOf(lines.find((line) => line.startsWith('kid ')) ?? ''));
  await busy.kill();
});
