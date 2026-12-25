// A turn whose CLI says it lost the session it was resuming: what may be sent again, and what never is, since running it
// twice would repeat what it did.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TURN_START_FAILURE } from '../../../src/drivers/codex.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('lost-session');
let desks = 0;
const LOST = 'Codex thread failed: no rollout found for thread id x';
const working = async () => {
  const d = await openDesk({ folder: `${root}/${(desks += 1)}`, vendor: 'codex' });
  const { id } = await d.working('chat');
  const sends = () => d.commands.filter(({ command }) => command.kind === 'send').length;
  const breaks = async (message: string) => {
    d.says(id, { type: 'error', message, fatal: true });
    await settled();
  };
  const reply = () => d.lastOf(id);
  return { d, id, sends, breaks, reply };
};

test('a reply with nothing done whose session is gone is sent once more on a new one, and only once', async () => {
  const { sends, breaks, reply } = await working();
  await breaks(LOST);
  assert.deepEqual([sends(), reply().status], [2, 'streaming']);
  await breaks(LOST);
  assert.deepEqual([sends(), reply().status, reply().error], [2, 'error', 'error.sessionLost']);
});

test('a reply that already ran a command is never sent again, whatever it said', async () => {
  const { d, id, sends, breaks, reply } = await working();
  d.says(id, { type: 'tool', id: 't1', name: 'Bash', input: { command: 'git push' } } as never);
  d.says(id, { type: 'toolResult', id: 't1', ok: true, text: 'pushed', parts: [] } as never);
  await breaks(LOST);
  assert.deepEqual([sends(), reply().status, reply().error], [1, 'error', 'error.sessionLost']);
});

test('a refusal to start the turn is never sent again nor read as a limit, and after Stop it just stopped', async () => {
  for (const detail of ['no rollout found for thread id x', 'file handle limit reached']) {
    for (const stopped of [false, true]) {
      const { d, id, sends, breaks, reply } = await working();
      const marked: string[] = [];
      d.s.routing.limited = (vendor) => void marked.push(vendor);
      if (stopped) await d.call('interrupt', { id });
      const words = `${TURN_START_FAILURE} ${detail}`;
      await breaks(words);
      assert.deepEqual([sends(), marked, reply().status, reply().error], [1, [], stopped ? 'stopped' : 'error', stopped ? undefined : words], `${detail}, stopped ${stopped}`);
    }
  }
});
