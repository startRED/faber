// The context meter's question to Claude Code and what Faber reads from the answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settle } from './replay.ts';
import { launch, play } from './claude_support.ts';
import { contextParts } from '../../../src/drivers/claude/usage.ts';

const CATEGORIES = [
  ['System prompt', 3000, 'used'], ['System tools', 12000, 'used'], ['MCP tools', 2000, 'used'], ['MCP tools (deferred)', 9000, 'deferred'],
  ['Memory files', 1500, 'used'], ['Skills', 500, 'used'], ['Messages', 40000, 'used'], ['Free space', 900000, 'free'], ['Autocompact buffer', 33000, 'buffer'],
].map(([name, tokens, kind]) => ({ name, tokens, color: 'x', kind, ...(kind === 'deferred' && { isDeferred: true }) }));

test('the parts of the context count what is held, without free room, the buffer or deferred tools', () => {
  assert.deepEqual(contextParts({ categories: CATEGORIES }), [
    { key: 'ctx.part.system', tokens: 3500 }, { key: 'ctx.part.tools', tokens: 14000 }, { key: 'ctx.part.files', tokens: 1500 },
    { key: 'ctx.part.conversation', tokens: 40000 },
  ]);
});

test('the meter asks Claude Code for a summary, which counts no tokens, and reads the answer', async () => {
  const { process, session, heard, clock } = play(launch('chat'));
  session.contextUsage();
  await settle();
  let line = await process.read();
  while (line.request?.subtype !== 'get_context_usage') line = await process.read();
  assert.equal(line.request.detail, 'summary');
  process.say({ type: 'control_response', response: { subtype: 'success', request_id: line.request_id, response: { categories: CATEGORIES } } });
  await clock.advance(0);
  const event = await heard.until('contextParts');
  assert.equal(event.type === 'contextParts' && event.parts.length, 4);
});
