// What goes to another AI with a conversation: what the work did, and never more than its room, with the start kept.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FULL_LIMIT, partialOf, recent, transcript, withFull } from '../../../src/core/handover.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';

const message = (role: Message['role'], text: string, more: Partial<Message> = {}): Message => ({ id: role + text.length, role, text, at: 1, ...more });

test('the briefs of completed helpers and the inputs of other tools stay out of what is handed over', () => {
  for (const [name, ok] of [['Helper', true], ['Agent', false], ['Write', undefined]] as const) {
    const tool = { id: 't', name, ...(ok === undefined ? {} : { ok }), output: 'recorded result', input: { brief: 'input-must-stay-out', prompt: 'input-must-stay-out' } } as ToolUse;
    const reply = message('assistant', 'Previous work', { tools: [tool] });
    for (const carried of [transcript([reply]), withFull('Earlier work', 'Continue', partialOf(reply))]) {
      assert.ok(carried.includes('recorded result'), `${name}: ${carried}`);
      assert.ok(!carried.includes('input-must-stay-out'), `${name}: ${carried}`);
    }
  }
});

test('the cut history keeps how it began and the newest words, says something is left out and fills its room exactly', () => {
  const huge = 'é'.repeat(200_000);
  for (const first of ['First requirement', huge]) {
    const cut = recent([message('user', first), message('assistant', huge), message('user', 'Last turn')]);
    assert.ok(cut.startsWith('User: ') && cut.endsWith('User: Last turn'));
    assert.equal([...cut].length, FULL_LIMIT);
    assert.equal(cut.includes('First requirement'), first.length < 100);
    assert.ok(cut.includes('left out'));
  }
});
