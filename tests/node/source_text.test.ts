// What every source file keeps, read from the disk. Not in the screen's checks: there the test page carried a copy of each
// source, some 1,000 files that every build of it wrote again.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { mojibake } from '../ux/mojibake.ts';

const root = new URL('../../', import.meta.url);
const sources = (folder: string, kinds: RegExp): [string, string][] =>
  readdirSync(new URL(`${folder}/`, root), { recursive: true, encoding: 'utf8' }).filter((file) => kinds.test(file))
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`).map((file) => [file, readFileSync(new URL(file, root), 'utf8')]);

test('no source file holds garbled text', () => {
  const files = [...sources('ui', /\.(ts|tsx|css)$/), ...sources('src', /\.(ts|js|cjs)$/)];
  assert.ok(files.length > 500, `the scan found only ${files.length} files`);
  // The whole text first: a garbled run never holds a line's end, and only a file that has one is read again by its lines.
  const found = files.filter(([, text]) => mojibake(text)).map(([file, text]) => `${file}:${text.split('\n').findIndex((line) => mojibake(line)) + 1}`);
  assert.deepEqual(found, []);
});

/** The statements that handle a Ctrl key by themselves instead of asking `pressed` (ui/keys.ts): such a key would work
 * without being on the list. A Ctrl shortcut is one character (Ctrl N, Ctrl ,); Tab, Esc and the arrows are not. A
 * condition that runs over several lines is read as one. */
function unlisted(source: string): string[] {
  const statements: string[] = [];
  for (const line of source.split('\n')) {
    const last = statements.at(-1);
    if (last !== undefined && (/(?:&&|\|\||\()\s*$/.test(last) || /^\s*(?:&&|\|\||\))/.test(line))) statements[statements.length - 1] = `${last} ${line.trim()}`;
    else statements.push(line);
  }
  const ctrl = /(?<![!\w.])(?:ctrl|e\.ctrlKey|e\.metaKey)\b(?!\s*=[^=])/;
  const oneKey = /\.key(?:\.toLowerCase\(\))?\s*===\s*'.'|'.'\s*===\s*\w+\.key|\]\.includes\(\s*(?:\w+\.key|key\b)/;
  return statements.filter((line) => ctrl.test(line) && oneKey.test(line));
}

test('no Ctrl key works without being on the list of ui/keys.ts', () => {
  // The planted twins: handlers that define Ctrl J on their own are found, and one that asks the list is not.
  for (const twin of [
    "      if (ctrl && e.key.toLowerCase() === 'j') jump();",
    "      if (e.ctrlKey && !e.altKey && e.key === 'j') jump();",
    "      if (e.key === 'j' && ctrl) jump();",
    "      if (ctrl && ['j'].includes(e.key.toLowerCase())) jump();",
    "      if (\n        ctrl &&\n        e.key === 'j'\n      ) jump();",
  ]) {
    assert.equal(unlisted(twin).length, 1, twin);
  }
  assert.equal(unlisted("      if (pressed(e, 'new')) {").length, 0);
  assert.equal(unlisted("      } else if (e.key === 'Tab' && !ctrl && !e.altKey) {").length, 0);
  const files = sources('ui', /\.tsx?$/).filter(([file]) => !file.endsWith('/keys.ts'));
  assert.ok(files.length > 20, `the scan found only ${files.length} files`);
  assert.deepEqual(files.flatMap(([file, text]) => unlisted(text).map((line) => `${file}: ${line.trim()}`)), []);
});
