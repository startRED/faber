import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { since } from '../../../src/projects/crash.ts';
import { temporaryFolder } from '../temp.ts';

test('characters that hide or reorder text are blanked in every field of a crash line, and one far ahead is not new', async () => {
  // "ignore" spelled in tag characters, a direction override, a zero-width space, a line separator, private use and blank fillers.
  const tags = [...'ignore'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
  const hostile = `boom${tags}\u{202E}x\u{200B}y\u{2028}z\u{E000}w\u{FEFF}\u{2066}v\u{AD}\u{FE0F}\u{E0100}\u{34F}\u{3164}\u{180B}`;
  const lines = [
    { at: 500, kind: hostile, version: hostile, commit: hostile, thread: hostile, message: hostile, location: hostile },
    { at: 1_000 + 300_000 + 1, kind: 'panic' },
    { at: 1_000 + 300_000, kind: 'panic' },
  ];
  const path = join(temporaryFolder('hostile'), 'crashes.jsonl');
  writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  const seen = await since(path, 0, 1_000);
  assert.deepEqual(seen.map((line) => line.at), [500, 1_000 + 300_000]);
  const { at: _at, ...fields } = seen[0]!;
  for (const [name, field] of Object.entries(fields)) assert.match(field, /^boom +x y z w +v$/, name);
});
