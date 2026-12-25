// The first end-to-end slice, with the engine as the desktop starts it: a process of its own, spoken to in lines, and the
// comparator's fake CLI behind it.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { calls, Engine, type Said } from '../../../scripts/compare/engine.mjs';

const ROOT = resolve('F:/wt/ts-tmp/turn', `slice-${process.pid}`);
process.env.FABER_TS_HOST = resolve(import.meta.dirname, 'support/entry.ts');
after(() => rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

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

test('a message is answered as it streams, saved, and there again after a restart', async (t) => {
  const world = worldOf('happy');
  const engine = await started(world, t.after.bind(t));
  assert.deepEqual((await engine.call('state')).ok.conversations, []);
  const id = await send(engine, ASKED);
  await engine.idle();
  const { ok: before } = await engine.call('open', { id });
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
  const starts = calls(world).filter((call) => call.args.includes('stream-json') && call.args.includes('--model'));
  assert.equal(starts.at(-1)?.args[starts.at(-1)!.args.indexOf('--resume') + 1], before.sessions.claude);
  assert.equal((await again.call('open', { id })).ok.messages.length, 4);
});
