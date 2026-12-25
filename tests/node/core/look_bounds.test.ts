import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AFTER_TURN, search } from '../../../src/core/look.ts';
import { temporaryFolder } from '../temp.ts';

test('folders count against the names the search looks at, so a tree of empty folders ends it, and so does the time', async () => {
  const root = temporaryFolder('look-bounds');
  const bad = 'let d = parse(s).unwrap();';
  const deep = join(root, ...Array.from({ length: 15 }, (_, i) => `n${i}`));
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'hit.rs'), bad);
  const roomy = { ...AFTER_TURN, time: 60_000 };
  assert.equal((await search(root, [bad], roomy)).length, 1);
  assert.deepEqual(await search(root, [bad], { ...roomy, entries: 10 }), []);
  assert.deepEqual(await search(root, [bad], { ...roomy, time: 0 }), []);
});
