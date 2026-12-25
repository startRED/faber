// Faber's own program as Antigravity's tool server, in a real process: it ends with whoever owns it, also when nobody reads
// what it writes. The pipe of its output is left full, which no played stream shows.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';
import { bindBridge } from '../../../src/drivers/agy/bridge.ts';
import { FLAG, SECRET_VARIABLE } from '../../../src/drivers/agy/stdio.ts';

const MAIN = fileURLToPath(new URL('../../../src/cli/main.ts', import.meta.url));

const started = async (t: TestContext) => {
  const bridge = await bindBridge();
  const { SystemRoot = '' } = process.env;
  const child = spawn(process.execPath, [MAIN, FLAG, String(bridge.port)], { env: { SystemRoot, ...(process.versions.electron !== undefined && { ELECTRON_RUN_AS_NODE: '1' }), [SECRET_VARIABLE]: bridge.secret }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const ended = new Promise<string>((resolve) => child.once('exit', () => resolve('ended')));
  t.after(async () => {
    bridge.close();
    child.kill();
    await ended;
  });
  child.stdin.write('{"id":1}\n');
  assert.equal((await bridge.next()).kind, 'request');
  // More than the pipe and the connection hold, and nobody reads it.
  const words = 'x'.repeat(256 * 1024);
  for (let id = 0; id < 16; id++) while (!bridge.reply({ value: { id, words } })) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const within = (ms: number): Promise<string> => Promise.race([ended, new Promise<string>((resolve) => setTimeout(resolve, ms, 'still runs').unref())]);
  assert.equal(await within(0), 'still runs');
  return { bridge, child, within };
};

test('the tool server ends when its Faber is gone, though nobody reads it', async (t) => {
  const { bridge, within } = await started(t);
  bridge.close();
  assert.equal(await within(5_000), 'ended');
});

test('the tool server ends when its input ends, though nobody reads it', async (t) => {
  const { child, within } = await started(t);
  child.stdin.end();
  assert.equal(await within(5_000), 'ended');
});
