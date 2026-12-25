import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { gitService } from '../../../src/host/git.ts';
import type { NativeChild } from '../../../src/native/index.ts';
import { GitError, invocation } from '../../../src/projects/project/git.ts';

test('a git that closed its output and never exits is still ended at the deadline', async () => {
  let ended = 0;
  const git = gitService({
    find: () => (process.platform === 'win32' ? 'C:\\Git\\git.exe' : '/usr/bin/git'),
    env: {},
    spawn: async ({ args }) => {
      const { promise: exited, resolve } = Promise.withResolvers<number>();
      const [stdout, stderr] = [new PassThrough(), new PassThrough()];
      const terminate = (): void => {
        ended++;
        resolve(1);
      };
      // The question about the repository's settings is answered; the command itself only closes its pipes.
      setImmediate(() => {
        stdout.end();
        stderr.end();
        if (args?.includes('--get-regexp')) resolve(1);
      });
      return { stdin: new PassThrough(), stdout, stderr, exited, close: () => {}, tree: { terminate, finish: async () => true } } as unknown as NativeChild;
    },
  });
  await assert.rejects(git.execute(invocation('w', ['status'], performance.now() + 60)), (e: unknown) => e instanceof GitError && e.why === 'command');
  assert.equal(ended, 1);
});
