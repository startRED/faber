// A name keeps the joiners that spell a word or an emoji, and none of the marks nobody sees. Ported from
// `a_renamed_conversation_never_keeps_control_or_invisible_characters`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { oneRead } from '../../../src/core/route.ts';
import { titleOf, typedTitle } from '../../../src/engine/conversations/title.ts';

const READ = { kind: 'code', difficulty: 'easy', check: 'machine', scope: 'tight', confidence: 0.9 };
const NAMES: readonly (readonly [said: string, (text: string) => string | null | undefined])[] = [
  ['typed by the person', typedTitle],
  ['the first words', (text) => titleOf(text)],
  ['from the router', (text) => oneRead(JSON.stringify({ ...READ, title: text }))?.title],
];

test('a name keeps the joiners that spell it, and no mark that nobody sees', () => {
  const persian = '\u0646\u0627\u0645\u0647\u200C\u0627\u06CC';
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  for (const [why, name] of NAMES) {
    for (const text of [persian, family]) assert.equal(name(text), text, why);
    assert.equal(name('A\u0007B\u202EC\u200BD\u200EE\uFEFF'), 'ABCDE', why);
  }
  assert.equal(typedTitle('  A\u2028B\n '), 'AB');
  assert.equal(typedTitle('\u0007\u200B \u202E'), '');
});
