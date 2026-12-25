// What testkit/src/screen/project_drivers.rs proved through Rust test hosts, against the new engine's spawner. There is no
// guard process any more (a CLI is created inside its job), so what is kept is what a person relies on: starting a CLI does
// not wait for it, its input reaches it untouched, and a whole tree ends however its owner lets go of it.
// The screen scenario "a warm CLI runs straight under the app" is tests/screen/scenarios/drivers.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { driverProcess } from '../../../src/drivers/native_process.ts';
import { processProgram, spawn } from '../../../src/native/index.ts';
import type { NativeChild } from '../../../src/native/types.ts';
import { alive, all, atEnd, eventually, folder, node, pause, until, windows } from './helpers.ts';

const root = path.resolve(import.meta.dirname, '..', '..', '..');
const STAND_IN = path.join(root, 'tests', 'screen', 'driver', 'fake-cli.ts');
const ASKED = { type: 'user', message: { role: 'user', content: 'echo' } };
const ANSWERED = { type: 'result', subtype: 'success', is_error: false };

/** A recording that takes one line and answers it only once the test has written `release` in the state folder. */
function held(t: TestContext): { state: string; args: string[] } {
  const state = folder(t);
  const recording = path.join(state, 'held.jsonl');
  writeFileSync(recording, [{ dir: 'in', msg: ASKED }, { dir: 'out', msg: { faber_hold: true } }, { dir: 'out', msg: ANSWERED }].map((line) => JSON.stringify(line)).join('\n'));
  return { state, args: [STAND_IN, '--faber-recording', recording] };
}

// Replaces the Rust test "projects: guard acknowledgement never blocks spawn".
test('starting a CLI does not wait for it, its input arrives untouched and closing its input ends it', async (t) => {
  const { state, args } = held(t);
  // `spawn` answers while the CLI has nothing to say yet: it cannot have spoken before it is asked and released.
  const child = await spawn({ file: process.execPath, args, env: { FABER_FAKE_STATE_DIR: state } });
  atEnd(t, () => { child.close(); });
  let said = '';
  child.stdout.on('data', (part: Buffer) => { said += part.toString(); });
  child.stdin.write(`${JSON.stringify(ASKED)}\n`);
  const trace = path.join(state, 'cli.log');
  await eventually(() => existsSync(trace) && readFileSync(trace, 'utf8').includes(' in {'), 'the line reaches the CLI');
  assert.equal(said, '');
  writeFileSync(path.join(state, 'release'), '');
  await eventually(() => said.includes('\n'), 'the answer');
  assert.deepEqual(JSON.parse(said.split('\n')[0] as string), ANSWERED);
  assert.ok(!readFileSync(trace, 'utf8').includes('MISMATCH'), 'the CLI got other bytes than were written');
  child.stdin.end();
  const ended = await Promise.race([child.exited, pause(2000).then(() => 'still running' as const)]);
  assert.equal(ended, 0);
});

// Replaces the Rust test "projects: cache example dispatches guard mode without a model". That example had to opt into the
// guard; here a program that is not the app needs no mode of its own to start a CLI.
test('a program that is not the app starts a CLI and talks to it with no mode of its own', async (t) => {
  const { state, args } = held(t);
  writeFileSync(path.join(state, 'release'), '');
  const native = pathToFileURL(path.join(root, 'src', 'native', 'index.ts')).href;
  const program = await node(t, `
    import(${JSON.stringify(native)}).then(async ({ spawn }) => {
      const child = await spawn({ file: process.execPath, args: ${JSON.stringify(args)}, env: { FABER_FAKE_STATE_DIR: ${JSON.stringify(state)} } });
      child.stdin.end(${JSON.stringify(`${JSON.stringify(ASKED)}\n`)});
      child.stdout.pipe(process.stdout);
      process.exitCode = await child.exited;
    });`);
  const [out, code] = await Promise.all([all(program.stdout), program.exited]);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out.toString().split('\n')[0] as string), ANSWERED);
});

/** A CLI with a child and a grandchild, each detached so that Node's own job ends none of them: only ours can. */
const FAMILY = `
  const { spawn } = require('node:child_process');
  const idle = 'setInterval(() => {}, 1000)';
  const middle = "const k = require('node:child_process').spawn(process.execPath, ['-e', " + JSON.stringify(idle) + "], { stdio: 'ignore', detached: true }); k.on('spawn', () => process.stdout.write('grandchild ' + k.pid + '\\\\n')); " + idle;
  const child = spawn(process.execPath, ['-e', middle], { stdio: ['ignore', 'inherit', 'ignore'], detached: true });
  child.on('spawn', () => process.stdout.write('child ' + child.pid + '\\n'));
  setInterval(() => {}, 1000);`;

async function family(t: TestContext): Promise<{ cli: NativeChild; pids: number[] }> {
  const cli = await node(t, FAMILY);
  const text = await until(cli.stdout, /(?=[\s\S]*^child \d+$)(?=[\s\S]*^grandchild \d+$)/m);
  const pids = [cli.pid, Number(/^child (\d+)/m.exec(text)?.[1]), Number(/^grandchild (\d+)/m.exec(text)?.[1])];
  assert.equal(new Set(pids).size, 3);
  assert.ok(pids.every(alive));
  return { cli, pids };
}

const gone = (pids: number[], what: string): Promise<void> => eventually(() => !pids.some(alive), what, 3000);

// Replaces the Rust test "projects: engine jobs end grandchildren on stop, drop, owner crash and tree retirement; stale PID
// records cannot kill a peer".
test('a tree ends whole on stop, drop, retirement and its owner dying, and an old tree cannot end a peer', { skip: !windows }, async (t) => {
  // Stop, as the drivers stop a CLI.
  const stopped = await family(t);
  const driver = driverProcess(stopped.cli, processProgram);
  assert.equal(await driver.kill(), true);
  await gone(stopped.pids, 'stop ends the tree');

  // A peer started after it is another tree, and ending the old one again leaves it alone.
  const peer = await node(t, 'setInterval(() => {}, 1000);');
  assert.notDeepEqual(peer.tree.root, stopped.cli.tree.root);
  assert.equal(await driver.kill(), true);
  stopped.cli.kill();
  stopped.cli.tree.terminate();
  assert.equal(await stopped.cli.tree.finish(), true);
  assert.ok(alive(peer.pid), 'a retired tree ended a process of another');

  // Drop: the owner closes its handle and nothing else.
  const dropped = await family(t);
  dropped.cli.close();
  await gone(dropped.pids, 'drop ends the tree');

  // Retirement: the tree is ended without touching the child's own handle.
  const retired = await family(t);
  const identity = retired.cli.tree.root;
  assert.equal(await retired.cli.tree.finish(), true);
  assert.equal(retired.cli.tree.retired, true);
  assert.deepEqual(retired.cli.tree.root, identity);
  await gone(retired.pids, 'retirement ends the tree');

  // The owner dies. The host's own tree is told to leave its members alone, so only the job the host held can end them.
  const native = pathToFileURL(path.join(root, 'src', 'native', 'index.ts')).href;
  const host = await node(t, `
    import(${JSON.stringify(native)}).then(async ({ spawn }) => {
      const cli = await spawn({ file: process.execPath, args: ['-e', ${JSON.stringify(FAMILY)}] });
      process.stdout.write('cli ' + cli.pid + '\\n');
      cli.stdout.pipe(process.stdout);
      setInterval(() => {}, 1000);
    });`, { endTreeWithRoot: false });
  const text = await until(host.stdout, /(?=[\s\S]*^cli \d+$)(?=[\s\S]*^child \d+$)(?=[\s\S]*^grandchild \d+$)/m);
  const owned = ['cli', 'child', 'grandchild'].map((name) => Number(new RegExp(`^${name} (\\d+)`, 'm').exec(text)?.[1]));
  assert.ok(owned.every(alive));
  process.kill(host.pid);
  await gone(owned, "the owner's death ends the tree");
  assert.ok(alive(peer.pid));
});
