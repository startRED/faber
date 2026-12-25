// The channel over Faber's real command table and rules, and over a real pipe.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connect as rawConnect } from 'node:net';
import { test } from 'node:test';
import type { Driver, SessionOpen } from '../../../src/contract/driver.ts';
import { type Client, connect } from '../../../src/channel/client.ts';
import { channelHost, withTokens } from '../../../src/channel/host.ts';
import { pipeOf, secretFile } from '../../../src/channel/place.ts';
import { freshSecret } from '../../../src/channel/secret.ts';
import { serveChannel } from '../../../src/channel/server.ts';
import { askBook } from '../../../src/host/asks.ts';
import { type Access, dispatcher } from '../../../src/host/dispatch.ts';
import { feed } from '../../../src/host/feed.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';
import { temporaryFolder } from '../temp.ts';
import { channelOver, rest, settled } from './support.ts';

const windows = { skip: process.platform !== 'win32' };
const STRICT: Access = { familyOf: (id) => id, fullAccess: () => false, backgroundOwner: () => undefined, whyNoOthers: () => undefined, looser: () => false, noteRanUnasked: () => {} };
/** The real table and dispatcher over a few answers. */
const host = () => {
  const ran: [string, unknown][] = [];
  let requests = 0;
  const answers = {
    projects: async () => [],
    async save_settings(given: { patch: Record<string, unknown> }) {
      ran.push(['save_settings', given]);
      if (given.patch.appearance) throw new Fail('error.look.fileInvalid', 'base');
      return {};
    },
    interrupt: async (given: unknown) => void ran.push(['interrupt', given]),
    start_conversation: async (given: { by?: string }) => (ran.push(['start_conversation', given]), 'new'),
  };
  const dispatch = dispatcher({ handlers: answers as never, access: STRICT, asks: askBook(() => 0, () => `r${++requests}`), announce: () => {}, crashed: () => {} });
  return { ran, ...channelHost({ version: '9.8.7-preview.2', testHooks: false, dispatch, feed: feed() }) };
};
const errorOf = async (client: Client, command: string, args: unknown = {}): Promise<unknown> => {
  const answer = await client.call(command, args);
  return 'error' in answer ? answer.error : undefined;
};

test('the command line gets the table without the screen\'s commands, and each refusal of the rules', async () => {
  const { backend } = host();
  const person = await channelOver(backend).greet();
  const { version, commands } = person.offer as { version: string; commands: { name: string; args: unknown[]; inputSchema: { required: unknown } }[] };
  assert.equal(version, '9.8.7-preview.2');
  const named = (name: string) => commands.find((command) => command.name === name);
  assert.deepEqual(named('answer')?.args[1], ['turnId', 'String']);
  assert.deepEqual(named('conversation_steps')?.inputSchema.required, ['from']);
  assert.ok(!named('state') && !named('screen_ready'));
  assert.deepEqual(await errorOf(person, 'no_such_command'), { key: 'error.host.unknownCommand' });
  assert.deepEqual(await errorOf(person, 'answer'), { key: 'error.reach.person' });
  assert.deepEqual(await errorOf(person, 'state'), { key: 'error.reach.screen' });
  assert.deepEqual(await errorOf(person, 'site_go', { id: 'c', url: 'http://a' }), { key: 'error.host.noWindow' });
  assert.deepEqual(await errorOf(person, 'save_settings', { patch: { appearance: { base: 'nowhere' } } }), { key: 'error.look.fileInvalid', detail: 'base' });
});

test('an AI is held to its own conversation, asks for the rest, and speaks in no other name', async () => {
  const { backend, ran } = host();
  const channel = channelOver(backend);
  const nameless = await channel.greet({ agentDepth: 1 });
  assert.deepEqual(await errorOf(nameless, 'interrupt', { id: 'c1' }), { key: 'error.reach.ask' });
  const named = await channel.greet({ token: channel.secret.token('c1') });
  assert.equal(await errorOf(named, 'interrupt', { id: 'c1' }), undefined);
  assert.deepEqual(await errorOf(named, 'interrupt', { id: 'c2' }), { key: 'error.reach.ask', data: { request: 'r1' } });
  const patch = { patch: { language: 'en' } };
  assert.deepEqual(await errorOf(named, 'save_settings', patch), { key: 'error.reach.ask', data: { request: 'r2' } });
  assert.deepEqual(await errorOf(named, 'send', { req: {} }), { key: 'error.session.useSession' });
  await named.call('start_conversation', { title: 't', brief: 'b', by: 'c2' });
  assert.equal((ran.find(([name]) => name === 'start_conversation')?.[1] as { by?: string }).by, 'c1');
  assert.ok(!ran.some(([name]) => name === 'save_settings'));
});

test('subscribers hear what changed of a reply that streams, and state notices carry nothing else', async () => {
  const { backend, tell } = host();
  const channel = channelOver(backend);
  const [whole, notices] = [await channel.greet(), await channel.greet()];
  const states = await notices.subscribe(true);
  const say = (text: string): void => tell({ type: 'message', conversationId: 'c', message: { id: 'r', role: 'assistant', text, at: 1, status: 'streaming' } } as AppEvent);
  say('A');
  const events = await whole.subscribe();
  say('A b');
  say('A b c');
  tell({ type: 'running', revision: 1, items: [{ title: 'Another chat', conversationId: 'c' }] } as never);
  tell({ type: 'list' });
  const texts = [await events.next(), await events.next()].map((event) => (event as { message: { text: string; textFrom?: number } }).message);
  assert.deepEqual(texts.map(({ text, textFrom }) => [text, textFrom]), [['A b', undefined], [' c', 3]], 'whole at first, then only what was added');
  assert.deepEqual([await states.next(), await states.next()], [{ type: 'running' }, { type: 'list' }]);
});

test('what runs decides whether an AI may start another turn', async () => {
  const { backend, tell } = host();
  const watched: (readonly string[])[] = [];
  const stop = backend.watchRunning((ids) => void watched.push(ids));
  tell({ type: 'running', revision: 1, items: [{ conversationId: 'c1' }] } as never);
  stop();
  tell({ type: 'running', revision: 2, items: [] } as never);
  assert.deepEqual(watched, [[], ['c1']]);
});

test('each session of a conversation has a token of its own, which dies with it', () => {
  const secret = freshSecret();
  const opened: SessionOpen[] = [];
  const driver = { vendor: 'claude', open: (start: SessionOpen) => (opened.push(start), { close: () => {} }) } as unknown as Driver;
  const { claude, broken } = withTokens({ claude: driver, broken: { ...driver, open: (start) => (opened.push(start), assert.fail('no program')) } as Driver }, secret);
  let revoked = 0;
  const identity = { id: 'c1', revoke: () => void revoked++ };
  claude.open({ sink: () => {}, identity } as never);
  claude.open({ sink: () => {} } as never);
  assert.throws(() => broken.open({ identity } as never));
  const [first, none, failed] = opened;
  assert.equal(secret.sessionOf(first?.identity?.token ?? '')?.conversation, 'c1');
  assert.equal(none?.identity, undefined);
  assert.equal(secret.sessionOf(failed?.identity?.token ?? ''), undefined, 'one that did not start leaves no token behind');
  first?.identity?.revoke();
  assert.equal(secret.sessionOf(first?.identity?.token ?? ''), undefined);
  assert.equal(revoked, 2);
});

// ---- Over the real pipe

const served = async (data: string) => {
  const secret = freshSecret();
  return { secret, ...(await serveChannel(data, { backend: host().backend, secret, clock: systemClock })) };
};
test('one Faber serves a data folder: a second is refused and leaves the secret of the first', windows, async (t) => {
  const data = temporaryFolder('channel');
  await assert.rejects(connect(data, { client: 'test' }, {}), { code: 'NotFound' });
  const first = await served(data);
  t.after(first.close);
  await assert.rejects(served(data), { code: 'PermissionDenied' });
  assert.equal(readFileSync(secretFile(data), 'utf8'), first.secret.hex);
  const token = first.secret.token('c1');
  const agent = await connect(data, { client: 'test' }, { FABER_AGENT_AUTH: token });
  assert.deepEqual((agent.offer as { caller: unknown }).caller, { kind: 'agent', conversation: 'c1' });
  first.secret.revoke(token);
  await assert.rejects(connect(data, { client: 'test' }, { FABER_AGENT_TOKEN: token }), { code: 'Refused', message: 'error.channel.revoked' });
  const person = await connect(data, { client: 'test' }, {});
  assert.deepEqual(await person.call('projects', {}), { ok: [] });
  first.close();
  await assert.rejects(person.call('projects', {}), { code: 'Closed' });
  await settled();
  await assert.rejects(connect(data, { client: 'test' }, {}), { code: 'NotFound' }, 'a secret left behind opens nothing');
});

test('the seventeenth client is told Faber is busy, and a flood costs no more', windows, async (t) => {
  const data = temporaryFolder('channel');
  const channel = await served(data);
  t.after(channel.close);
  const clients = await Promise.all(Array.from({ length: 16 }, () => connect(data, { client: 'test' }, {})));
  const late = rawConnect(pipeOf(data));
  assert.equal(await rest(late), '{"id":0,"err":"error.channel.busy"}\n');
  const flood = Array.from({ length: 40 }, () => rawConnect(pipeOf(data)).on('error', () => {}));
  assert.deepEqual(await clients[0]!.call('projects', {}), { ok: [] });
  for (const one of [...flood, late]) one.destroy();
  clients[0]!.close();
  let again: Client | undefined;
  for (let left = 100; !again && left > 0; left--) {
    again = await connect(data, { client: 'test' }, {}).catch(() => undefined);
    if (!again) await new Promise((done) => setTimeout(done, 20));
  }
  assert.ok(again, 'the place of one that left is free');
  for (const client of [...clients, again]) client.close();
});
