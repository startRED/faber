// The first end-to-end slice, with the engine as the desktop starts it: a process of its own, spoken to in lines, and the
// comparator's fake CLI behind it.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { calls, Engine, type Said } from '../../../scripts/compare/engine.mjs';
import { temporaryFolder } from '../temp.ts';

const ROOT = temporaryFolder('slice');
process.env.FABER_TS_HOST = resolve(import.meta.dirname, 'support/entry.ts');
// A program that just ended may keep its folder for a moment.
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

const CHAT = readFileSync(resolve(import.meta.dirname, '../../fixtures/claude/chat.jsonl'), 'utf8').trim().split('\n');
/** The recorded chat, each word some milliseconds after the one before. */
const slowly = (world: string, ms: number): void => {
  const pause = JSON.stringify({ dir: 'out', msg: { faber_pause: ms } });
  const file = join(world, 'fake/slow.jsonl');
  writeFileSync(file, CHAT.flatMap((line) => (line.includes('text_delta') ? [line, pause] : [line])).join('\n'));
  use(world, { file, any: true });
};
const use = (world: string, claude: unknown): void => writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude }));

/** The conversations' own processes, without the ones asked for a title. */
const talks = (world: string) => calls(world).filter((call) => call.args.includes('stream-json') && !call.args.join(' ').includes('Name the conversation'));

const ASKED = 'In one sentence: why is the sky blue?';
const worldOf = (name: string): string => {
  const world = join(ROOT, name);
  for (const folder of ['home', 'tmp', 'data', 'fake']) mkdirSync(join(world, folder), { recursive: true });
  return world;
};
/** An engine that ends with its test, also one that failed. */
const started = async (world: string, stop: (end: () => Promise<unknown>) => void): Promise<Engine> => {
  const engine = new Engine('ts', world, ['claude']);
  stop(async () => engine.ended ?? engine.stop());
  await engine.started();
  return engine;
};
const request = (text: string, conversationId?: string) => ({ req: { ...(conversationId && { conversationId }), area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' } } });
const send = async (engine: Engine, text: string, id?: string): Promise<string> => {
  const { ok, error } = await engine.call('send', request(text, id));
  assert.equal(error, undefined);
  return ok as string;
};
const messagesOf = (said: readonly Said[], id: string, role: string) => said.flatMap(({ event }) => (event?.type === 'message' && event.conversationId === id && event.message.role === role ? [event.message] : []));
/** The words a screen ends with when it puts the pieces together as they come. */
const followed = (said: readonly Said[], id: string): string => messagesOf(said, id, 'assistant').reduce((text, m) => (m.textFrom === undefined ? m.text : text.slice(0, m.textFrom) + m.text), '');

/** The title a small model gives after the first answer; nothing waits for it. */
const named = async (engine: Engine, id: string, title: string): Promise<void> => {
  for (let left = 100; (await engine.call('open', { id })).ok.title !== title; left -= 1) {
    assert.ok(left > 0, 'the title never came');
    await new Promise((over) => setTimeout(over, 50));
  }
};

test('a message is answered as it streams, saved, and there again after a restart', async (t) => {
  const world = worldOf('happy');
  slowly(world, 25);
  const engine = await started(world, t.after.bind(t));
  assert.deepEqual((await engine.call('state')).ok.conversations, []);
  const id = await send(engine, ASKED);
  await engine.idle();
  const title = 'A short title';
  await named(engine, id, title);
  const { ok: before } = await engine.call('open', { id });
  assert.equal(before.title, title);
  const [question, reply] = before.messages;
  assert.equal(question.text, ASKED);
  assert.equal(reply.status, 'done');
  assert.match(reply.text, /blue/i);
  assert.equal(followed(engine.said, id), reply.text);
  assert.ok(messagesOf(engine.said, id, 'assistant').some((m) => m.status === 'streaming' && m.textFrom > 0), 'the reply came in pieces');
  assert.equal(await engine.stop(), 0);

  const again = await started(world, t.after.bind(t));
  assert.deepEqual((await again.call('state')).ok.conversations.map((row: { id: string }) => row.id), [id]);
  assert.deepEqual((await again.call('open', { id })).ok, before);
  // The next message goes on in the same session of the CLI.
  await send(again, 'And at sunset?', id);
  await again.idle();
  const starts = talks(world);
  assert.equal(starts.at(-1)?.args[starts.at(-1)!.args.indexOf('--resume') + 1], before.sessions.claude);
  assert.equal((await again.call('open', { id })).ok.messages.length, 4);
});

const lastOf = async (engine: Engine, id: string) => (await engine.call('open', { id })).ok.messages.at(-1);
/** The reply on the screen has words, and is still coming. */
const streaming = (engine: Engine, id: string): Promise<unknown> => engine.when(() => messagesOf(engine.said, id, 'assistant').find((m) => m.status === 'streaming' && m.text !== ''), 'the first words');

test('a reply that is stopped keeps its words, and the conversation goes on', async (t) => {
  const world = worldOf('stopped');
  use(world, 'claude/interrupt.jsonl');
  const engine = await started(world, t.after.bind(t));
  const id = await send(engine, 'Write a 600-word essay about the history of bread.');
  await streaming(engine, id);
  assert.deepEqual(await engine.call('interrupt', { id }), { ok: null });
  await engine.idle();
  const stopped = await lastOf(engine, id);
  assert.equal(stopped.status, 'stopped');
  assert.match(stopped.text, /^# The Long Rise/);
  assert.equal(stopped.error, undefined);
  await send(engine, 'Reply with just the word: pong', id);
  await engine.idle();
  assert.deepEqual([(await lastOf(engine, id)).status, (await lastOf(engine, id)).text], ['done', 'pong']);
  assert.equal(talks(world).length, 1, 'the same process answered');
});

test('a CLI that dies in the middle of a reply ends that reply alone', async (t) => {
  const world = worldOf('died');
  slowly(world, 60);
  const engine = await started(world, t.after.bind(t));
  // Two conversations answer at the same time, each from a process of its own.
  const [dies, lives] = [await send(engine, ASKED), await send(engine, 'And why is grass green?')];
  await Promise.all([streaming(engine, dies), streaming(engine, lives)]);
  assert.deepEqual(new Set(engine.running.map((item) => item.conversationId)), new Set([dies, lives]));
  const its = calls(world).find((call) => call.cwd.endsWith(dies));
  assert.ok(its);
  process.kill(its.pid);
  await engine.idle();
  const [broken, whole] = [await lastOf(engine, dies), await lastOf(engine, lives)];
  assert.equal(broken.status, 'error');
  assert.match(broken.error, /^Claude Code stopped \(exit \d+\)\.$/);
  assert.ok(broken.text.startsWith('Sunlight') && broken.text.length < whole.text.length, 'its words stay');
  assert.deepEqual([whole.status, whole.error], ['done', undefined]);
  assert.equal(followed(engine.said, lives), whole.text);
  // A new process answers the next message.
  use(world, { file: 'claude/chat.jsonl', any: true });
  await send(engine, 'Once more', dies);
  await engine.idle();
  assert.equal((await lastOf(engine, dies)).status, 'done');
  assert.equal(await engine.stop(), 0);
  const again = await started(world, t.after.bind(t));
  assert.equal((await again.call('open', { id: dies })).ok.messages[1].error, broken.error);
  assert.equal((await lastOf(again, lives)).text, whole.text);
});

test('a process started while the person types still hears what was said before', async (t) => {
  const world = worldOf('warm');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const first = await started(world, t.after.bind(t));
  const id = await send(first, ASKED);
  await first.idle();
  assert.equal(await first.stop(), 0);
  // The CLI has no session to go back to, as after a change of AI.
  const file = join(world, 'data/conversations', `${id}.json`);
  const { sessions: _, ...saved } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(saved));

  const engine = await started(world, t.after.bind(t));
  assert.deepEqual(await engine.call('warm', request('', id)), { ok: null });
  await send(engine, 'And at sunset?', id);
  await engine.idle();
  assert.equal(talks(world).length, 2, 'the warm process answered: one start for each engine');
  const told = talks(world).at(-1)?.sent.map((line) => JSON.stringify(line)).join('') ?? '';
  assert.ok(told.includes(ASKED) && told.includes('And at sunset?'), 'the history went along');
  const added = (await lastOf(engine, id)).sent.find((part: { kind: string }) => part.kind === 'before');
  assert.ok((await engine.call('sent_text', { id, text: added.text })).ok.includes(ASKED), 'and the reply shows that it did');

  // Research runs at a level of its own, which is not here yet: it must not run at this one.
  const known = (await engine.call('conversations', {})).ok.length;
  for (const one of [id, undefined]) assert.equal((await engine.call('send', request('/research the sky', one))).error?.key ?? 'sent', 'error.host.notPorted');
  assert.deepEqual([talks(world).length, (await engine.call('conversations', {})).ok.length], [2, known]);
});

test('a session the CLI no longer has is said to be lost, and the next message starts another with the history', async (t) => {
  const world = worldOf('lost');
  use(world, { file: 'claude/chat.jsonl', any: true });
  const first = await started(world, t.after.bind(t));
  const id = await send(first, ASKED);
  await first.idle();
  assert.equal(await first.stop(), 0);

  const gone = { faber_die: 'No conversation found with session ID: 0' };
  const file = join(world, 'fake/gone.jsonl');
  writeFileSync(file, [{ dir: 'in', msg: { type: 'user', message: { role: 'user', content: '' } } }, { dir: 'out', msg: gone }].map((line) => JSON.stringify(line)).join('\n'));
  use(world, { file, any: true });
  const engine = await started(world, t.after.bind(t));
  await send(engine, 'And at sunset?', id);
  await engine.idle();
  const lost = (await engine.call('open', { id })).ok;
  assert.ok(talks(world).at(-1)?.args.includes('--resume'));
  assert.deepEqual([lost.messages.at(-1).status, lost.messages.at(-1).error, lost.sessions], ['error', 'error.sessionLost', {}]);

  use(world, { file: 'claude/chat.jsonl', any: true });
  await send(engine, 'Once more', id);
  await engine.idle();
  assert.equal((await lastOf(engine, id)).status, 'done');
  const last = talks(world).at(-1);
  assert.equal(last?.args.includes('--resume'), false);
  assert.ok(JSON.stringify(last?.sent).includes(ASKED), 'the history went along');
});

test('the list of what an update cut is taken once, as the engine starts', async (t) => {
  const world = worldOf('updated');
  const list = join(world, 'data/resume-after-update.json');
  writeFileSync(list, JSON.stringify([['gone', 'm1']]));
  await started(world, t.after.bind(t));
  assert.deepEqual(JSON.parse(readFileSync(list, 'utf8')), []);
});
