import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { type Client, clientOver, EVENTS_KEPT as CLIENT_KEEPS } from '../../../src/channel/client.ts';
import { MAX_OF_AIS, MAX_OF_CALLER } from '../../../src/channel/room.ts';
import { EVENTS_KEPT, MAX_AGENT_DEPTH, MAX_IN_FLIGHT, MAX_WAITING } from '../../../src/channel/server.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { duplexPair } from 'node:stream';
import { Fail } from '../../../src/shared/failure.ts';
import { channelOver, fakeBackend, rest, secretOfTests, settled } from './support.ts';

const hello = (more: object = {}): string => `${JSON.stringify({ id: 1, cmd: 'hello', args: { secret: secretOfTests().hex, ...more } })}\n`;
const errorOf = async (client: Client, command: string, args?: unknown): Promise<string | undefined> => {
  const answer = await client.call(command, args);
  return 'error' in answer ? answer.error.key : undefined;
};

test('hello answers the version, the protocol, the caller and the command table', async () => {
  const client = await channelOver(fakeBackend().backend).greet();
  assert.deepEqual(client.offer, { version: '9.9.9', protocol: 1, caller: { kind: 'person' }, commands: [{ name: 'send', args: [['req', 'SendRequest']], kind: 'startsTurn' }] });
  assert.equal(await errorOf(client, 'hello'), 'error.channel.hello', 'once for each connection');
});

test('a command before hello is refused, and the connection ends', async () => {
  const { backend, asked } = fakeBackend();
  const { stream, ended } = channelOver(backend).open();
  stream.write('{"id":1,"cmd":"state"}\n{"id":2,"cmd":"state"}\n');
  assert.equal(await rest(stream), '{"id":1,"err":"error.channel.hello"}\n');
  await ended;
  assert.deepEqual(asked, []);
});

test('the secret and the token are checked before anything is said of Faber', async () => {
  const good = secretOfTests().hex;
  const cases: [object | null, string][] = [
    [null, 'secret'],
    [{}, 'secret'],
    [{ secret: 'wrong' }, 'secret'],
    [{ secret: good, agentDepth: 'none' }, 'secret'],
    [{ secret: good, token: 7 }, 'secret'],
    [{ secret: good, token: 'fa1.invalid.invalid' }, 'token'],
    [{ secret: good, token: '' }, 'token'],
  ];
  for (const [args, key] of cases) {
    const { stream } = channelOver(fakeBackend().backend).open();
    stream.write(`${JSON.stringify({ id: 1, cmd: 'hello', args })}\n{"id":2,"cmd":"open"}\n`);
    assert.equal(await rest(stream), `{"id":1,"err":"error.channel.${key}"}\n`, JSON.stringify(args));
  }
});

test('a token names the conversation its AI acts for', async () => {
  const channel = channelOver(fakeBackend().backend);
  const { offer } = await channel.greet({ token: channel.secret.token('c1') });
  assert.deepEqual((offer as { caller: unknown }).caller, { kind: 'agent', conversation: 'c1' });
});

test('a client Faber knows it started is an AI, whatever it says', async () => {
  const { offer } = await channelOver(fakeBackend().backend).greet({ agentDepth: 0 }, 1);
  assert.deepEqual((offer as { caller: unknown }).caller, { kind: 'agent', conversation: null });
});

test('revoking a token ends its idle connection, refuses it afterwards and leaves the next session alone', async () => {
  const channel = channelOver(fakeBackend().backend);
  const token = channel.secret.token('c1');
  const { stream, ended } = channel.open();
  const client = await clientOver(stream, { client: 'test', secret: channel.secret.hex, token });
  const other = await channel.greet({ token: channel.secret.token('c1') });
  channel.secret.revoke(token);
  await ended;
  await assert.rejects(client.call('open'), { code: 'Closed' });
  await assert.rejects(channel.greet({ token }), { code: 'Refused', message: 'error.channel.revoked' });
  assert.ok('ok' in (await other.call('open')));
});

test('a command under way hears that its caller lost the right to ask, and another session does not', async () => {
  const signals: (AbortSignal | undefined)[] = [];
  const { backend } = fakeBackend();
  const channel = channelOver({ ...backend, dispatch: (_who, _cmd, _args, revoked) => (signals.push(revoked), new Promise(() => {})) });
  const [one, two] = [channel.secret.token('one'), channel.secret.token('two')];
  const [first, second] = [await channel.greet({ token: one }), await channel.greet({ token: two })];
  const answer = first.call('mutate');
  void second.call('mutate').catch(() => {});
  await settled();
  channel.secret.revoke(one);
  await assert.rejects(answer, { code: 'Closed' });
  assert.deepEqual(signals.map((signal) => signal?.aborted), [true, false]);
});

test('a client that never says hello is closed after five seconds', async () => {
  const clock = testClock();
  const { stream, ended } = channelOver(fakeBackend().backend, clock).open();
  stream.write('{"id":1,');
  await settled();
  clock.tick(4999);
  assert.equal(stream.readableEnded, false);
  clock.tick(1);
  await ended;
});

test('a line that is too long, no text, no request or nested without end closes the connection', async () => {
  const { backend, asked } = fakeBackend();
  const lines = ['x'.repeat(2 << 20), Buffer.from([0x7b, 0xff, 0x7d, 0x0a]), 'not json\n', '{"id":-1,"cmd":"open"}\n', '{"id":1.5,"cmd":"open"}\n', '[1,"open"]\n', `${'['.repeat(400_000)}\n`];
  for (const line of lines) {
    const { stream, ended } = channelOver(backend).open();
    stream.write(hello());
    stream.write(line);
    assert.equal((await rest(stream)).split('\n').length, 2, 'only hello was answered');
    await ended;
  }
  assert.deepEqual(asked, []);
  const client = await channelOver(backend).greet();
  const nested = JSON.parse(`${'['.repeat(126)}${']'.repeat(126)}`) as unknown;
  assert.ok('ok' in (await client.call('open', nested)), 'as deep as Rust reads');
  asked.length = 0;
  const many = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`k${i}`, 1]));
  for (const args of [[nested], many, Array(50_002).fill(0)]) {
    const answer = await client.call('open', args);
    assert.ok('error' in answer && answer.error.key === 'error.host.badArgs' && answer.error.detail?.includes('10000 names'), 'a request past the limits hears why');
  }
  assert.deepEqual(asked, []);
  assert.ok('ok' in (await client.call('open')), 'and its connection goes on');
});

test('a client that stops reading loses its connection, whether it left or not', async () => {
  for (const leaves of [true, false]) {
    const clock = testClock();
    const { stream, ended } = channelOver(fakeBackend().backend, clock).open();
    stream.write(hello());
    stream.write('{"id":2,"cmd":"huge"}\n{"id":3,"cmd":"huge"}\n');
    if (leaves) stream.end();
    await settled();
    clock.tick(5000);
    await settled();
    clock.tick(5000);
    await ended;
  }
});

test('a client that left does not keep its place for a command that never ends', async () => {
  const clock = testClock();
  const { stream, ended } = channelOver(fakeBackend().backend, clock).open();
  stream.resume();
  stream.write(hello());
  stream.end('{"id":2,"cmd":"never"}\n');
  await settled();
  clock.tick(5000);
  await ended;
});

test('answers still come after the client closed its own half', async () => {
  const { stream } = channelOver(fakeBackend().backend).open();
  stream.write(hello());
  stream.end('{"id":2,"cmd":"slow","args":1}\n');
  assert.equal((await rest(stream)).split('\n')[1], '{"id":2,"ok":{"cmd":"slow","args":1}}');
});

test('commands reach the backend, and a refusal keeps its key, its detail and its request', async () => {
  const client = await channelOver(fakeBackend().backend).greet();
  assert.deepEqual(await client.call('open', { id: 'c1' }), { ok: { cmd: 'open', args: { id: 'c1' } } });
  assert.deepEqual(await client.call('refuse'), { error: { key: 'error.test.refused', detail: 'why', data: { request: 'r1' } } });
  assert.deepEqual(await client.call('broken'), { error: { key: 'error.host.badReply' } }, 'nothing of a defect is told');
});

test('a slow answer does not hold the ones after it, and only so many run at once', async () => {
  const { backend, asked } = fakeBackend();
  const client = await channelOver(backend).greet();
  const order: string[] = [];
  await Promise.all(['slow', 'open'].map(async (command) => void (await client.call(command), order.push(command))));
  assert.deepEqual(order, ['open', 'slow']);
  asked.length = 0;
  const all = Array.from({ length: MAX_OF_CALLER + 4 }, () => client.call('slow'));
  await settled();
  assert.equal(asked.length, MAX_OF_CALLER);
  await Promise.all(all);
  assert.equal(asked.length, MAX_OF_CALLER + 4);
});

test('clients that left leave no more commands behind than one caller may run, and the others are still served', async () => {
  const clock = testClock();
  const { backend, asked } = fakeBackend();
  const logged: string[] = [];
  const channel = channelOver(backend, clock, undefined, (line) => logged.push(line));
  const visit = async (cmd: string): Promise<void> => {
    const { stream, ended, leave } = channel.open(1);
    stream.resume();
    stream.write(hello() + Array.from({ length: MAX_IN_FLIGHT }, (_, n) => `{"id":${n + 2},"cmd":"${cmd}"}\n`).join(''));
    await settled();
    leave();
    await ended;
  };
  for (let i = 0; i < 5; i++) await visit('never');
  assert.equal(asked.length, MAX_OF_CALLER, 'what had not started was dropped');
  assert.deepEqual(await (await channel.greet()).call('open'), { ok: { cmd: 'open', args: null } }, 'the person waits for no AI');
  assert.deepEqual(await (await channel.greet({ token: channel.secret.token('c1') })).call('open'), { ok: { cmd: 'open', args: null } });
  clock.tick(600_000);
  await settled();
  assert.equal(logged.length, MAX_OF_CALLER, 'commands that hang give their places back in the end');
  asked.length = 0;
  await visit('open');
  assert.ok(asked.length > 0);
});

test('interrupt has a place when all personal requests are busy', async () => {
  const { backend, asked } = fakeBackend();
  const channel = channelOver(backend, testClock());
  const reader = await channel.greet();
  const stop = await channel.greet();
  for (let n = 0; n < MAX_OF_CALLER; n++) void reader.call('never').catch(() => {});
  await settled();
  void stop.call('interrupt').catch(() => {});
  await settled();
  reader.close();
  stop.close();
  assert.deepEqual(asked, [...Array<string>(MAX_OF_CALLER).fill('never'), 'interrupt']);
});

test('a blocked request and a slow Stop leave room for another Stop', async () => {
  const { backend, asked } = fakeBackend();
  const channel = channelOver(backend, testClock());
  const reader = await channel.greet();
  const other = await channel.greet();
  for (let n = 0; n <= MAX_OF_CALLER; n++) void reader.call('never').catch(() => {});
  await settled();
  const dispatch = backend.dispatch;
  backend.dispatch = (who, cmd, args) => dispatch(who, cmd === 'interrupt' ? 'never' : cmd, args);
  void other.call('interrupt').catch(() => {});
  await settled();
  backend.dispatch = dispatch;
  void reader.call('interrupt').catch(() => {});
  await settled();
  reader.close();
  other.close();
  assert.deepEqual(asked, [...Array<string>(MAX_OF_CALLER + 1).fill('never'), 'interrupt']);
});

test('AIs together leave the person places of their own', async () => {
  const { backend, asked } = fakeBackend();
  const channel = channelOver(backend);
  for (const id of ['c1', 'c2', 'c3', 'c4']) {
    const client = await channel.greet({ token: channel.secret.token(id) });
    for (let n = 0; n <= MAX_OF_CALLER; n++) void client.call('never').catch(() => {});
  }
  await settled(200);
  assert.equal(asked.length, MAX_OF_AIS);
  assert.ok('ok' in (await (await channel.greet()).call('stop')));
});

test('a client that waits for a place is still read, and hears that Faber is busy once too much waits for too long', async () => {
  const clock = testClock();
  const { backend, asked } = fakeBackend();
  const channel = channelOver(backend, clock);
  const { stream, ended } = channel.open();
  const said: string[] = [];
  stream.on('data', (part: Buffer) => said.push(...String(part).trim().split('\n')));
  stream.write(hello());
  stream.write(Array.from({ length: MAX_OF_CALLER }, (_, n) => `{"id":${n + 2},"cmd":"never"}\n`).join(''));
  await settled();
  const line = `{"id":99,"cmd":"open","args":"${'x'.repeat(1000)}"}\n`;
  for (let n = 0; n < MAX_WAITING; n++) stream.write(line);
  await settled(200);
  assert.equal(stream.writableLength, 0, 'nothing is left in the stream, so its end would be seen');
  stream.write(line);
  stream.write(line);
  await settled(200);
  assert.equal(said.length, 1);
  clock.tick(5000);
  await settled(200);
  assert.deepEqual(said.slice(1), Array(2).fill('{"id":99,"err":"error.channel.busy"}'));
  stream.end();
  await settled();
  clock.tick(5000);
  await settled();
  clock.tick(5000);
  await ended;
  assert.ok(!asked.includes('open'));
});

test('a client may leave at any moment of its requests, and its connection ends', async () => {
  const channel = channelOver(fakeBackend().backend);
  for (let rounds = 0; rounds < 12; rounds++) {
    const { stream, ended, leave } = channel.open(1);
    stream.resume();
    stream.write(hello() + '{"id":2,"cmd":"open"}\n'.repeat(6));
    await settled(rounds);
    leave();
    await ended;
  }
});

test('each round of the loop starts one request, however many clients send at once', async () => {
  const { backend } = fakeBackend();
  let started = 0;
  const channel = channelOver({ ...backend, dispatch: async () => void started++ });
  const clients = await Promise.all([channel.greet(), channel.greet(), channel.greet({ agentDepth: 1 })]);
  const all = Promise.all(clients.flatMap((client) => ['a', 'b', 'c'].map((cmd) => client.call(cmd))));
  let most = 0;
  for (let round = 0, before = 0; round < 60; round++, before = started) {
    await settled(1);
    most = Math.max(most, started - before);
  }
  await all;
  assert.deepEqual([started, most], [9, 1]);
});

test('a refused turn keeps nothing of its request', async () => {
  const { backend } = fakeBackend();
  const channel = channelOver({ ...backend, dispatch: async () => Promise.reject(new Fail('error.reach.ask')) });
  const token = channel.secret.token('c1');
  const { revoked } = channel.secret.sessionOf(token)!;
  const client = await channel.greet({ token });
  const before = getEventListeners(revoked, 'abort').length;
  for (let i = 0; i < 30; i++) assert.equal(await errorOf(client, 'send', {}), 'error.reach.ask');
  assert.equal(getEventListeners(revoked, 'abort').length, before);
});

test('a flood of requests leaves the engine its turns', async () => {
  const { stream } = channelOver(fakeBackend().backend).open();
  stream.resume();
  stream.write(hello());
  let beats = 0;
  const beat = setInterval(() => void beats++, 1);
  const refusals = '{"id":2,"cmd":"hello"}\n'.repeat(40_000);
  await new Promise<void>((done) => {
    let seen = 0;
    stream.on('data', (part: Buffer) => {
      for (const byte of part) if (byte === 10) seen++;
      if (seen === 40_001) done();
    });
    stream.write(refusals);
  });
  clearInterval(beat);
  assert.ok(beats > 20, `a timer of the engine ran only ${beats} times meanwhile`);
});

test('an AI too deep reads but starts no turn', async () => {
  const channel = channelOver(fakeBackend().backend);
  assert.equal(await errorOf(await channel.greet({ agentDepth: MAX_AGENT_DEPTH - 1 }), 'send', {}), undefined);
  const deep = await channel.greet({ agentDepth: MAX_AGENT_DEPTH });
  assert.equal(await errorOf(deep, 'send', {}), 'error.channel.agentDepth');
  assert.equal(await errorOf(deep, 'state'), undefined);
});

test('an AI inside Faber runs two turns at once over all its connections, and a person any number', async () => {
  const channel = channelOver(fakeBackend().backend);
  const send = (client: Client, id: string) => errorOf(client, 'send', { req: { conversationId: id } });
  const [one, two, person] = [await channel.greet({ agentDepth: 1 }), await channel.greet({ agentDepth: 1 }), await channel.greet()];
  // The answer of this backend names no conversation, so the arguments do.
  assert.deepEqual([await send(one, 'c1'), await send(two, 'c2'), await send(two, 'c3')], [undefined, undefined, 'error.channel.agentTurns']);
  for (const id of ['c4', 'c5', 'c6']) assert.equal(await send(person, id), undefined);
});

test('a turn keeps its place until it really ends, also when its AI is gone: three never run at once', async () => {
  const clock = testClock();
  const { backend } = fakeBackend();
  const ends: ((answer: unknown) => void)[] = [];
  const channel = channelOver({ ...backend, dispatch: () => new Promise((answer, refuse) => void ends.push((ok) => (ok ? answer(ok) : refuse(new Fail('error.channel.revoked'))))) }, clock);
  const token = channel.secret.token('c1');
  const client = await channel.greet({ token });
  void client.call('send', {}).catch(() => {});
  void client.call('send', {}).catch(() => {});
  await settled();
  assert.equal(channel.guard.admit(0), undefined);
  channel.secret.revoke(token);
  clock.tick(60_000);
  await settled();
  assert.equal(channel.guard.admit(0), undefined, 'both may still start');
  ends[0]!('late');
  await settled();
  assert.equal(channel.guard.admit(0), undefined, 'one did, and runs');
  ends[1]!(undefined);
  await settled();
  assert.ok(channel.guard.admit(0), 'the other was refused');
});

test('a turn that hangs after its AI is gone gives its place back after ten minutes, and the log says so', async () => {
  const clock = testClock();
  const { backend } = fakeBackend();
  const logged: string[] = [];
  const channel = channelOver({ ...backend, dispatch: () => new Promise(() => {}) }, clock, undefined, (line) => logged.push(line));
  const [token, other] = [channel.secret.token('c1'), channel.secret.token('c2')];
  void (await channel.greet({ token })).call('send', {}).catch(() => {});
  void (await channel.greet({ token: other })).call('send', {}).catch(() => {});
  await settled();
  clock.tick(3_600_000);
  channel.secret.revoke(token);
  clock.tick(599_999);
  assert.deepEqual([channel.guard.admit(clock.now()), logged], [undefined, []]);
  clock.tick(1);
  assert.ok(channel.guard.admit(clock.now()), 'one place came back');
  assert.equal(channel.guard.admit(clock.now()), undefined, 'the AI that is still there keeps its own');
  assert.equal(logged.length, 1);
  assert.match(logged[0]!, /place of send/);
});

test('events come in order, once for each client, and state notices only where they were asked for', async () => {
  const fake = fakeBackend();
  const channel = channelOver(fake.backend);
  const [whole, notices] = [await channel.greet(), await channel.greet()];
  const events = await whole.subscribe();
  const states = await notices.subscribe(true);
  fake.say({ type: 'list' });
  fake.say({ type: 'catalog' });
  fake.sayState({ type: 'running' });
  assert.deepEqual([await events.next(), await events.next(), await states.next()], [{ type: 'list' }, { type: 'catalog' }, { type: 'running' }]);
  await assert.rejects(whole.subscribe());
  whole.close();
  await settled();
  assert.equal(fake.all.size, 0, 'a client that left hears nothing');
  assert.equal(await events.next(), undefined);
});

test('a connection that falls behind is told how much it missed, and holds no more than its share', async () => {
  const fake = fakeBackend();
  const { stream } = channelOver(fake.backend, testClock()).open();
  stream.write(`${hello()}{"id":2,"cmd":"subscribe"}\n`);
  await settled();
  for (let n = 0; n < EVENTS_KEPT + 50; n++) fake.say({ type: 'list', n } as never);
  const lines: { event?: { type: string; n?: number; skipped?: number } }[] = [];
  let text = '';
  stream.on('data', (part: Buffer) => (text += String(part)));
  await settled(EVENTS_KEPT * 8);
  for (const line of text.trim().split('\n')) lines.push(JSON.parse(line) as never);
  const events = lines.flatMap(({ event }) => (event ? [event] : []));
  const kept = events.filter(({ type }) => type === 'list').length;
  assert.deepEqual(events.at(-1), { type: 'lagged', skipped: EVENTS_KEPT + 50 - kept });
  assert.ok(kept <= EVENTS_KEPT && kept > 0);
  assert.equal(fake.missed(), 1);
});

test('slow readers share one store of events, and each keeps a little whatever the others hold', async () => {
  const fake = fakeBackend();
  const channel = channelOver(fake.backend, testClock());
  const { stream } = channel.open();
  stream.write(`${hello()}{"id":2,"cmd":"subscribe"}\n`);
  await settled();
  const others = 16 * 1024 * 1024;
  channel.room.kept(others);
  for (let n = 0; n < 5; n++) fake.say({ type: 'reply', text: 'x'.repeat(400_000) } as never);
  assert.ok(!channel.room.mayKeep(1024 * 1024));
  let text = '';
  stream.on('data', (part: Buffer) => (text += String(part)));
  await settled(400);
  const events = text.trim().split('\n').flatMap((line) => (JSON.parse(line) as { event?: { type: string; skipped?: number } }).event ?? []);
  assert.deepEqual(events.map(({ type, skipped }) => skipped ?? type), ['reply', 'reply', 'reply', 2]);
  channel.room.kept(-others);
  assert.ok(channel.room.mayKeep(1024 * 1024), 'what was read is given back');
});

test('a reader that falls behind hears it lagged even when no event follows', async () => {
  const [ours, theirs] = duplexPair();
  theirs.on('data', (part: Buffer) => {
    const { id, cmd } = JSON.parse(String(part)) as { id: number; cmd: string };
    theirs.write(`{"id":${id},"ok":true}\n`);
    if (cmd === 'subscribe') theirs.write(Array.from({ length: CLIENT_KEEPS + 10 }, (_, n) => `{"event":{"type":"list","n":${n}}}\n`).join(''));
  });
  const events = await (await clientOver(ours, { client: 'test' })).subscribe();
  await settled(20);
  const heard = events.drain();
  assert.equal(heard.length, CLIENT_KEEPS);
  assert.deepEqual(heard.at(-1), { type: 'lagged' });
});

test('a client stops waiting for a peer that never answers its hello', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [ours, theirs] = duplexPair();
  const asked = clientOver(ours, { client: 'test' });
  t.mock.timers.tick(5000);
  await assert.rejects(asked, { code: 'TimedOut' });
  assert.match(await rest(theirs), /"cmd":"hello"/, 'the stream closed');
});
