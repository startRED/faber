// The commands of an isolated conversation: what the rules decided is what runs, in the folder and with the conversation's own
// identity, and nothing is called over while something of it may still run.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { commandRunner, type CommandParts } from '../../../src/drivers/codex/command.ts';
import type { NativeChild, SpawnOptions } from '../../../src/native/types.ts';
import { FakeTree, flush } from './codex-wire.ts';
import { identityOf, TOKEN } from './open_support.ts';

class Tree extends FakeTree {
  gone = true;
  finishes = 0;
  override async finish(): Promise<boolean> {
    this.finishes += 1;
    return this.gone;
  }
}
const SANDBOX = { command: 'C:/codex.exe', prefix: [] };
const play = (more: Partial<CommandParts> = {}) => {
  const [tree, stdout, stderr, stdin] = [new Tree(), new PassThrough(), new PassThrough(), new PassThrough()];
  const spawned: SpawnOptions[] = [];
  const made: string[] = [];
  let end = (_code: number): void => {};
  let closed = 0;
  const exited = new Promise<number>((resolve) => (end = resolve));
  const child = { pid: 1, tree, stdin, stdout, stderr, exited, kill: () => {}, close: () => void (closed += 1) } as unknown as NativeChild;
  const runner = commandRunner({
    spawn: async (options) => {
      spawned.push(options);
      return child;
    },
    sandbox: () => SANDBOX,
    windows: true,
    rules: {
      faberCommand: (input, executable) => ((input as { command: string }).command.startsWith('faber ') ? [executable, 'list'] : null),
      commandArgv: async ({ input, sandbox }) => ((input as { command: string }).command === 'ls' && sandbox ? [sandbox.command, 'sandbox', 'ls'] : null),
      prepareTmp: async (root) => made.push(root) > 0,
    },
    ...more,
  });
  const exit = (code: number): void => {
    stdout.end();
    stderr.end();
    end(code);
  };
  return { runner, tree, stdout, stderr, stdin, spawned, made, exit, closed: () => closed };
};
const LS = { argv: ['C:/codex.exe', 'sandbox', 'ls'], prepareTmp: true } as const;

test('only what the rules allow is planned, the sandbox around it; Faber runs its own command line without one', async () => {
  const { runner } = play({ faber: () => 'C:/faber.exe' });
  assert.deepEqual(await runner.plan('root', { command: 'ls' }), LS);
  assert.equal(await runner.plan('root', { command: 'curl x' }), undefined);
  assert.deepEqual(await runner.plan('root', { command: 'faber list' }), { argv: ['C:/faber.exe', 'list'], prepareTmp: false });
  assert.equal(await play().runner.plan('root', { command: 'faber list' }), undefined, 'there is no command line to run');
  assert.equal(await play({ sandbox: () => undefined }).runner.plan('root', { command: 'ls' }), undefined, 'no sandbox, no command');
});

test('a rule that fails declines the command', async () => {
  const broken = async (): Promise<never> => {
    throw new Error('the Stores are unknown');
  };
  const { runner } = play({ rules: { faberCommand: () => null, commandArgv: broken, prepareTmp: broken } });
  assert.equal(await runner.plan('root', { command: 'ls' }), undefined);
});

test('a command runs in its folder as its conversation, and answers with the end of both pipes', async () => {
  const { runner, spawned, made, stdout, stderr, stdin, exit, closed } = play();
  const { done } = runner.start(LS, 'root', identityOf());
  await flush();
  const [{ file, args, cwd, env } = { file: '' }] = spawned;
  assert.deepEqual([made, file, args, cwd], [['root'], 'C:/codex.exe', ['sandbox', 'ls'], 'root']);
  assert.deepEqual([env?.['FABER_AGENT_TOKEN'], env?.['FABER_CONVERSATION'], env?.['CLAUDECODE']], [TOKEN, 'conversation', null]);
  assert.ok(stdin.writableEnded, 'it never waits for input');
  stdout.write('x'.repeat(100_000));
  stdout.write('TAIL_OK');
  stderr.write('STDERR_OK');
  exit(0);
  const output = await done;
  assert.deepEqual([output.success, output.exitCode, output.confirmed, output.unresolved], [true, 0, true, undefined]);
  assert.ok(output.text.endsWith('TAIL_OKSTDERR_OK') && output.text.length <= 8192);
  assert.equal(closed(), 1);
});

test('a failed command keeps its code, and one without its temporary folder never starts', async () => {
  const failing = play();
  const { done } = failing.runner.start(LS, 'root', undefined);
  await flush();
  failing.exit(3);
  const output = await done;
  assert.deepEqual([output.success, output.exitCode, output.confirmed], [false, 3, true]);
  assert.equal(failing.spawned[0]?.env?.['FABER_AGENT_TOKEN'], null, 'no conversation, no token, not even an inherited one');
  const rules = { faberCommand: () => null, commandArgv: async () => null, prepareTmp: async () => false };
  const refused = play({ rules });
  await assert.rejects(refused.runner.start(LS, 'root', undefined).done);
  assert.equal(refused.spawned.length, 0);
});

test('a stop ends the whole tree without waiting for a pipe somebody holds', async () => {
  const { runner, tree, stdout, closed } = play();
  const running = runner.start(LS, 'root', undefined);
  await flush();
  stdout.write('so far');
  await flush();
  running.cancel();
  const output = await running.done;
  assert.deepEqual([output.success, output.exitCode, output.confirmed, output.text], [false, undefined, true, 'so far']);
  assert.deepEqual([tree.finishes, closed()], [1, 1]);
});

test('what could not be confirmed gone stays owned until a later stop confirms it', async () => {
  const { runner, tree, exit, closed } = play();
  tree.gone = false;
  const { done } = runner.start(LS, 'root', undefined);
  await flush();
  exit(0);
  const output = await done;
  assert.deepEqual([output.success, output.exitCode, output.confirmed, closed()], [false, undefined, false, 0]);
  assert.equal(await output.unresolved?.retire(), false);
  tree.gone = true;
  assert.equal(await output.unresolved?.retire(), true);
  assert.equal(closed(), 1);
});

test('a stop that comes before the process never starts it', async () => {
  const { runner, spawned } = play();
  const running = runner.start(LS, 'root', undefined);
  running.cancel();
  assert.equal((await running.done).confirmed, true);
  assert.equal(spawned.length, 0);
});
