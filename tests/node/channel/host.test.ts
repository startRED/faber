// The channel over Faber's real command table and rules, and over a real pipe.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { connect as rawConnect } from 'node:net';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import type { Driver, SessionOpen } from '../../../src/contract/driver.ts';
import { type Client, connect } from '../../../src/channel/client.ts';
import { MAX_PER_HOUR } from '../../../src/channel/guard.ts';
import { channelHost, withTokens } from '../../../src/channel/host.ts';
import { pipeOf, secretFile } from '../../../src/channel/place.ts';
import { freshSecret, writeSecret } from '../../../src/channel/secret.ts';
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
/** `helper` was started by c1; a private chat is in no family. */
const familyOf = (id: string): string | undefined => (id === 'private' ? undefined : id === 'helper' ? 'c1' : id);
/** The real table and dispatcher over a few answers. */
const host = (recovered = async (): Promise<void> => {}) => {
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
    remove_queued: async (given: unknown) => void ran.push(['remove_queued', given]),
    start_conversation: async (given: { by?: string }) => (ran.push(['start_conversation', given]), 'new'),
  };
  const dispatch = dispatcher({ handlers: answers as never, access: STRICT, asks: askBook(() => 0, () => `r${++requests}`), announce: () => {}, crashed: () => {} });
  return { ran, ...channelHost({ version: '9.8.7-preview.2', testHooks: false, recovered, dispatch, isPrivate: (id) => id === 'private', familyOf, feed: feed() }) };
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
  assert.deepEqual(named('conversation_steps')?.inputSchema.required, []);
  assert.deepEqual(named('answer')?.inputSchema.required, named('answer')?.args.map((arg) => (arg as [string])[0]));
  assert.ok(!named('state') && !named('screen_ready'));
  assert.deepEqual(await errorOf(person, 'no_such_command'), { key: 'error.host.unknownCommand' });
  assert.deepEqual(await errorOf(person, 'answer'), { key: 'error.reach.person' });
  assert.deepEqual(await errorOf(person, 'state'), { key: 'error.reach.screen' });
  assert.deepEqual(await errorOf(person, 'site_go', { id: 'c', url: 'http://a' }), { key: 'error.host.noWindow' });
  assert.deepEqual(await errorOf(person, 'save_settings', { patch: { appearance: { base: 'nowhere' } } }), { key: 'error.look.fileInvalid', detail: 'base' });
});

test('the channel answers reads while writes wait for recovery', async () => {
  const ready = Promise.withResolvers<void>();
  const { backend, ran } = host(() => ready.promise);
  const person = { kind: 'person' } as const;
  const write = backend.dispatch(person, 'remove_queued', { id: 'c1', turnId: 'q' });
  const read = backend.dispatch(person, 'projects', {});
  await settled();
  assert.equal(ran.length, 0);
  assert.deepEqual(await Promise.race([read, Promise.resolve('blocked')]), []);
  ready.resolve();
  await write;
  assert.equal(ran.length, 1);
});

test('recovery leaves Stop available and costs no AI turns', async () => {
  const { backend } = host(async () => { throw new Fail('error.channel.busy'); });
  const channel = channelOver(backend);
  assert.equal(await errorOf(await channel.greet(), 'interrupt', { id: 'c1' }), undefined);
  const agent = await channel.greet({ token: channel.secret.token('c1') });
  for (let n = 0; n <= MAX_PER_HOUR; n++) assert.deepEqual(await errorOf(agent, 'start_conversation'), { key: 'error.channel.busy' });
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

test("no subscriber hears the person's own terminal", async () => {
  const { backend, tell } = host();
  const heard = await (await channelOver(backend).greet()).subscribe();
  tell({ type: 'terminal', conversationId: 'c', data: 'a password' });
  tell({ type: 'terminalExit', conversationId: 'c' } as AppEvent);
  tell({ type: 'list' });
  assert.deepEqual(await heard.next(), { type: 'list' });
});

test('no AI hears of a private chat, and the person does', async () => {
  const { backend, tell } = host();
  const channel = channelOver(backend);
  const [person, nameless, named] = [await channel.greet(), await channel.greet({ agentDepth: 1 }), await channel.greet({ token: channel.secret.token('c1') })];
  const [mine, ...theirs] = await Promise.all([person, nameless, named].map((client) => client.subscribe()));
  const items = [{ conversationId: 'private', title: 'a secret' }, { conversationId: 'c1', title: 'work' }];
  tell({ type: 'message', conversationId: 'private', message: { id: 'r', role: 'assistant', text: 'a secret', at: 1, status: 'done' } } as AppEvent);
  tell({ type: 'running', revision: 1, items } as never);
  assert.equal(((await mine!.next()) as { type: string }).type, 'message');
  assert.deepEqual(await mine!.next(), { type: 'running', revision: 1, items });
  for (const events of theirs) assert.deepEqual(await events.next(), { type: 'running', revision: 1, items: [items[1]] });
});

test("an AI hears of its own family's background commands alone, and nothing of the person's local models", async () => {
  const { backend, tell } = host();
  const channel = channelOver(backend);
  const clients = [await channel.greet(), await channel.greet({ agentDepth: 1 }), await channel.greet({ token: channel.secret.token('c1') }), await channel.greet({ token: channel.secret.token('private') })];
  const [person, ...ais] = await Promise.all(clients.map((client) => client.subscribe()));
  const items = ['private', 'c1', 'helper', 'c2'].map((conversationId) => ({ conversationId, command: `secret of ${conversationId}` }));
  tell({ type: 'localModel', status: { id: 'm', state: 'ready' } });
  tell({ type: 'localDownload', download: { id: 'm', name: 'a model', engine: false, state: 'coming', size: 2, done: 1, speed: 1 } } as never);
  tell({ type: 'background', revision: 1, items } as never);
  for (const type of ['localModel', 'localDownload']) assert.equal(((await person!.next()) as AppEvent).type, type);
  assert.deepEqual(await person!.next(), { type: 'background', revision: 1, items });
  const heard = await Promise.all(ais.map((events) => events.next()));
  assert.deepEqual(heard, [[], [items[1], items[2]], []].map((own) => ({ type: 'background', revision: 1, items: own })));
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
  return { secret, ...(await serveChannel(data, { backend: host().backend, secret, clock: systemClock, log: () => {} })) };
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

test('a program that reads the last secret as Faber starts does not cost it the channel', windows, async (t) => {
  const data = temporaryFolder('channel');
  await writeSecret(data, freshSecret());
  const old = await open(secretFile(data));
  const starting = served(data);
  setTimeout(() => void old.close(), 150);
  const { secret, close } = await starting;
  t.after(close);
  assert.equal(readFileSync(secretFile(data), 'utf8'), secret.hex);
});

test('a client let in as the channel closes is not served', windows, async () => {
  const data = temporaryFolder('channel');
  const { backend } = host();
  let asked = 0;
  const { close } = await serveChannel(data, { backend: { ...backend, commands: () => (asked++, []) }, secret: freshSecret(), clock: systemClock, log: () => {} });
  const hello = `${JSON.stringify({ id: 1, cmd: 'hello', args: { client: 'late', secret: readFileSync(secretFile(data), 'utf8') } })}\n`;
  const flag = new Int32Array(new SharedArrayBuffer(4));
  // Another thread, since this one's loop is held until the pipe let the client in.
  const late = new Worker(`const { workerData, parentPort } = require('node:worker_threads');
    const socket = require('node:net').connect(workerData.pipe);
    let said = '';
    socket.on('connect', () => { socket.write(workerData.hello); Atomics.store(workerData.flag, 0, 1); });
    socket.on('data', (part) => (said += part)).on('error', () => {}).on('close', () => parentPort.postMessage(said));
    setTimeout(() => socket.destroy(), 1500);`, { eval: true, workerData: { pipe: pipeOf(data), hello, flag } });
  const heard = once(late, 'message');
  for (const until = Date.now() + 5000; Atomics.load(flag, 0) === 0 && Date.now() < until; ) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  assert.equal(Atomics.load(flag, 0), 1, 'the pipe let it in');
  close();
  assert.deepEqual([await heard, asked], [[''], 0]);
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
