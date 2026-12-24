import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as handover from '../../../src/core/handover.ts';
import type { Message } from '../../../src/core/pending_a.ts';

const message = (role: 'user' | 'assistant', text: string, rest: Partial<Message> = {}): Message => ({ role, text, at: 1, ...rest });

test('the transcript names who spoke, cuts results by characters and keeps an unfinished helper brief', () => {
  const reply = message('assistant', 'done', {
    wrapUp: { recap: 'Recap', ask: 'Ship?', actions: ['yes', 'no'] },
    tools: [
      { id: '1', name: 'Bash', input: {}, ok: true, output: '😀'.repeat(201) },
      { id: '2', name: 'Agent', input: { prompt: 'full brief' }, output: null },
    ],
  });
  const all = handover.transcript([message('user', 'hi'), reply]);
  assert.ok(all.startsWith('User: hi\n\nAssistant: done\n\nRecap\nShip? (yes / no)\n[Bash -> '));
  assert.ok(all.includes(`[Bash -> ${'😀'.repeat(197)}...]`));
  assert.ok(all.includes('recorded request:\nfull brief\nRecorded result: ]'));
});

test('a long history is summarised or cut, counting characters not UTF-16 units', () => {
  const short = [message('user', '😀'.repeat(13_000))];
  assert.ok('full' in handover.plan(short), '26,000 units are 13,000 characters');
  const long = [message('user', 'start'), message('assistant', 'é'.repeat(50_000))];
  const plan = handover.plan(long);
  assert.ok('summarise' in plan && plan.summarise.startsWith('User: start\n\n[...]\n\n'));
  assert.equal(Array.from((plan as { summarise: string }).summarise).length, 'User: start\n\n[...]\n\n'.length + handover.SUMMARY_TAIL);
  assert.equal(Array.from(handover.recent(long)).length, handover.FULL_LIMIT);
});

test('a cut-off turn asks the new vendor to continue', () => {
  assert.equal(handover.withFull('H', 'go', { text: ' ', tools: [] }), 'Earlier in this conversation, with another assistant:\n\nH\n\nNow the user says:\ngo');
  const done = handover.withSummary(' S ', 'go', { text: ' half ', tools: [] });
  assert.ok(done.includes('assistant:\n\nS\n\nThe user then asked:\ngo') && done.includes('Its partial answer:\nhalf\n'));
  assert.ok(done.endsWith('any action):\n- none\n\nContinue from there.'));
  assert.ok(handover.withFull('H', 'go', { text: '', tools: [['Read', 'ok']] }).includes('any action):\n- Read: ok\n'));
});
