// A reply that ends at a bad moment: its process goes with a line unread, or its question never leaves the driver.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { STOPPED_REQUEST } from '../../../src/core/handover.ts';
import { stopTurn } from '../../../src/engine/approvals/stop.ts';
import { MAYBE_READ } from '../../../src/engine/turns.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import type { FakeServer, Message as Line } from '../drivers/codex-wire.ts';
import { flush, greet, openAs, turnEnded, turnStarted } from '../drivers/codex-wire.ts';
import { keyOf, settled } from './support/desk.ts';
import { until } from './support/local_desk.ts';
import { both, held, LOADED, said, type World } from './support/start_world.ts';

const SESSION = '0f0f0f0f-1111-4222-8333-444444444444';
const says = (text: string, session = SESSION) => ({ type: 'stream_event', parent_tool_use_id: null, session_id: session, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const queued = (w: World) => w.d.s.conversations.get(w.id)?.queued ?? [];
const ended = (w: World) => (): boolean => w.d.s.turns.current(w.id) === undefined;
/** The person sends a second message and wants it now: it goes into the running reply. */
const joining = async (w: World, text: string): Promise<void> => {
  await w.send(text);
  await w.d.call('send_queued', { id: w.id, turnId: queued(w)[0]?.id ?? '', cut: false });
  await until('it is on its way', () => queued(w)[0]?.sending === true);
};

const ends = {
  'its process dies': (w: World) => void w.agents[0]?.exit(),
  'it goes while it is told to stop': async (w: World) => {
    await w.d.call('interrupt', { id: w.id });
    w.agents[0]?.exit();
  },
  'what it started with is no longer allowed': (w: World) => stopTurn(w.d.s, w.id),
} as const;
for (const [how, end] of Object.entries(ends)) {
  test(`a reply with a message still unread ends when ${how}, and the message waits in the queue`, both(async (w, desk, vendor) => {
    await w.send('Fix the login page');
    desk.starts.at(-1)?.log(LOADED);
    await until('the agent is asked', () => w.asked().flat().length === 1);
    w.agents[0]?.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] });
    await joining(w, 'AND THE FOOTER');
    await until('the line is written', () => w.asked().flat().length === 2);
    await end(w);
    await until(`${vendor}: the reply ends`, ended(w));
    assert.notEqual(w.last().status, 'streaming');
    assert.deepEqual(queued(w).map((q) => [q.text, q.sending]), [['AND THE FOOTER', undefined]]);
    await w.d.call('send_queued', { id: w.id, turnId: queued(w)[0]?.id ?? '', cut: false });
    desk.starts.at(-1)?.log(LOADED);
    await until('another agent gets it', () => w.asked()[1]?.length === 1);
    assert.ok(w.asked()[1]?.[0]?.includes('AND THE FOOTER'));
  }));
}

test('"Interrupt and send" stops the reply, sends that message next and leaves the others waiting as they were', both(async (w, desk) => {
  await w.send('Fix the login page');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => w.asked().flat().length === 1);
  for (const text of ['FREE', 'KEPT', 'MINE']) await w.send(text);
  const idOf = (text: string): string => queued(w).find((q) => q.text === text)?.id ?? '';
  w.d.s.conversations.edit(w.id, 'turns', (c) => void (c.queued = (c.queued ?? []).map((q) => (q.text === 'KEPT' ? { ...q, held: true } : q))));
  const cut = (turnId: string) => w.d.call('send_queued', { id: w.id, turnId, cut: true });
  assert.equal(await keyOf(cut('gone')), 'error.messageGone');
  assert.ok(!w.d.s.conversations.get(w.id)?.stopped, 'a message that already went out stops nothing');
  await cut(idOf('MINE'));
  assert.deepEqual([w.d.s.conversations.get(w.id)?.stopped, w.asked().flat().length], [true, 1], 'the stopped agent gets no more');
  assert.deepEqual(queued(w).map((q) => [q.text, q.held ?? false]), [['MINE', false], ['FREE', false], ['KEPT', true]]);
  w.agents[0]?.exit();
  await until('it is the next turn', () => w.asked()[1]?.length === 1);
  assert.ok(w.asked()[1]?.[0]?.includes('MINE'));
  assert.deepEqual(queued(w).map((q) => [q.text, q.held ?? false]), [['FREE', false], ['KEPT', true]]);
}, ['claude']));

test('with the message that was to go after a Stop removed, nothing sends the others: they wait for the person', both(async (w, desk) => {
  await w.send('Fix the login page');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => w.asked().flat().length === 1);
  for (const text of ['FREE', 'MINE']) await w.send(text);
  const mine = queued(w).find((q) => q.text === 'MINE')?.id ?? '';
  await w.d.call('send_queued', { id: w.id, turnId: mine, cut: true });
  await w.d.call('remove_queued', { id: w.id, turnId: mine });
  assert.deepEqual([w.d.s.conversations.get(w.id)?.sendAfterStop, queued(w).map((q) => [q.text, q.held])], [undefined, [['FREE', true]]]);
}, ['claude']));

const CODEX = ['codex'] as const;
const wire = async (w: World, at = 0): Promise<FakeServer> => {
  await until('a server starts', () => w.wires.length > at);
  return w.wires[at] as FakeServer;
};
const wordsOf = (line: Line): string => JSON.stringify(line['params'].input);

test('a Codex reply ends when its server dies before it took a second message in', both(async (w) => {
  void w.send('Fix the login page');
  const server = await wire(w);
  await greet(server);
  await openAs(server, 'thread');
  server.reply(await server.expect('turn/start'), { turn: { id: 'turn' } });
  server.emit(turnStarted('thread', 'turn'));
  await flush();
  await joining(w, 'AND THE FOOTER');
  await server.expect('turn/steer');
  server.close();
  await until('the reply ends', ended(w));
  assert.deepEqual([w.last().status, queued(w).map((q) => q.sending)], ['error', [undefined]]);
}, CODEX));

for (const resumed of [false, true]) {
  test(`Stop while ${resumed ? 'a saved' : 'a new'} Codex thread opens on a server that stays: the next message says what the thread was never told, and that it was stopped`, both(async (w, _desk, vendor) => {
    w.servers.trees = false;
    await w.d.s.conversations.appendSaved(w.id, said(vendor));
    if (resumed) w.d.s.conversations.edit(w.id, 'sessions', (c) => void (c.sessions = { codex: 'thread' }));
    void w.send('DELETE THE OLD FOLDER');
    const server = await wire(w);
    await greet(server);
    const opening = await server.expect(resumed ? 'thread/resume' : 'thread/start');
    await until('it was sent', () => (w.d.s.turns.current(w.id)?.sid ?? 0) > 0);
    await w.d.call('interrupt', { id: w.id });
    await until('the reply ends', ended(w));
    assert.equal(w.last().status, 'stopped');
    server.reply(opening, { thread: { id: 'thread', model: 'test' } });
    await flush();
    void w.send('what is the weather?');
    if (resumed) {
      // A goal of the saved thread must not go on by itself after the Stop: it is asked for before the thread opens again.
      server.reply(await server.expect('thread/unsubscribe'), { status: 'unsubscribed' });
      server.reply(await server.expect('thread/goal/get'), { goal: { status: 'active' } });
      const again = await server.expect('thread/resume');
      assert.equal(again['params'].config['features.goals'], false);
      server.reply(again, { thread: { id: 'thread', model: 'test' } });
    }
    const words = wordsOf(await server.expect('turn/start'));
    const count = (part: string): number => words.split(JSON.stringify(part).slice(1, -1)).length - 1;
    assert.deepEqual(['my name is Ana', 'DELETE THE OLD FOLDER', STOPPED_REQUEST, 'what is the weather?'].map(count), [resumed ? 0 : 1, 1, 1, 1], words);
  }, CODEX));
}

for (const [when, wait] of [['once the server ended', true], ['before the server ended', false]] as const) {
  test(`Stop while a Codex thread opens ends a server nobody else uses, and a message sent ${when} goes to a new one`, both(async (w, _desk, vendor) => {
    await w.d.s.conversations.appendSaved(w.id, said(vendor));
    void w.send('DELETE THE OLD FOLDER');
    const server = await wire(w);
    await greet(server);
    await server.expect('thread/start');
    await until('it was sent', () => (w.d.s.turns.current(w.id)?.sid ?? 0) > 0);
    await w.d.call('interrupt', { id: w.id });
    if (wait) {
      await until('the server ends', () => server.kills > 0);
      await settled();
    }
    void w.send('what is the weather?');
    const next = await wire(w, 1);
    await greet(next);
    await openAs(next, 'other');
    const words = wordsOf(await next.expect('turn/start'));
    for (const part of ['my name is Ana', 'DELETE THE OLD FOLDER', STOPPED_REQUEST, 'what is the weather?']) assert.ok(words.includes(JSON.stringify(part).slice(1, -1)), words);
    assert.equal(w.last().status, 'streaming');
  }, CODEX));
}

test('Stop on a Codex conversation at rest ends the server of another one at rest too, whose next message goes to a new server', both(async (w) => {
  const { d } = w;
  const other = d.s.conversations.create({ area: 'chat', choice: { vendor: 'codex', model: w.model } }).id;
  const ask = (id: string, text: string) => void keyOf(d.s.turns.send({ conversationId: id, area: 'chat', text, images: [], files: [], choice: { vendor: 'codex', model: w.model } } as never));
  let greeted = false;
  for (const [id, thread] of [[w.id, 'one'], [other, 'two']] as const) {
    ask(id, `hello ${thread}`);
    const server = await wire(w);
    if (!greeted) await greet(server);
    greeted = true;
    await openAs(server, thread);
    server.reply(await server.expect('turn/start'), { turn: { id: 'turn' } });
    server.emit(turnStarted(thread, 'turn'));
    server.emit(turnEnded(thread, 'turn'));
    await until('the reply ends', () => d.s.turns.current(id) === undefined);
  }
  await d.call('interrupt', { id: other });
  await until('the server ends', () => w.wires[0]!.kills > 0);
  await settled();
  ask(w.id, 'and now?');
  const next = await wire(w, 1);
  await greet(next);
  assert.equal((await openAs(next, 'one', 'thread/resume'))['params'].threadId, 'one');
  assert.ok(wordsOf(await next.expect('turn/start')).includes('and now?'));
}, CODEX));

/** The conversation goes on from the agent's own session. */
const known = async (w: World, vendor: Vendor): Promise<void> => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  w.d.s.conversations.edit(w.id, 'sessions', (c) => void (c.sessions = { [vendor]: SESSION }));
};
const answers = (w: World, at = w.agents.length - 1): void =>
  w.agents[at]?.say(
    { type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] },
    says('Fine.'),
    { type: 'result', subtype: 'success', is_error: false, result: 'Fine.', session_id: SESSION },
  );

test('a stricter level stopping a first start leaves no folder scan ahead of the next reply', async (t) => {
  await both(async (w) => {
    const first = held(w, 'settings');
    const sending = w.send('Write the report');
    await until('the start waits', first.reached);
    const folder = t.mock.method(w.d.s.conversations, 'folder');
    stopTurn(w.d.s, w.id);
    first.go();
    await sending;
    assert.ok(ended(w)());
    assert.equal(folder.mock.callCount(), 0);
  }, ['claude'])();
});

test('a start that never ends holds back nobody once it is stopped, and opens nothing later', both(async (w, desk) => {
  const first = held(w, 'settings');
  void w.send('WRITE THE REPORT');
  await until('the start waits', first.reached);
  await w.d.call('interrupt', { id: w.id });
  w.during.settings = async () => {};
  void w.send('in blue please');
  await until('the next one starts', () => w.agents.length === 1);
  desk.starts.at(-1)?.log(LOADED);
  await until('its agent is asked', () => w.asked().flat().length === 1);
  first.go();
  await settled();
  assert.deepEqual([w.agents.length, w.asked().flat().length], [1, 1]);
}));

test('a stopped request is still told after a command of the CLI went in between', both(async (w, desk, vendor) => {
  await known(w, vendor);
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  tools.go();
  await first;
  await w.send('/cost');
  desk.starts.at(-1)?.log(LOADED);
  await until('the command goes', () => w.asked().flat().length === 1);
  assert.ok(!w.asked().flat()[0]?.includes('REPORT'), 'a command goes alone');
  answers(w);
  await until('it ends', ended(w));
  await w.send('in blue please');
  await until('the message goes', () => w.asked().flat().length === 2);
  const words = w.asked().flat()[1] ?? '';
  assert.ok(words.includes('WRITE THE REPORT') && words.includes(STOPPED_REQUEST) && !words.includes('/cost'), words);
}));

test('a new session that was only given a command still hears all that came before', both(async (w, desk, vendor) => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  await w.send('/cost');
  desk.starts.at(-1)?.log(LOADED);
  await until('the command goes', () => w.asked().flat().length === 1);
  answers(w);
  await until('it ends', ended(w));
  await w.send('what is my name?');
  await until('the message goes', () => w.asked().flat().length === 2);
  assert.ok(w.asked().flat()[1]?.includes('my name is Ana'), 'it hears nothing of it');
}));

test('a request whose start failed is told to the agent that goes on, and not as one that was stopped', both(async (w, desk, vendor) => {
  await known(w, vendor);
  w.during.tools = async () => {
    throw new Fail('error.driverStopped');
  };
  assert.equal(await w.send('WRITE THE REPORT'), 'error.driverStopped');
  w.during.tools = async () => {};
  await w.send('in blue please');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => w.asked().flat().length === 1);
  const words = w.asked().flat()[0] ?? '';
  assert.ok(words.includes('WRITE THE REPORT') && !words.includes(STOPPED_REQUEST), words);
}));

test('a second message that was in the input of a process that died goes out with a note that it may have been read', both(async (w, desk) => {
  await w.send('Fix the login page');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => w.asked().flat().length === 1);
  w.agents[0]?.say(
    { type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] },
    says('On it.'),
  );
  await joining(w, 'AND THE FOOTER');
  await until('the line is written', () => w.asked().flat().length === 2);
  w.agents[0]?.exit();
  await until('the reply ends', ended(w));
  await w.d.call('send_queued', { id: w.id, turnId: queued(w)[0]?.id ?? '', cut: false });
  desk.starts.at(-1)?.log(LOADED);
  await until('another agent gets it', () => w.asked()[1]?.length === 1);
  assert.ok(w.asked()[1]?.[0]?.includes(MAYBE_READ), w.asked()[1]?.[0] ?? '');
  answers(w);
  await until('it ends', ended(w));
  await w.send('thanks');
  await until('the next goes', () => w.asked()[1]?.length === 2);
  assert.ok(!w.asked()[1]?.[1]?.includes(MAYBE_READ), 'said once');
}));

for (const waited of ['answers', 'fails'] as const) {
  test(`closing Faber while an agent starts cuts the reply without an error, so the next start offers to go on: what it waited for ${waited}`, both(async (w, _desk, vendor) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    let reached = false;
    w.during.settings = () => ((reached = true), promise);
    void w.send('WRITE THE REPORT');
    await until('the start waits', () => reached);
    const closed = w.d.engine.stop();
    if (waited === 'answers') resolve();
    else reject(new Fail('error.localModel.stopped'));
    await closed;
    await settled();
    assert.deepEqual([w.last().status, w.last().closed, w.last().error, w.agents.length], ['stopped', true, undefined, 0], vendor);
  }));
}

/** Numbers that look random and are the same at every run. */
const numbers = (seed: number) => (below: number): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % below;
};
const count = (text: string, part: string): number => text.split(part).length - 1;

test('two conversations stopped, cut, lowered and left idle at any moment mix no words, lose none and leave no reply at work', async () => {
  for (let seed = 1; seed <= 24; seed += 1) {
    await both(async (w) => {
      const { d } = w;
      const next = numbers(seed);
      const ids = [w.id, d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } }).id];
      const words = [0, 0];
      const sent: string[][] = [[], []];
      const log: string[] = [];
      /** How far each agent is: the lines it read, and whether it owes an end. */
      const at = new Map<number, { read: number; working: boolean; named: boolean }>();
      const lines = (n: number) => w.agents[n]?.written.filter((line) => line.type === 'user') ?? [];
      const step = (n: number, finish: boolean): void => {
        const [agent, own] = [w.agents[n], at.get(n) ?? { read: 0, working: false, named: false }];
        if (!agent || agent.killed) return;
        at.set(n, own);
        const session = `0f0f0f0f-1111-4222-8333-${String(n).padStart(12, '0')}`;
        const line = lines(n)[own.read];
        if (line) {
          if (!own.named) agent.say({ type: 'system', subtype: 'init', session_id: session, model: w.model, tools: [] });
          agent.say({ type: 'user', isReplay: true, session_id: session, message: line.message }, says('Fine.', session));
          Object.assign(own, { read: own.read + 1, working: true, named: true });
        }
        if (!finish || !own.working) return;
        own.working = false;
        agent.say({ type: 'result', subtype: 'success', is_error: false, result: 'Fine.', session_id: session });
      };
      const agentOf = (id: string): number => w.agents.findLastIndex((_, n) => (JSON.stringify(lines(n)).match(/\b[AB]\d+\b/g) ?? []).some((word) => word.startsWith(id === ids[0] ? 'A' : 'B')));
      for (let i = 0; i < 40; i += 1) {
        // Each begins with a message: an empty conversation is not kept.
        const which = i < 2 ? i : next(2);
        const id = ids[which] as string;
        const queue = d.s.conversations.get(id)?.queued ?? [];
        const doing = i < 2 ? 0 : next(12);
        log.push(`${which === 0 ? 'A' : 'B'}${doing}`);
        if (doing < 4) {
          const word = `say ${which === 0 ? 'A' : 'B'}${(words[which] = (words[which] ?? 0) + 1)} please`;
          // One that is refused, as when ten wait, is the person's to send again.
          void keyOf(d.s.turns.send({ conversationId: id, area: 'chat', text: word, images: [], files: [], choice: { vendor: 'claude' } } as never)).then((how) => void (how === 'ok' && sent[which]?.push(word)));
        } else if (doing < 7) step(agentOf(id), doing > 4);
        else if (doing === 7) await d.call('interrupt', { id });
        else if (doing === 8 && queue[0]) void keyOf(d.call('send_queued', { id, turnId: queue[next(queue.length)]?.id ?? '', cut: next(2) === 0 }));
        else if (doing === 9) w.agents[agentOf(id)]?.exit();
        else if (doing === 10) stopTurn(d.s, id);
        else if (doing === 11) d.clock.tick(130_000);
        if (next(3) > 0) await settled();
      }
      const busy = (): boolean => ids.some((id) => d.s.turns.current(id) !== undefined);
      for (let [i, until] = [0, Date.now() + 30_000]; Date.now() < until; i += 1) {
        // A start looks at the real disk, which is slow on a busy PC.
        await sleep(2);
        await settled();
        if (i > 3 && !busy()) break;
        w.agents.forEach((_, n) => step(n, true));
      }
      const story = `seed ${seed}: ${log.join(' ')}`;
      assert.ok(!busy(), `a reply stays at work, ${story}`);
      w.agents.forEach((_, n) => assert.ok(new Set(JSON.stringify(lines(n)).match(/\b[AB](?=\d+\b)/g)).size < 2, `words of the other conversation, ${story}`));
      for (const [which, id] of ids.entries()) {
        // One at rest may have left the memory.
        const c = await d.s.conversations.open(id);
        const kept = [...c.messages.filter((m) => m.role === 'user'), ...(c.queued ?? [])].map((m) => m.text);
        assert.deepEqual([kept.length - new Set(kept).size, (sent[which] ?? []).filter((word) => !kept.includes(word))], [0, []], `kept once each, ${story}`);
        const heard = w.asked().flat();
        for (const [n, m] of c.messages.entries()) {
          if (m.role !== 'user' || c.messages[n + 1]?.status !== 'done') continue;
          assert.ok(heard.some((line) => line.includes(m.text)), `${m.text} was answered and never asked, ${story}`);
          const own = heard.filter((line) => line.endsWith(`${m.text}"`) || line.includes(`${m.text}"}]`));
          assert.ok(own.filter((line) => count(line, MAYBE_READ) === 0).length < 2, `${m.text} was asked twice without a word, ${story}`);
        }
      }
    }, ['claude'])();
  }
});

test('Stop reaches the helper agents of a process that another one replaced', both(async (w) => {
  const interrupts = (at: number): number => w.agents[at]?.written.filter((line) => line.type === 'control_request' && line.request?.subtype === 'interrupt').length ?? 0;
  const begins = async (at: number): Promise<void> => {
    await until('the agent is asked', () => w.asked()[at]?.length === 1);
    w.agents[at]?.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] });
  };
  await w.send('Look at every page');
  await begins(0);
  w.agents[0]?.say({ type: 'system', subtype: 'task_started', task_id: 'one', tool_use_id: 'call', task_type: 'local_agent', description: 'Pages', session_id: SESSION });
  w.agents[0]?.say(says('They are at work.'));
  w.agents[0]?.say({ type: 'result', subtype: 'success', is_error: false, session_id: SESSION, result: 'They are at work.', usage: { input_tokens: 1, output_tokens: 1 } });
  await until('the reply ends', ended(w));
  assert.equal(w.d.s.sessions.background(w.id)?.agents, 1);
  // Another effort, another model or another setting: the next message goes to a new process.
  w.settings.now = { changed: true };
  await w.send('And the footer?');
  await begins(1);
  await w.d.call('interrupt', { id: w.id });
  await settled();
  assert.deepEqual([interrupts(0), interrupts(1)], [1, 1]);
}, ['claude']));
