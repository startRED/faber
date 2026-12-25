import assert from 'node:assert/strict';
import { test } from 'node:test';
import { began, type Going } from '../../../src/desktop/pane/load.ts';

/** A page whose loads each do what `does` says; one it says nothing of is dropped. */
function page(...does: Array<'goes' | 'fails' | 'dropped' | 'overtaken'>): Going & { asked: number } {
  let stirs = 0;
  let over = false;
  return {
    asked: 0,
    async load() {
      const what = does[this.asked++] ?? 'dropped';
      if (what === 'goes' || what === 'fails') stirs += 1;
      if (what === 'overtaken') over = true;
      if (what !== 'goes') throw new Error(what);
    },
    stirs: () => stirs,
    over: () => over,
  };
}
const run = async (one: ReturnType<typeof page>) => [await began({ ...one, load: () => one.load() }, 5, 1), one.asked];

test('a load Chromium drops without a word is asked again, and one that never begins is told', async () => {
  assert.deepEqual(await run(page('goes')), [true, 1]);
  assert.deepEqual(await run(page('dropped', 'dropped', 'goes')), [true, 3]);
  assert.deepEqual(await run(page()), [false, 6]);
});

test('a load that failed, or that another one overtook, is not asked again', async () => {
  assert.deepEqual(await run(page('fails')), [true, 1]);
  assert.deepEqual(await run(page('dropped', 'overtaken')), [true, 2]);
});

test('a navigation during the retry pause wins', async () => {
  const one = page('dropped', 'goes');
  let stirs = 0;
  one.stirs = () => stirs;
  setTimeout(() => stirs++, 0);
  assert.deepEqual(await run(one), [true, 1]);
});
