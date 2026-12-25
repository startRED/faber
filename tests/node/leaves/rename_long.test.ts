import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { renameNew } from '../../../src/native/index.ts';
import { temporaryFolder } from '../temp.ts';

test('a move into place works past 260 characters, and still replaces nothing', { skip: process.platform !== 'win32' }, async () => {
  const base = temporaryFolder('long');
  const deep = join(base, 'a'.repeat(120), 'b'.repeat(120), 'c'.repeat(60));
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'staged'), 'x');
  await renameNew(join(deep, 'staged'), join(deep, 'published').replaceAll('\\', '/'));
  assert.ok(existsSync(join(deep, 'published')));
  writeFileSync(join(deep, 'staged'), 'y');
  await assert.rejects(renameNew(join(deep, 'staged'), join(deep, 'published')));
});
