import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ORIGINAL_SKILLS, plugin } from '../../../src/projects/guide.ts';
import { temporaryFolder } from '../temp.ts';

test('a link anywhere inside the guide’s folder is refused and nothing is written through it', async () => {
  for (const level of ['', '.claude-plugin', 'skills', 'skills/guide', ...ORIGINAL_SKILLS.map((name) => `skills/${name}`)]) {
    const data = temporaryFolder('guide-link');
    const root = await plugin(data, 'en');
    assert.ok(root);
    const [at, elsewhere] = [join(root, level), join(data, 'elsewhere')];
    mkdirSync(elsewhere);
    rmSync(at, { recursive: true });
    symlinkSync(elsewhere, at, 'junction');
    assert.equal(await plugin(data, 'en'), undefined, level);
    assert.deepEqual(readdirSync(elsewhere), [], level);
  }
});
