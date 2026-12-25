import assert from 'node:assert/strict';
import { delimiter, dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { AGENT_MARK, cliBinary, commandResult, markedEnv, OutputTail, setCli, StderrTail } from '../../../src/core/proc.ts';
import { CLAUDE_SESSION_VARS } from '../../../src/core/signals.ts';

test('every CLI is marked as an AI and loses the marks of the session that opened Faber', () => {
  const env = markedEnv();
  assert.equal(env[AGENT_MARK], '1');
  for (const name of CLAUDE_SESSION_VARS) assert.equal(env[name], null, name);
  assert.equal(env['FABER_AGENT_TOKEN'], null);
  assert.equal(env['FABER_CONVERSATION'], null);
  assert.ok(!('PATH' in env) && !('FABER_CLI' in env));
});

test('a conversation gets its identity only with a token', () => {
  const env = markedEnv({ identity: { id: 'one', token: 'test-key' } });
  assert.deepEqual(
    [env['FABER_AGENT_TOKEN'], env['FABER_AGENT_AUTH'], env['FABER_CONVERSATION']],
    ['test-key', 'test-key', 'one'],
  );
  assert.equal(markedEnv({ identity: { id: 'one' } })['FABER_CONVERSATION'], null);
});

test('every child finds the shipped command line, first in PATH, only after it is named', () => {
  const before = markedEnv();
  assert.ok(!('PATH' in before) && !('FABER_CLI' in before) && cliBinary() === undefined);
  const [cli, other] = ['bin', 'other'].map((folder) => resolve(folder, 'faber.exe')) as [string, string];
  setCli(cli);
  setCli(other);
  const env = markedEnv({ budget: { CARGO_MAKEFLAGS: '-j' } });
  assert.deepEqual([env['FABER_CLI'], env['CARGO_MAKEFLAGS'], cliBinary()], [cli, '-j', cli]);
  assert.deepEqual(env['PATH']?.split(delimiter), [dirname(cli), ...(process.env['PATH'] ?? '').split(delimiter)]);
});

test('one start can change anything', () => {
  const env = markedEnv({ budget: { CARGO_MAKEFLAGS: '-j' }, changes: { GONE: null, TEMP: 't', [AGENT_MARK]: null } });
  assert.deepEqual([env['CARGO_MAKEFLAGS'], env['GONE'], env['TEMP'], env[AGENT_MARK]], ['-j', null, 't', null]);
});

test('the tail of stderr is at most 2000 bytes and never starts inside a character', () => {
  const tail = new StderrTail();
  tail.push(Buffer.from('é'.repeat(1500)));
  tail.push(Buffer.from('!'));
  assert.equal(tail.text, `${'é'.repeat(999)}!`);
});

test('a command keeps the last 4096 bytes of a pipe, a character split across chunks included', () => {
  const tail = new OutputTail();
  tail.push(Buffer.alloc(100_000, 'x'));
  const word = Buffer.from('é TAIL_OK');
  tail.push(word.subarray(0, 1));
  tail.push(word.subarray(1));
  assert.ok(tail.text.endsWith('é TAIL_OK'));
  assert.equal(Buffer.byteLength(tail.text), 4096);
});

test('a command succeeds only when it ended well and nothing is left running', () => {
  const good = { code: 0, pipesRead: true, interrupted: false, treeGone: true };
  assert.deepEqual(commandResult(good), { success: true, exitCode: 0, confirmed: true });
  assert.equal(commandResult({ ...good, code: 1 }).success, false);
  assert.equal(commandResult({ ...good, pipesRead: false }).success, false);
  assert.deepEqual(commandResult({ ...good, interrupted: true }), { success: false, exitCode: undefined, confirmed: true });
  assert.deepEqual(commandResult({ ...good, treeGone: false }), { success: false, exitCode: undefined, confirmed: false });
  assert.equal(commandResult({ noChild: true, pipesRead: true, interrupted: false, treeGone: true }).success, true);
});
