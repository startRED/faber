import assert from 'node:assert/strict';
import { test } from 'node:test';
import { takeCompiled, threadOptions } from '../../../src/lib/compiled.ts';

test('the folder of the compiled scripts reaches the threads and no other program', () => {
  // The test runner may have one of its own.
  delete process.env.NODE_COMPILE_CACHE;
  assert.deepEqual(threadOptions(), {}, 'a process without one starts its threads as always');
  const env: NodeJS.ProcessEnv = { NODE_COMPILE_CACHE: 'C:\\kept', PATH: 'x' };
  takeCompiled(env);
  assert.deepEqual(env, { PATH: 'x' });
  assert.equal((threadOptions().env as NodeJS.ProcessEnv).NODE_COMPILE_CACHE, 'C:\\kept');
  assert.equal(process.env.NODE_COMPILE_CACHE, undefined);
  takeCompiled({});
  assert.deepEqual(threadOptions(), {});
});
