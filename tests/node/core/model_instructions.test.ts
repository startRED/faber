import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedInstructions, checkedInstruction, followed, instructionWords, MAX_RULES, MAX_TEXT, rulesReminder } from '../../../src/core/model_instructions.ts';
import type { ModelInstruction } from '../../../src/shared/store.ts';

const one = (more: Partial<ModelInstruction> = {}): ModelInstruction => ({ id: 'a', name: 'How to work', text: 'Test first.', rules: '', models: ['local:local-1'], on: true, ...more });

test('only the models the person picked follow an instruction, by any name they go by, and none while it is off', () => {
  const all = [one(), one({ id: 'b', models: ['claude:opus', 'gemini:gemini-4-neon'] }), one({ id: 'c', models: ['local:local-1'], on: false })];
  const ids = (vendor: 'local' | 'claude' | 'codex' | 'gemini', model: string | null): string[] => followed(all, vendor, model).map(({ id }) => id);
  assert.deepEqual(ids('local', 'local-1'), ['a']);
  assert.deepEqual(ids('local', 'local-2'), []);
  assert.deepEqual([ids('claude', 'claude-opus-5-6'), ids('claude', 'opus[1m]'), ids('claude', 'claude-haiku-5-5')], [['b'], ['b'], []]);
  assert.deepEqual(ids('gemini', 'gemini-4-neon-high'), ['b']);
  assert.deepEqual([ids('codex', 'opus'), ids('local', null)], [[], []], 'the same name of another AI, or a model nobody named');
});

test('the system prompt has every text and the rules, and a message only the rules', () => {
  const list = [one({ rules: ' Keep answers short. ' }), one({ name: 'Tone', text: '' }), one({ name: 'Maps', text: 'Units are inches.', rules: 'Build after each change.' })];
  const words = instructionWords(list) ?? '';
  for (const part of ['## How to work\n\nTest first.', '## Maps\n\nUnits are inches.', 'Keep answers short.\nBuild after each change.']) assert.ok(words.includes(part), part);
  assert.ok(!words.includes('## Tone'), 'an empty text has no heading');
  assert.match(rulesReminder(list) ?? '', /\]\nKeep answers short\.\nBuild after each change\.$/);
  assert.deepEqual([instructionWords([]), rulesReminder([one()])], [undefined, undefined]);
  assert.ok(changedInstructions(words).endsWith(words) && !changedInstructions(undefined).includes('Test first'));
});

test('an instruction without a name, without words or too long is refused with its own reason', () => {
  const error = (more: Partial<ModelInstruction>): string | undefined => {
    const seen = checkedInstruction(one(more));
    return 'error' in seen ? seen.error : undefined;
  };
  assert.equal(error({}), undefined);
  assert.equal(error({ name: ' ' }), 'error.instruction.name');
  assert.equal(error({ text: ' ' }), 'error.instruction.empty');
  assert.equal(error({ text: '', rules: 'Be brief.' }), undefined, 'rules alone are enough');
  assert.equal(error({ text: 'a'.repeat(MAX_TEXT + 1) }), 'error.instruction.long');
  assert.equal(error({ rules: 'a'.repeat(MAX_RULES + 1) }), 'error.instruction.rules');
  assert.equal(error({ models: ['opus'] }), 'error.host.badArgs');
});
