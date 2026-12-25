// What a command left running printed is read again after it moved, and one burst of news costs one more read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, play } from './claude_support.ts';
import { settle } from './replay.ts';

test('progress that arrives while an output read is out causes exactly one follow-up read', async () => {
  const { process, session } = play(launch('project'));
  const system = (subtype: string, more: object) => ({ type: 'system', subtype, ...more });
  assert.equal((await process.read()).request.subtype, 'initialize');
  session.send({ text: 'run a command' });
  await process.read();
  process.say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'call', name: 'Bash', input: { command: 'echo', run_in_background: true } }] } });
  process.say(system('task_started', { task_type: 'local_bash', task_id: 'task', tool_use_id: 'call', is_backgrounded: true }));
  const first = await process.read();
  assert.deepEqual(first.request, { subtype: 'get_task_output', task_id: 'task' });
  for (let i = 0; i < 3; i += 1) process.say(system('task_progress', { task_id: 'task' }));
  await settle();
  assert.equal(process.unread, 0, 'no second read while one is out');
  const answer = (id: string, output: string) => process.say({ type: 'control_response', response: { subtype: 'success', request_id: id, response: { output } } });
  answer(first.request_id, 'older');
  const followup = await process.read();
  assert.deepEqual(followup.request, first.request);
  assert.notEqual(followup.request_id, first.request_id);
  answer(followup.request_id, 'newer');
  await settle();
  assert.equal(process.unread, 0);
  session.close();
});
