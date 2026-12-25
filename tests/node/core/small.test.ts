import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as a from '../../../src/core/automations.ts';
import { hex } from '../../../src/core/lib.ts';
import { change } from '../../../src/core/messages.ts';
import { startup } from '../../../src/core/startup.ts';
import type { Message } from '../../../src/shared/model.ts';

test('everything is on until turned off and unknown names are dropped', () => {
  assert.ok(a.AUTOMATIONS.every((x) => a.automatic({}, x)));
  const off = a.cleanAutomations(['title', 'newer', 'checks', 'title']);
  assert.deepEqual(off, ['checks', 'title']);
  const settings = { automationsOff: off };
  assert.ok(!a.automatic(settings, 'title') && !a.automatic(settings, 'checks') && a.automatic(settings, 'watch'));
});

test('marks read as name and milliseconds, only after the start began', () => {
  let now = 0;
  const s = startup(() => now);
  s.mark('early');
  s.begin();
  now = 28.9;
  s.mark('engine');
  s.begin();
  now = 29;
  s.mark('started');
  assert.equal(s.line(), 'engine=28ms started=29ms');
  assert.equal(s.line(), '');
  for (let i = 0; i < 60; i++) s.mark('x');
  assert.equal(s.line().split(' ').length, 48);
});

test('a change moves only the message it touches', () => {
  const list: Message[] = [0, 1, 2].map((at) => ({ id: `${at}`, role: 'user', text: `words ${at}`, at }));
  const kept = [...list];
  change(list, (m) => m.id === '1', (m) => (m.text = 'new'));
  assert.deepEqual(list.map((m, i) => m === kept[i]), [true, false, true]);
  assert.deepEqual([kept[1]?.text, list[1]?.text], ['words 1', 'new']);
  assert.equal(hex(new Uint8Array([0, 171])), '00ab');
});
