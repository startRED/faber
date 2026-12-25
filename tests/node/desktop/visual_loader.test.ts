// The page of a drawing may run one script: the loader Faber ships, told apart by its exact bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { LOADER } from '../../../src/desktop/visual-page.ts';

test("the drawn page's header authorizes exactly the bytes of the visual loader", () => {
  const runtime = readFileSync(join(import.meta.dirname, '../../../ui/visual-page-runtime.js'), 'utf8').replace(/\r\n?/g, '\n');
  assert.ok(LOADER.includes(`'sha256-${createHash('sha256').update(runtime).digest('base64')}'`), LOADER);
});
