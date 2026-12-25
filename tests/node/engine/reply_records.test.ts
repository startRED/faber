// What a saved or shown reply keeps: captured pages stay with the engine, a restart invents no result, and a helper that
// ends late ends on its own call.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { settle } from '../../../src/engine/conversations/load.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('reply-records');
let desks = 0;
const desk = () => openDesk({ folder: join(root, `${(desks += 1)}`) });
const call = (id: string, name: string, more: Partial<ToolUse> = {}): ToolUse => ({ id, name, input: {}, ...more });

test('the bytes of captured pages reach neither a reply’s events nor the opened conversation, only their number does', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  d.s.conversations.message(id, turn.reply, (m) => {
    m.visualFiles = [0, 1, 2].map((n) => ({ path: `${n}.html`, kind: 'html', source: 'SNAPSHOT-BYTES' }) as never);
  });
  d.says(id, { type: 'text', text: 'Done.' });
  d.done(id);
  await settled();
  d.clock.tick(40);
  const events = d.told.filter((e) => e.type === 'message' && e.message.id === turn.reply);
  assert.ok(events.length > 0);
  const opened = await d.call('open', { id });
  for (const shown of [JSON.stringify(events), JSON.stringify(opened)]) {
    assert.ok(!shown.includes('SNAPSHOT-BYTES') && !shown.includes('"visualFiles"'));
    assert.ok(shown.includes('"visualFileCount":3'));
  }
});

test('a reply read after a restart shows its unfinished agents as interrupted, invents no result, and reads the same again', () => {
  for (const status of ['done', 'streaming', 'stopped', 'error'] as const) {
    const m: Message = {
      id: 'restart', role: 'assistant', text: 'Saved answer', at: 1, status,
      tools: [
        call('background', 'Agent', { input: { prompt: 'Keep the brief' }, words: [{ at: 0, text: 'Saved progress' }] }),
        call('nested', 'Task', { parent: 'background' }),
        call('helper', 'Helper'),
        call('finished', 'Agent', { ok: true, ended: 20 }),
        call('failed', 'Agent', { ok: false, ended: 21 }),
        call('command', 'Bash'),
      ],
    };
    const known = structuredClone(m.tools?.slice(3));
    settle(m, 100, () => 'new');
    for (const tool of m.tools?.slice(0, 3) ?? []) assert.deepEqual([tool.interrupted, tool.ok, tool.ended], [true, undefined, undefined], tool.id);
    assert.deepEqual(m.tools?.slice(3), known);
    assert.deepEqual([m.tools?.[0]?.input, m.tools?.[0]?.words], [{ prompt: 'Keep the brief' }, [{ at: 0, text: 'Saved progress' }]]);
    assert.equal(m.status, status === 'streaming' ? 'stopped' : status);
    const once = structuredClone(m);
    settle(m, 200, () => 'other');
    assert.deepEqual(m, once);
  }
});

test('a helper that ends several replies later ends on its own call', async () => {
  for (const end of ['toolResult', 'helperDone'] as const) {
    const d = await desk();
    const { id, turn } = await d.working();
    d.s.conversations.message(id, turn.reply, (m) => void (m.tools = [call('helper', 'Helper')]));
    d.done(id);
    await settled();
    await d.s.turns.sendByItself(id, 'Next', { why: 'wake.asked' });
    await settled();
    d.says(id, { type: end, id: 'helper', ok: true, declined: false, text: 'Reported.', parts: [] } as never);
    await settled();
    const replies = d.s.conversations.get(id)?.messages.filter((m) => m.role === 'assistant') ?? [];
    assert.equal(replies.length, 2);
    assert.equal(replies[0]?.tools?.[0]?.ok, true, end);
  }
});
