import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { keptTransform } from './kept-transform.mjs';

/** What a build of these files answers, and the files its compiler was asked for. */
async function build(folder, files, { mode = 'test', tools = '1', fails, command = 'build' } = {}) {
  const asked = [];
  const slow = { name: 'slow', async transform(code, id) { asked.push(id.slice(3)); return id.endsWith('.css') ? null : { code: `made ${code}`, map: { file: id } }; } };
  const plugin = keptTransform(slow, { folder, tools });
  plugin.configResolved({ command, mode, root: '/r' });
  const answers = [];
  for (const [id, code] of Object.entries(files)) answers.push((await plugin.transform(code, `/r/${id}`))?.code);
  plugin.closeBundle(fails);
  return { asked, answers };
}

test('a file is compiled again only when its text, its name, the mode or a tool changed', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kept-'));
  try {
    const files = { 'a.tsx': 'A', 'b.tsx': 'B', 'c.css': 'C' };
    assert.deepEqual((await build(folder, files)).asked, ['a.tsx', 'b.tsx', 'c.css']);
    assert.deepEqual(await build(folder, files), { asked: ['c.css'], answers: ['made A', 'made B', undefined] });
    assert.deepEqual(await build(folder, { ...files, 'a.tsx': 'A2' }), { asked: ['a.tsx', 'c.css'], answers: ['made A2', 'made B', undefined] });
    // The last build alone is kept, so the file never grows with every version of a text.
    assert.deepEqual((await build(folder, { 'a.tsx': 'A' })).asked, ['a.tsx']);
    assert.deepEqual((await build(folder, { 'z.tsx': 'A' })).asked, ['z.tsx']);
    assert.deepEqual((await build(folder, { 'z.tsx': 'A' }, { tools: '2' })).asked, ['z.tsx']);
    assert.deepEqual((await build(folder, { 'z.tsx': 'A' }, { mode: 'production' })).asked, ['z.tsx']);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('a failed build and the dev server keep nothing, and a damaged file is made again', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kept-'));
  try {
    await build(folder, { 'a.tsx': 'A' }, { fails: new Error('no') });
    await build(folder, { 'a.tsx': 'A' }, { command: 'serve' });
    assert.deepEqual((await build(folder, { 'a.tsx': 'A' })).asked, ['a.tsx']);
    const file = join(folder, 'test.json');
    writeFileSync(file, readFileSync(file, 'utf8').slice(0, 40));
    assert.deepEqual((await build(folder, { 'a.tsx': 'A' })).asked, ['a.tsx']);
    assert.deepEqual((await build(folder, { 'a.tsx': 'A' })).asked, []);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
