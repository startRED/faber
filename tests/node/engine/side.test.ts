// A conversation beside another one (R654), with the engine as the desktop starts it and the comparator's fake CLIs behind it.
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { calls, type Engine } from '../../../scripts/compare/engine.mjs';
import { ASKED, holding, lastOf, messagesOf, release, repository, request, started, streaming, useOf, worldOf } from './support/live.ts';

const BESIDE = 'Show me how it looks so far.';
type More = { conversationId?: string; sideOf?: string; area?: string; projectId?: string; vendor?: string };
const says = async (engine: Engine, text: string, { vendor = 'claude', ...more }: More): Promise<string> => {
  const { ok, error } = await engine.call('send', { req: { ...request(text).req, ...more, choice: { vendor } } });
  assert.equal(error, undefined);
  return ok as string;
};
/** What the AI that got these words was told, and where it works. */
const heard = (world: string, words: string) => {
  const found = calls(world).filter(({ args }) => args.includes('stream-json') && !args.join(' ').includes('Name the conversation')).flatMap(({ cwd, sent }) => sent.map((line) => ({ cwd: cwd as string, line: JSON.stringify(line) }))).filter(({ line }) => line.includes(words));
  return found.at(-1) ?? assert.fail(`no AI has "${words}"`);
};

test('beside a project conversation at work: same folder, its record each time, and it goes with it', async (t) => {
  const world = worldOf('side-project');
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([repository(world, 'copied', true)]));
  holding(world);
  const engine = await started(world, t.after.bind(t));
  const main = await says(engine, ASKED, { area: 'project', projectId: 'copied' });
  await streaming(engine, main);
  const { copy } = (await engine.call('open', { id: main })).ok;

  // It answers while the main one is still at work, whatever area the request names.
  useOf(world, 'claude', undefined);
  const side = await says(engine, BESIDE, { sideOf: main });
  await engine.when(() => messagesOf(engine.said, side, 'assistant').find((m) => m.status === 'done'), 'the answer beside', 15_000);
  assert.equal(engine.running.some((item) => item.conversationId === main), true, 'the main one never stopped');
  const beside = (await engine.call('open', { id: side })).ok;
  assert.deepEqual([beside.sideOf, beside.area, beside.projectId, beside.copy], [main, 'project', 'copied', undefined]);
  assert.equal(beside.messages[0].rewind, undefined, 'going back here would take the work of the main one along');
  const first = heard(world, BESIDE);
  assert.equal(first.cwd.toLowerCase(), heard(world, 'sky blue').cwd.toLowerCase());
  assert.equal(first.cwd.toLowerCase(), copy.path.toLowerCase());
  assert.match(first.line, /side conversation[^]*Its agent is working right now[^]*why is the sky blue/);

  // The next message brings only what is new.
  release(world);
  await engine.idle();
  await says(engine, 'And now?', { conversationId: side });
  await engine.idle();
  const next = heard(world, 'And now?').line;
  assert.match(next, /what the main conversation said since[^]*not working right now/);
  assert.ok(!next.includes('keeps open beside'), 'the note is told once');

  // Saying the last one another way stays beside the main one, in its folder.
  const { messages } = (await engine.call('open', { id: side })).ok;
  const asked = messages.findLast((m: { role: string }) => m.role === 'user');
  const again = (await engine.call('branch', { req: { conversationId: side, messageId: asked.id, text: 'And the footer?', choice: { vendor: 'claude' } } })).ok;
  await engine.idle();
  const other = (await engine.call('open', { id: again })).ok;
  assert.deepEqual([other.sideOf, other.copy], [main, undefined]);
  assert.equal(heard(world, 'And the footer?').cwd.toLowerCase(), copy.path.toLowerCase());

  // One at work is work of the main one's copy: deleting asks first, and stops nothing until the person says so.
  holding(world);
  await says(engine, 'Look once more.', { conversationId: again });
  await streaming(engine, again);
  assert.equal(JSON.stringify((await engine.call('remove', { id: main })).error).includes('error.copy.unsaved'), true);
  assert.equal(engine.running.some((item) => item.conversationId === again), true, 'it still answers');

  const state = (await engine.call('state', {})).ok;
  assert.equal(state.conversations.find((c: { id: string }) => c.id === side).sideOf, main);
  assert.equal((await engine.call('remove', { id: main, discard: true })).error, undefined);
  assert.deepEqual([(await engine.call('open', { id: main })).ok, (await engine.call('open', { id: side })).ok, (await engine.call('open', { id: again })).ok], [null, null, null]);
  assert.equal(existsSync(join(world, 'data/conversations', `${side}.json`)), false);
});

test('beside a chat: another AI may answer, in the folder of that chat, and deleting it leaves the chat alone', async (t) => {
  const world = worldOf('side-chat');
  const engine = await started(world, t.after.bind(t), ['claude', 'codex']);
  const main = await says(engine, ASKED, {});
  await engine.idle();
  const side = await says(engine, BESIDE, { sideOf: main, vendor: 'codex' });
  await engine.idle();
  assert.deepEqual([(await lastOf(engine, side)).vendor, (await lastOf(engine, side)).status], ['codex', 'done']);
  // No conversation sits beside one that already does, nor beside a private one.
  const refused = async (sideOf: string) => (await engine.call('send', { req: { ...request('Hi').req, sideOf } })).error;
  assert.equal(await refused(side), 'error.side.unavailable');
  assert.equal((await engine.call('remove', { id: side })).error, undefined);
  assert.equal((await engine.call('open', { id: main })).ok.messages.length, 2);
  const secret = (await engine.call('start_temporary_chat', {})).ok;
  assert.equal(await refused(secret), 'error.side.unavailable');
});

test('one whose main conversation is gone goes on as a conversation of its own, and only the person finds one by searching', async (t) => {
  const world = worldOf('side-alone');
  const first = await started(world, t.after.bind(t));
  const main = await says(first, ASKED, {});
  await first.idle();
  const side = await says(first, BESIDE, { sideOf: main });
  await first.idle();
  assert.deepEqual((await first.call('conversations', {})).ok.map((row: { id: string }) => row.id), [main]);
  await first.stop();
  rmSync(join(world, 'data/conversations', `${main}.json`));
  const engine = await started(world, t.after.bind(t));
  await says(engine, 'Still there?', { conversationId: side });
  await engine.idle();
  const alone = (await engine.call('open', { id: side })).ok;
  assert.deepEqual([alone.sideOf, alone.messages.at(-1).status], [undefined, 'done']);
});

test('a chat that moves to a project takes the one beside it along', async (t) => {
  const world = worldOf('side-moves');
  const site = repository(world, 'site', false);
  writeFileSync(join(world, 'data/projects.json'), JSON.stringify([site]));
  const engine = await started(world, t.after.bind(t));
  const main = await says(engine, ASKED, {});
  await engine.idle();
  const side = await says(engine, BESIDE, { sideOf: main });
  await engine.idle();
  for (let left = 200; ; left -= 1) {
    const { error } = await engine.call('move_to_project', { id: main, projectId: 'site' });
    if (left === 0 || !['error.rewind.busy', 'error.moveChat.busy'].includes(error ?? '')) {
      assert.equal(error, undefined);
      break;
    }
    await new Promise((over) => setTimeout(over, 50));
  }
  const beside = (await engine.call('open', { id: side })).ok;
  assert.deepEqual([beside.area, beside.projectId, beside.sideOf, beside.messages.length], ['project', 'site', main, 2]);
  await says(engine, 'And in the project?', { conversationId: side });
  await engine.idle();
  assert.equal(heard(world, 'And in the project?').cwd.toLowerCase(), site.path.toLowerCase());
});
