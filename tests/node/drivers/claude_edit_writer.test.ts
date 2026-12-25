// A turn that only edited may have left a hook's program behind: it counts as writing until the system says it ended.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch, play } from './claude_support.ts';
import { settle } from './replay.ts';

test('an edit-only turn keeps a descendant nobody announced as a writer until the system says it exited', async () => {
  const { process, session, heard } = play(launch('project', { userHooks: true }));
  let alive = true;
  process.descendants = () => (alive ? [{ pid: 99, created: 2n }] : []);
  process.confirms = () => !alive;
  assert.equal((await process.read()).request.subtype, 'initialize');
  session.send({ text: 'edit with a background hook' });
  await process.read();
  process.say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'edit', name: 'Edit', input: { file_path: 'ordinary.txt', old_string: 'old', new_string: 'new' } }] } });
  process.say({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, usage: {} });
  await heard.until('done');
  const left = await heard.until('writers', (e) => e.active.includes('process-tree:99'));
  assert.ok(left);
  await settle();
  assert.ok(!heard.rest().some((e) => e.type === 'writers' && e.active.length === 0 && !e.unknown), 'the result does not confirm it ended');
  alive = false;
  session.close();
  process.exit();
  await heard.until('writerExit', (e) => e.confirmed);
});
