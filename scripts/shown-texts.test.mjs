// Ported from engine/tests/shown_texts.rs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { builtStarts, keys, quoted, unshown } from './shown-texts.mjs';

test('the check finds keys quoted either way and starts built at run time', () => {
  const en = "export const en = {\n  'a.one': 'A',\n  \"b.two\": \"B\",\n  'c': { one: 'x', other: 'y' },\n    'nested': 'no',\n};";
  assert.deepEqual(keys(en), ['a.one', 'b.two', 'c']);
  assert.deepEqual(builtStarts(['t(`look.${id}.name`)', 'format!("reason.pace.{level}")', '"{n} running"']), ['look.', 'reason.pace.']);
  const found = quoted(["t('a.one'), t(\"b.two\"); `c.three`; \"{\\\"key\\\":\\\"d.four\\\"}\"; 'e.five\""]);
  assert.ok(['a.one', 'b.two', 'c.three', 'd.four'].every((key) => found.has(key)), [...found].join());
  assert.ok(!found.has('e.five'), 'two kinds of quote are no quoting');
});

test('a text nothing names is reported, a note of what is new never', () => {
  const en = "  'a.used': 'A',\n  'a.lost': 'B',\n  'notes.12.new': 'C',\n  'notes.next-2.better': 'D',";
  assert.deepEqual(unshown(en, ["t('a.used')"]), ['a.lost']);
});
