import assert from 'node:assert/strict';
import test from 'node:test';
import { atOnce, closure, importsOf, select } from './test-changed.mjs';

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
    assert.deepEqual(select([file], graph), { node: ['tests/node/a.test.ts'], scripts: [], screen: false }, file);
  }
  assert.deepEqual(select(['src/b.ts'], graph).node, ['tests/node/b.test.ts']);
  assert.deepEqual(select(['scripts/s.mjs'], graph), { node: [], scripts: ['scripts/s.test.mjs'], screen: false });
});

test('a file no test imports may be read by path, so every Node test runs', () => {
  const every = ['tests/node/a.test.ts', 'tests/node/b.test.ts'];
  for (const file of ['src/guide.md', 'tests/fixtures/x.jsonl', 'native/prebuilt/x.node']) assert.deepEqual(select([file], graph).node, every, file);
});

test('the screen asks for the screen checks, pages for nothing', () => {
  assert.deepEqual(select(['ui/App.tsx'], graph), { node: [], scripts: [], screen: true });
  assert.deepEqual(select(['docs/x.md', 'AGENTS.md'], graph), { node: [], scripts: [], screen: false });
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
