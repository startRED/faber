// The two listings of a turn's baseline run side by side, and still no listing starts before git was asked what the
// repository would run. Programs that never start stand in for git.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { gitService } from '../../../src/host/git.ts';
import type { NativeChild, SpawnOptions } from '../../../src/native/index.ts';
import { gitNames, History } from '../../../src/projects/rewind.ts';
import { temporaryFolder } from '../temp.ts';
import { emptySaved, newFolder } from './rewind/support.ts';

test('both listings of a baseline are asked at once, each only after its own look at what the repository starts', async () => {
  const seen: string[] = [];
  const listing: (() => void)[] = [];
  const spawn = async ({ args = [] }: SpawnOptions): Promise<NativeChild> => {
    const { promise: exited, resolve } = Promise.withResolvers<number>();
    const [stdout, stderr] = [new PassThrough(), new PassThrough()];
    const end = (code: number, out = ''): void => {
      stdout.end(out);
      stderr.end();
      resolve(code);
    };
    const query = args.includes('--get-regexp');
    const what = `${query ? 'check' : args.includes('--ignored') ? 'ignored' : 'kept'}`;
    seen.push(what);
    setImmediate(() => {
      if (query) {
        seen.push('checked');
        return end(0, 'filter.lfs.smudge\n');
      }
      assert.ok(args.includes('filter.lfs.smudge='), 'what the repository would start is off');
      // Held until both wait: one after the other, this would never come.
      listing.push(() => end(0, what === 'kept' ? 'a.txt\0' : ''));
      if (listing.length === 2) for (const answer of listing) answer();
    });
    return { pid: 1, stdin: new PassThrough(), stdout, stderr, exited, close: () => {}, tree: { terminate: () => end(1), finish: async () => true } } as unknown as NativeChild;
  };
  const folder = newFolder('project');
  writeFileSync(join(folder, 'a.txt'), 'one');
  const git = gitService({ spawn, find: () => (process.platform === 'win32' ? 'C:\\Git\\git.exe' : '/usr/bin/git'), env: {} });
  const history = await History.open(temporaryFolder('listing-data'), 1, gitNames(git));
  try {
    const point = await history.capture({ root: folder, conversation: 'c', saved: emptySaved(), message: 'm', turn: 't', at: 2, unknownAuthor: false });
    assert.equal(point.coverage.saved, 1);
    let [checked, listed] = [0, 0];
    for (const event of seen) {
      if (event === 'checked') checked += 1;
      else if (event !== 'check') assert.ok((listed += 1) <= checked, `a listing started before its check: ${seen.join(' ')}`);
    }
    assert.equal(listed, 2);
  } finally {
    history.close();
  }
});
