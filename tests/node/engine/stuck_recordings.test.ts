// The recorded subagent turns of both CLIs never look stuck. Ported from `engine/tests/stuck.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { threadOf } from '../drivers/codex-rules.ts';
import { firstWords, play, recording } from '../drivers/codex-wire.ts';
import { fixture } from '../drivers/replay.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('stuck-recordings');
const codex = async (): Promise<EngineEvent[]> => {
  const entries = recording('subagent');
  const { heard } = await play(entries, (server, sink) => server.open(threadOf('ask'), sink), firstWords(entries), (event, session) => {
    if (event.type === 'permission') session.answer(event.requestId, true);
    return event.type === 'done';
  });
  return heard.events;
};
const claude = (name: string): EngineEvent[] => fixture('claude', name).flatMap((entry) => ('input' in entry && entry.input ? [] : (parseClaudeMessage(entry.msg) as EngineEvent[])));

test('a recorded turn with a subagent shows no sign of being stuck but the wait for its own question, and none outlives it', async () => {
  for (const [name, events, expected] of [
    ['claude subagent', claude('subagent'), []],
    ['claude subagent in the background', claude('subagent-background'), []],
    ['codex subagent', await codex(), ['waiting']],
  ] as const) {
    assert.ok(events.some((event) => event.type === 'tool' && event.name === 'Agent'), `${name}: no subagent`);
    const d = await openDesk({ folder: join(root, name.replaceAll(' ', '-')), settings: { permissions: 'ask' } });
    const { id } = await d.working('project');
    const seen = new Set<string>();
    for (const event of events) {
      if (event.type === 'permission') await d.asks(id, event.requestId, event.tool, event.input);
      else d.says(id, event);
      await settled();
      for (const tool of d.lastOf(id).tools ?? []) if (tool.sign !== undefined) seen.add(tool.sign);
      assert.equal(d.lastOf(id).stall, undefined, name);
    }
    assert.deepEqual([...seen], expected, name);
    assert.ok((d.lastOf(id).tools ?? []).every((tool) => tool.sign === undefined), `${name}: a sign outlived the reply`);
  }
});
