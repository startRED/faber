import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { atOnce, closure, DURABILITY, importsOf, leftOut, ordered, PARTIAL, pool, READERS, select } from './test-changed.mjs';

const files = {
  'tests/node/a.test.ts': "import { a } from '../../src/a.ts';",
  'tests/node/b.test.ts': "const b = await import('../../src/b.ts');",
  'scripts/s.test.mjs': "import { s } from './s.mjs';",
  'src/a.ts': "import data from './data.json' with { type: 'json' };\nexport { x } from './deep.ts';",
  'src/deep.ts': "new URL('./worker.ts', import.meta.url);",
  'src/worker.ts': '',
  'src/b.ts': "import path from 'node:path';",
  'src/data.json': '{}',
  'scripts/s.mjs': '',
};
const read = (file) => files[file] ?? null;
const graph = new Map(['tests/node/a.test.ts', 'tests/node/b.test.ts', 'scripts/s.test.mjs'].map((t) => [t, closure(t, read)]));

test('only relative names are imports', () => {
  assert.deepEqual(importsOf('src/b.ts', files['src/b.ts']), []);
  assert.deepEqual(importsOf('src/a.ts', files['src/a.ts']), ['src/data.json', 'src/deep.ts']);
});

test('a changed file picks the tests that import it, however far', () => {
  for (const file of ['src/a.ts', 'src/worker.ts', 'src/data.json']) {
    const { distance, ...chosen } = select([file], graph);
    assert.deepEqual(chosen, { node: ['tests/node/a.test.ts'], scripts: [], screen: false }, file);
  }
  assert.deepEqual(select(['src/b.ts'], graph).node, ['tests/node/b.test.ts']);
  assert.deepEqual(select(['scripts/s.mjs'], graph).scripts, ['scripts/s.test.mjs']);
});

test('a file no test imports may be read by path, so every Node test runs', () => {
  const every = ['tests/node/a.test.ts', 'tests/node/b.test.ts'];
  for (const file of ['src/guide.md', 'tests/fixtures/x.jsonl', 'native/prebuilt/x.node']) assert.deepEqual(select([file], graph).node, every, file);
});

test('a test that reads sources by path is picked although it imports none of them', () => {
  const scan = 'tests/node/slow_patterns.test.ts';
  const graph = new Map([[scan, new Map([[scan, 0]])], ['tests/node/a.test.ts', new Map([['src/projects/crash.ts', 1]])]]);
  assert.deepEqual(select(['src/projects/crash.ts'], graph).node, ['tests/node/a.test.ts', scan]);
  assert.deepEqual(select(['docs/a.md'], graph).node, []);
  for (const test of Object.keys(READERS)) assert.ok(existsSync(new URL(`../${test}`, import.meta.url)), `${test} is gone: take it out of READERS`);
});

test('the screen asks for the screen checks, pages for nothing', () => {
  const nothing = ({ node, scripts, screen }) => [node.length, scripts.length, screen];
  assert.deepEqual(nothing(select(['ui/App.tsx'], graph)), [0, 0, true]);
  assert.deepEqual(nothing(select(['docs/x.md', 'AGENTS.md'], graph)), [0, 0, false]);
  assert.deepEqual(select(['.github/workflows/x.yml'], graph).scripts, ['scripts/s.test.mjs']);
  const manifest = select(['package.json'], graph);
  assert.equal(manifest.node.length, 2);
  assert.equal(manifest.screen, true);
});

test('files at once follow the free memory, within the processors', () => {
  assert.equal(atOnce(100 * 2 ** 30, 16), 15);
  assert.equal(atOnce(3 * 2 ** 30, 16), 10);
  assert.equal(atOnce(0, 16), 2);
});

test('the nearest tests come first, the fastest first among them', () => {
  const near = select(['src/deep.ts'], graph);
  assert.equal(near.distance.get('tests/node/a.test.ts'), 2);
  const distance = new Map([['far', 3], ['slow', 1], ['quick', 1]]);
  assert.deepEqual(ordered(['read-by-path', 'far', 'slow', 'quick'], distance, { slow: 9, quick: 1 }), ['quick', 'slow', 'far', 'read-by-path']);
});

test('past the budget nothing starts, and a run that left files out never reads as passed', async () => {
  let now = 0;
  const times = { b: 4, c: 40, d: 1 };
  const run = async (file) => {
    now += { a: 8, b: 4, d: 1 }[file];
    return file !== 'd';
  };
  const done = await pool(['a', 'b', 'c', 'd'], { width: 1, budget: 20, times, run, clock: () => now });
  assert.deepEqual(done, { ran: ['a', 'b', 'd'], failed: ['d'], left: ['c'] });
  const said = leftOut(done.left, 4);
  assert.ok(said.startsWith(`${PARTIAL}: 1 of 4`) && said.endsWith('\n  c'), said);
  assert.equal(leftOut([], 4), '');
  assert.deepEqual((await pool(['a', 'b'], { width: 2, run: async () => true, clock: () => 0 })).left, []);
});

test('only the tests run without the flush to disk: the app never loads that file, the durability tests keep the flush', () => {
  const product = [...globSync('src/**/*.{ts,js,cjs}'), ...globSync('installer/{windows,smoke,cli}/**/*.{ts,nsi,nsh,c}'), 'scripts/dist.mjs', 'vite.config.ts'];
  assert.ok(product.length > 200, 'the sources of the app were not found');
  for (const file of product) assert.ok(!readFileSync(file, 'utf8').includes('test-no-fsync'), file);
  const { main, scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.ok(![main, ...Object.values(scripts)].some((line) => line.includes('test-no-fsync')), 'no command loads it but npm test');
  for (const file of DURABILITY) assert.ok(existsSync(file), file);
});
