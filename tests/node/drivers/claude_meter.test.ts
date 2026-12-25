// The context meter counts the main agent's prompt alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, play } from './claude_support.ts';
import { settle } from './replay.ts';

test("a subagent's own prompt never counts in the context meter", async () => {
  const { process, session, heard } = play(launch('project'));
  assert.equal((await process.read()).request.subtype, 'initialize');
  session.send({ text: 'work' });
  await process.read();
  const said = (parent: string | null, input: number, written: number, read: number) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'text', text: 'x' }], usage: { input_tokens: input, cache_creation_input_tokens: written, cache_read_input_tokens: read, output_tokens: 1 } } });
  process.say(said(null, 2, 10_000, 5_000));
  process.say(said('agent', 900_000, 0, 0));
  await settle();
  assert.deepEqual(heard.of('context').map((e) => e.used), [15_002]);
  session.close();
});
