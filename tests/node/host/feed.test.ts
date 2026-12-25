import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feed, KEPT } from '../../../src/host/feed.ts';
import type { Status, ToolUse } from '../../../src/shared/model.ts';
import type { AppEvent, HeardMessage } from '../../../src/shared/screen.ts';

const tool = (id: string, output: string): ToolUse => ({ id, name: 'Read', input: { file_path: id }, output });
const reply = (status: Status, more: Partial<HeardMessage>, id = 'm1'): AppEvent => ({ type: 'message', conversationId: 'c1', message: { id, role: 'assistant', text: '', at: 1, status, ...more } });
const messageOf = (event: AppEvent): HeardMessage => {
  assert(event.type === 'message');
  return event.message;
};

test('what the model on this PC is doing carries its numbers as Rust sent them', () => {
  const event = feed().shrink({ type: 'localModel', status: { id: 'm', state: 'reading', progress: 0.7, read: 11.003 } });
  assert.deepEqual(event, { type: 'localModel', status: { id: 'm', state: 'reading', progress: 0.699999988079071, read: 11.003000259399414 } });
});

test('a streaming reply sends only the steps that changed after its first update', () => {
  const { shrink } = feed();
  const [a, b, c] = [tool('a', '1'), tool('b', '2'), tool('c', '')];
  const first = messageOf(shrink(reply('streaming', { tools: [a, tool('b', '')] })));
  assert.equal(first.tools?.length, 2);
  assert(!('toolsFrom' in first), 'the first update is whole');

  const next = messageOf(shrink(reply('streaming', { tools: [a, b, c] })));
  assert.deepEqual([next.toolsFrom, next.tools], [1, [b, c]]);

  const changed = tool('a', '1!');
  const early = messageOf(shrink(reply('streaming', { tools: [changed, b, c] })));
  assert.deepEqual([early.toolsFrom, early.tools], [0, [changed, { id: 'b', same: true }, { id: 'c', same: true }]]);
});

test('streaming words and thinking go as the part that was added', () => {
  const { shrink } = feed();
  const words = (text: string, thinking?: string, status: Status = 'streaming') => {
    const m = messageOf(shrink(reply(status, { text, ...(thinking === undefined ? {} : { thinking }) })));
    return [m.text, m.textFrom, m.thinking, m.thinkingFrom];
  };
  assert.deepEqual(words('Olá'), ['Olá', undefined, undefined, undefined]);
  // UTF-16 units, as the screen counts them; a thinking that just started goes whole.
  assert.deepEqual(words('Olá 🦀', 'Plan'), [' 🦀', 3, 'Plan', undefined]);
  assert.deepEqual(words('Olá 🦀 and more', 'Plan it'), [' and more', 6, ' it', 4]);
  assert.deepEqual(words('Olá 🦀 and more', 'Plan it'), ['', 15, '', 7]);
  // Cut or rewritten before the point the screen holds: whole.
  assert.deepEqual(words('Olá 🦀 and', 'Plan it'), ['Olá 🦀 and', undefined, '', 7]);
  assert.deepEqual(words('Hey 🦀 and so on', 'Plan it'), ['Hey 🦀 and so on', undefined, '', 7]);
  assert.deepEqual(words('Hey 🦀 and so on.', 'Plan it', 'done'), ['Hey 🦀 and so on.', undefined, 'Plan it', undefined]);
});

test('an ended reply and the first update after an open go whole', () => {
  const screen = feed();
  const event = reply('streaming', { tools: [tool('a', '1')] });
  screen.shrink(event);
  screen.forget();
  assert.equal(screen.shrink(event), event);
  const done = reply('done', { tools: [tool('a', '1')] });
  assert.equal(screen.shrink(done), done);
  assert.equal(screen.size, 0);
});

test('a reply without steps does not name them, as on the disk', () => {
  const { shrink } = feed();
  assert(!('tools' in messageOf(shrink(reply('streaming', { tools: [] })))));
  assert.deepEqual(messageOf(shrink(reply('streaming', { tools: [], text: 'a' }))).tools, [], 'an update says from which step on');
  assert(!('tools' in messageOf(shrink(reply('done', { tools: [] })))));
});

test('other events pass as they are and old records are dropped', () => {
  const screen = feed();
  const list: AppEvent = { type: 'list' };
  assert.equal(screen.shrink(list), list);
  for (let i = 0; i < KEPT + 5; i++) screen.shrink(reply('streaming', {}, `m${i}`));
  assert.equal(screen.size, KEPT);
  assert(!('toolsFrom' in messageOf(screen.shrink(reply('streaming', {}, 'm0')))), 'the oldest was dropped');
  assert('toolsFrom' in messageOf(screen.shrink(reply('streaming', {}, `m${KEPT + 4}`))));
});
