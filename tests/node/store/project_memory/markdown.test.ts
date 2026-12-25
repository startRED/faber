// The reader of the notes: the answers of the first engine's Markdown parser, and no text that makes it slow.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeSpans } from '../../../../src/lib/markdown.ts';
import { MAX_ENTRIES, entries } from '../../../../src/store/project_memory/entries.ts';

const found = (text: string): [line: number, text: string][] => entries(Buffer.from(text), MAX_ENTRIES).map((entry) => [entry.line, entry.text]);

/** What the first engine listed for each text. */
const FROZEN: readonly [text: string, entries: [line: number, text: string][]][] = [
  ['- a\n  - b\n\n  c\n- d', [[1, '- a\n  - b\n\n  c'], [5, '- d']]],
  ['- a\n\n\n- b\n\npara `x`\nlazy', [[1, '- a'], [4, '- b'], [6, 'para `x`\nlazy']]],
  ['-\n\n  not in it\n- b', [[1, '-'], [3, 'not in it'], [4, '- b']]],
  ['1. a\n2) b\n3) c', [[1, '1. a'], [2, '2) b'], [3, '3) c']]],
  ['- a\n***\n- b', [[1, '- a'], [3, '- b']]],
  ['para\n14. not a list\n1. a list', [[1, 'para\n14. not a list'], [3, '1. a list']]],
  ['<div>\n- in html\n\n- item', [[4, '- item']]],
  ['<!-- a\n\n- b -->\n- c', [[4, '- c']]],
  ['```\n- code\n```\n- a', [[4, '- a']]],
  ['- a\n===\n- b', [[1, '- a\n==='], [3, '- b']]],
  ['[a]: b\n- c', [[2, '- c']]],
  ['[a]: b "t\n- c', [[1, '[a]: b "t'], [2, '- c']]],
  ['    - code\n- a', [[2, '- a']]],
  ['\t- tab\n- \ta', [[2, '- \ta']]],
  ['> - quoted\n- a\r- b\r\n- c\u2028d', [[2, '- a'], [2, '- b'], [3, '- c\u2028d']]],
  ['- a\n  ```\n  - b\n- c', [[1, '- a\n  ```\n  - b'], [4, '- c']]],
  ['- a\n\n      - deep\n- b', [[1, '- a\n\n      - deep'], [4, '- b']]],
  ['* * * a\n+ b\n- c', [[1, '* * * a'], [2, '+ b'], [3, '- c']]],
  ['- a\nlazy\n> q\n- b', [[1, '- a\nlazy'], [4, '- b']]],
  ['# t\n- a\n## u\ntext\n---\n- b', [[2, '- a'], [6, '- b']]],
];
test('the entries of a note are the ones the first engine found', () => {
  for (const [text, expected] of FROZEN) assert.deepEqual(found(text), expected, JSON.stringify(text));
});

const SIZE = 128 * 1024;
const fill = (text: string): string => text.repeat(Math.ceil(SIZE / text.length));
const HOSTILE: Record<string, string> = {
  'a link a row': fill('| [note](notes/file.md) | words |\n'),
  'links in one paragraph': fill('[a](b) '),
  'links that never close': fill('[a]('),
  'declarations that never close': fill('<!A '),
  'escaped backticks': fill('\\`` '),
  'one line of stars': `${fill('* ')}x`,
  'deep items over blank lines': `${'* '.repeat(32_000)}x${'\n'.repeat(64_000)}y`,
  'deep items and short lines': `${'- '.repeat(32_000)}x\n${'y\n'.repeat(32_000)}`,
  'deep quotes and short lines': `${'>'.repeat(64_000)}x\n${'y\n'.repeat(32_000)}`,
  'an item and blank lines': `- a${'\n'.repeat(SIZE)}  b`,
};
for (const [name, text] of Object.entries(HOSTILE)) {
  test(`no note is slow to read: ${name}`, () => {
    const since = performance.now();
    found(text);
    codeSpans(text);
    // Tens of milliseconds; the slow readings took from 5 seconds to over a minute.
    assert.ok(performance.now() - since < 1500);
  });
}
