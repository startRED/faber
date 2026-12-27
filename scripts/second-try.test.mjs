// What CI may run a second time, and that a failure which comes back is never a pass.
import assert from 'node:assert/strict';
import test from 'node:test';
import { again, MOST, notice, secondTry } from './second-try.mjs';

const CI = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push' };
const suite = ['--test', '--test-timeout=9', '--test-shard=1/3', 'tests/**/*.test.ts'];

test('only the failed test files run again, whole, and never more than a few', () => {
  assert.deepEqual(again(suite, ['a.test.ts', 'a.test.ts']), ['--test', '--test-timeout=9', 'a.test.ts']);
  assert.equal(again(suite, Array.from({ length: MOST + 1 }, (_, i) => `${i}.test.ts`)), null);
  assert.equal(again(suite, []), null, 'a run that ended before it named a file is no chance');
  assert.deepEqual(again(['x.proof.mjs', 'folder'], []), ['x.proof.mjs', 'folder']);
});

test('a failure that comes back stays one, and a pass on the second try is said', () => {
  const play = (codes, env, args = suite) => {
    const ran = [], said = [];
    const code = secondTry(args, (list) => { ran.push(list); return { code: codes[ran.length - 1], files: ['a.test.ts'] }; }, env, (line) => said.push(line));
    return { code, ran: ran.length, said: said.join('\n') };
  };
  assert.deepEqual(play([0], CI), { code: 0, ran: 1, said: '' });
  const chance = play([1, 0], CI);
  assert.deepEqual([chance.code, chance.ran], [0, 2]);
  assert.ok(chance.said.includes(notice('a.test.ts')));
  const real = play([1, 1], CI, ['x.proof.mjs']);
  assert.deepEqual([real.code, real.ran, real.said.includes('::warning')], [1, 2, false]);
  assert.deepEqual(play([1, 0], { ...CI, GITHUB_EVENT_NAME: 'schedule' }).ran, 1, 'the nightly run takes the first answer');
  assert.deepEqual(play([1, 0], {}).code, 1, 'and so does a PC');
});
