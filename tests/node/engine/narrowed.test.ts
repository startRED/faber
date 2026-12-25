// Nothing begins by itself with more than the person allows now. Every setting that narrows is changed while the session of an
// earlier answer rests, and then each way a turn may begin with nobody there is tried: the CLI's own (a goal of Codex, a
// command Claude Code left running) and what Faber sends. The real conversations, turns, sessions and drivers, over pipes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import type { WithTakenBack } from '../../../src/engine/sessions.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { flush, greet, openAs, turnEnded, turnStarted } from '../drivers/codex-wire.ts';
import { keyOf, settled } from './support/desk.ts';
import { until } from './support/local_desk.ts';
import { both, LOADED, type World } from './support/start_world.ts';

const SESSION = '0f0f0f0f-1111-4222-8333-444444444444';
const begins = { type: 'stream_event', parent_tool_use_id: null, session_id: SESSION, event: { type: 'message_start', message: { id: 'm', role: 'assistant', content: [] } } };
const result = { type: 'result', subtype: 'success', is_error: false, session_id: SESSION, result: 'Done.', total_cost_usd: 0.01, usage: { input_tokens: 1, output_tokens: 1 } };
const settings = (w: World, change: object) => w.d.s.store.settings.change((now) => ({ ...now, ...change }));
/** The person changes a setting: it is saved, and everybody hears of it. */
const picks = async (w: World, change: object): Promise<void> => {
  const before = w.d.s.store.settings.now();
  await settings(w, change);
  w.d.s.news.say('settings', { before, after: w.d.s.store.settings.now(), picked: [] } as never);
};
const takenBack = (w: World) => w.d.s.sessions as unknown as WithTakenBack;
/** Its session was given this tool server. */
const given = (w: World, id: string, name: string): void => {
  const live = w.d.s.sessions.live(id);
  Object.assign(live as object, { given: [...(live?.given ?? []), { kind: 'server', name }] });
};
/** `paths`: what is read from now on. One that cannot be read says so only once the save is over. */
const forbids = (w: World, paths: () => Promise<string[]>): Promise<void> => {
  const projects = w.d.s.projects as { over?: boolean };
  Object.assign(projects, { changing: async () => () => void (projects.over = true), neverTouch: () => (projects.over ? paths() : Promise.resolve([])) });
  return takenBack(w).neverTouch('p', async () => {});
};
const project = (w: World, change: object) => w.d.s.store.projects.change((all) => all.map((p) => ({ ...p, ...change })));

interface Change {
  /** What stands before it, while the first answer is given. */
  readonly before?: (w: World) => unknown;
  readonly make: (w: World, id: string) => unknown;
}
const NARROWS: Readonly<Record<string, Change>> = {
  'the level of the conversation': { make: (w, id) => w.d.call('set_access', { id, level: 'ask' } as never) },
  'the default level': { make: (w) => picks(w, { permissions: 'ask' }) },
  'publishing asks first': { make: (w) => project(w, { limits: { requirePublishApproval: true } }) },
  'the web is off': { make: (w) => picks(w, { webSearch: 'off' }) },
  'the web is read from its copy': { make: (w) => picks(w, { webSearch: 'cached' }) },
  'the hooks of the person are off': { before: (w) => settings(w, { permissions: 'ask', userHooks: true }), make: (w) => picks(w, { userHooks: false }) },
  'a tool server of the project is off': { make: (w, id) => (given(w, id, 'files'), takenBack(w).serverGone('files', 'p')) },
  'a tool server is gone': { make: (w, id) => (given(w, id, 'files'), takenBack(w).serverGone('files')) },
  'one more path nobody may touch': { before: (w) => void (w.settings.now = { protected: ['F:/one'] }), make: (w) => forbids(w, async () => ['F:/one', 'F:/two']) },
  'what nobody may touch cannot be read': { make: (w) => forbids(w, async () => Promise.reject(new Error('damaged'))) },
  'the project rests': { make: (w) => project(w, { paused: true }) },
};
const KEEPS: Readonly<Record<string, Change>> = {
  'nothing changed': { make: () => {} },
  'a looser level': { before: (w) => settings(w, { permissions: 'ask' }), make: (w, id) => w.d.call('set_access', { id, level: 'dontAsk' } as never) },
  'a looser level, where their hooks always run': { before: (w) => settings(w, { permissions: 'ask', userHooks: true }), make: (w, id) => w.d.call('set_access', { id, level: 'dontAsk' } as never) },
  'more of the web': { before: (w) => ((w.settings.now = { web: 'off' }), settings(w, { webSearch: 'off' })), make: (w) => picks(w, { webSearch: 'live' }) },
  'how it writes': { make: (w) => picks(w, { showAssumptions: true }) },
  'another tool server is off': { make: (w, id) => (given(w, id, 'files'), takenBack(w).serverGone('mail'), takenBack(w).serverGone('files', 'other')) },
  'fewer paths nobody may touch': { before: (w) => void (w.settings.now = { protected: ['F:/one', 'F:/two'] }), make: (w) => forbids(w, async () => ['F:/one']) },
  'the paths of another project': { make: (w) => (Object.assign(w.d.s.projects, { neverTouch: async () => ['F:/two'] }), takenBack(w).neverTouch('other', async () => {})) },
};

/** A project's conversation whose first answer ended, with its session open. */
const rested = async (w: World, vendor: Vendor, change: Change, command = false) => {
  await change.before?.(w);
  const { d } = w;
  Object.assign(d.s.routing, { snap: () => snap({ billing: 'subscription' }) });
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor, model: w.model } });
  const send = (text: string) => keyOf(d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor, model: w.model } } as never));
  void send('Build it');
  if (vendor === 'codex') {
    await until('the server starts', () => w.wires.length === 1);
    const server = w.wires[0]!;
    await greet(server, 'faber/0.166.0');
    await openAs(server, 'thread');
    server.reply(await server.expect('turn/start'), { turn: { id: 'one' } });
    server.emit(turnStarted('thread', 'one'));
    server.emit(turnEnded('thread', 'one'));
  } else {
    await until('the agent is asked', () => w.asked().flat().length === 1);
    w.agents[0]?.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] }, begins, ...(command ? [{ type: 'system', subtype: 'task_started', task_type: 'local_bash', task_id: 'server', session_id: SESSION }] : []), result);
  }
  await until('the reply ends', () => d.s.turns.current(id) === undefined && d.lastOf(id).status !== 'streaming');
  await change.make(w, id);
  await flush();
  await settled();
  return { id, count: () => d.s.conversations.get(id)?.messages.length ?? 0, sid: d.s.sessions.live(id)?.sid };
};
/** The CLI goes on by itself, or says nothing where its process was closed. */
const goesOn = async (w: World, vendor: Vendor): Promise<void> => {
  if (vendor === 'codex') w.wires[0]!.emit(turnStarted('thread', 'two'));
  else w.agents[0]?.say(begins);
  await flush();
  await settled();
};

for (const vendor of ['claude', 'codex'] as const) {
  for (const [name, change] of Object.entries(NARROWS)) {
    test(`${vendor} begins no turn by itself in a session wider than the person allows now: ${name}`, both(async (w) => {
      const { id, count } = await rested(w, vendor, change);
      const before = count();
      await goesOn(w, vendor);
      assert.deepEqual([w.d.s.turns.current(id), count() - before], [undefined, 0], 'it works on with what was taken away');
    }, [vendor]));
  }
  for (const [name, change] of Object.entries(KEEPS)) {
    test(`${vendor} goes on by itself where nothing was taken away: ${name}`, both(async (w) => {
      const { id, count } = await rested(w, vendor, change);
      const before = count();
      await goesOn(w, vendor);
      assert.deepEqual([w.d.s.turns.current(id) !== undefined, count() - before], [true, 2]);
    }, [vendor]));
  }
}

for (const [name, change] of Object.entries(NARROWS)) {
  test(`a session a command keeps open begins no turn either, and goes once Faber tells how the command ended: ${name}`, both(async (w) => {
    const { id, count, sid } = await rested(w, 'claude', change, true);
    assert.equal(w.d.s.sessions.live(id)?.sid, sid, 'its command runs on');
    const before = count();
    await goesOn(w, 'claude');
    assert.deepEqual([w.d.s.turns.current(id), count() - before], [undefined, 0]);
    assert.equal(w.agents[0]?.written.at(-1)?.request?.subtype, 'interrupt');
    w.agents[0]?.say({ type: 'system', subtype: 'task_notification', task_id: 'server', status: 'completed', session_id: SESSION }, { ...result, subtype: 'error_during_execution', is_error: true });
    await until('the one that was cut is over', () => !w.d.s.turns.busy(id));
    w.d.clock.tick(120_000);
    await until('its process goes', () => w.agents[0]?.killed === true);
    assert.notEqual(w.d.s.sessions.live(id)?.sid, sid);
  }, ['claude']));
}

test('while the rules of the project are read no turn begins by itself, and one may once they are the same', both(async (w) => {
  const { id } = await rested(w, 'claude', KEEPS['nothing changed']!);
  const read = Promise.withResolvers<string[]>();
  let asked = 0;
  // Two changes: the look after the first takes longer than all of the second.
  const paths = () => ((asked += 1) === 1 ? read.promise : Promise.resolve([]));
  const looked = [forbids(w, paths), forbids(w, paths)];
  await looked[1];
  await goesOn(w, 'claude');
  assert.equal(w.d.s.turns.current(id), undefined);
  read.resolve([]);
  await looked[0];
}, ['claude']));

test('a goal that goes on while the notes are being read is cut once, also when nothing was taken back', both(async (w) => {
  const { id } = await rested(w, 'codex', KEEPS['nothing changed']!);
  const read = Promise.withResolvers<string[]>();
  const taking = forbids(w, () => read.promise);
  await flush();
  const server = w.wires[0]!;
  server.emit(turnStarted('thread', 'two'));
  server.reply(await server.expect('turn/interrupt'), {});
  read.resolve([]);
  await taking;
  server.emit(turnEnded('thread', 'two', 'interrupted'));
  await until('it is let go of', () => w.d.s.sessions.live(id) === undefined);
}, ['codex']));

for (const [name, waits] of Object.entries({
  'Keep going waits for its next turn': (w: World, id: string): void => void w.d.s.conversations.edit(id, 'waits', (c) => void (c.keepGoing = { since: 1, work: 1, idle: 0, failed: 0, switches: 0, answered: 0 } as never)),
  'its helpers work': (w: World, id: string): void => void w.d.around.helpers.set(id, ['helper']),
})) {
  test(`a Codex goal cut for its wider level is let go of also while ${name}`, both(async (w) => {
    const { id } = await rested(w, 'codex', NARROWS['the level of the conversation']!);
    waits(w, id);
    const server = w.wires[0]!;
    server.emit(turnStarted('thread', 'two'));
    server.reply(await server.expect('turn/interrupt'), {});
    assert.notEqual(w.d.s.sessions.live(id), undefined, 'not before it is over');
    server.emit(turnEnded('thread', 'two', 'interrupted'));
    await until('it is let go of', () => w.d.s.sessions.live(id) === undefined);
  }, ['codex']));
}

test('a message typed after something was taken back waits for a turn of its own, in a session without it', async () => {
  for (const [joins, paths] of [[true, []], [false, ['F:/two']], [false, undefined]] as const) {
    for (const now of [false, true]) {
      await both(async (w) => {
        const { d } = w;
        Object.assign(d.s.routing, { snap: () => snap({ billing: 'subscription' }) });
        const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude', model: w.model } });
        const type = (text: string) => keyOf(d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude', model: w.model } } as never));
        void type('Build it');
        await until('the agent is asked', () => w.asked().flat().length === 1);
        const agent = w.agents[0]!;
        agent.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] }, begins, { type: 'assistant', session_id: SESSION, message: { id: 'm', content: [{ type: 'tool_use', id: 'step', name: 'Read', input: { file_path: 'a.txt' } }] } });
        await until('it works', () => d.s.turns.current(id) !== undefined);
        // Without an answer yet it counts as taken back too.
        const answer = Promise.withResolvers<string[]>();
        const taking = forbids(w, () => (paths ? Promise.resolve([...paths]) : answer.promise));
        if (paths) await taking;
        await type('Now do the other thing');
        const turnId = d.s.conversations.get(id)?.queued?.[0]?.id as string;
        if (now) await d.call('send_queued', { id, turnId, cut: false });
        agent.say({ type: 'user', session_id: SESSION, message: { content: [{ type: 'tool_result', tool_use_id: 'step', content: 'words' }] } });
        await settled();
        assert.equal(w.asked()[0]?.length, joins ? 2 : 1, JSON.stringify({ paths, now }));
        if (joins) return;
        answer.resolve(['F:/two']);
        await taking;
        agent.say(result);
        await until('it goes to another one', () => w.asked()[1]?.length === 1);
        assert.match(w.asked()[1]?.[0] ?? '', /Now do the other thing/);
        assert.equal(w.asked()[0]?.length, 1);
      }, ['claude'])();
    }
  }
});

for (const when of ['only its helpers are left at work', 'a step ends meanwhile', 'the person sends it now, in the middle of a step', 'it was on its way'] as const) {
  for (const more of [false, true]) {
    test(`a message typed while the notes are looked at ${more ? 'waits for a turn of its own when a path was added' : 'goes into the turn once nothing was taken back'}: ${when}`, both(async (w) => {
      const { d } = w;
      Object.assign(d.s.routing, { snap: () => snap({ billing: 'subscription' }) });
      const choice = { vendor: 'claude', model: w.model } as const;
      const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice });
      const type = (text: string) => keyOf(d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice } as never));
      void type('Build it');
      await until('the agent is asked', () => w.asked().flat().length === 1);
      const agent = w.agents[0]!;
      const step = (name: string, more: object) => ({ type: 'assistant', session_id: SESSION, message: { id: 'm', content: [{ type: 'tool_use', id: 'step', name, input: more }] } });
      const ended = { type: 'user', session_id: SESSION, message: { content: [{ type: 'tool_result', tool_use_id: 'step', content: 'words' }] } };
      agent.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] }, begins);
      const helpers = when === 'only its helpers are left at work';
      agent.say(...(helpers ? [{ type: 'system', subtype: 'task_started', task_id: 'one', run_id: 'one', tool_use_id: 'call', task_type: 'local_agent', is_backgrounded: true, description: 'Pages', session_id: SESSION }, { ...begins, event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } }, result] : [step('Read', { file_path: 'a.txt' })]));
      await until('it works', () => d.s.turns.current(id) !== undefined);
      await settled();
      assert.notEqual(d.s.turns.current(id), undefined, 'its turn is not over');
      const saved = Promise.withResolvers<void>();
      const onItsWay = when === 'it was on its way';
      if (onItsWay) Object.assign(d.s.changes, { steer: () => saved.promise });
      const read = Promise.withResolvers<string[]>();
      const press = async () => d.call('send_queued', { id, turnId: d.s.conversations.get(id)?.queued?.[0]?.id as string, cut: false });
      if (onItsWay) {
        await type('Now do the other thing');
        await press();
      }
      const taking = forbids(w, () => read.promise);
      if (!onItsWay) await type('Now do the other thing');
      if (when === 'a step ends meanwhile') agent.say(ended);
      if (when === 'the person sends it now, in the middle of a step') await press();
      saved.resolve();
      await settled();
      assert.equal(w.asked()[0]?.length, 1, 'not while nobody knows');
      Object.assign(d.s.changes, { steer: undefined });
      read.resolve(more ? ['F:/two'] : []);
      await taking;
      await settled();
      assert.equal(w.asked()[0]?.length, more ? 1 : 2);
      assert.equal(d.s.conversations.get(id)?.queued?.some((q) => !q.sending) ?? false, more);
    }, ['claude']));
  }
}

for (const [name, change] of Object.entries({
  'the person stops the turn': (w: World, id: string) => w.d.call('interrupt', { id }),
  'the person has it wait for the end': (w: World, id: string) => w.d.call('time_queued', { id, turnId: w.d.s.conversations.get(id)?.queued?.[0]?.id as string, after: true } as never),
})) {
  test(`a message sent now while the notes are looked at stays out of the turn when, before the look ends, ${name}`, both(async (w) => {
    const { d } = w;
    Object.assign(d.s.routing, { snap: () => snap({ billing: 'subscription' }) });
    const choice = { vendor: 'claude', model: w.model } as const;
    const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice });
    const type = (text: string) => keyOf(d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice } as never));
    void type('Build it');
    await until('the agent is asked', () => w.asked().flat().length === 1);
    w.agents[0]?.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] }, begins, { type: 'assistant', session_id: SESSION, message: { id: 'm', content: [{ type: 'tool_use', id: 'step', name: 'Read', input: { file_path: 'a.txt' } }] } });
    await until('it works', () => d.s.turns.current(id) !== undefined);
    await settled();
    const read = Promise.withResolvers<string[]>();
    const taking = forbids(w, () => read.promise);
    await type('Now do the other thing');
    await d.call('send_queued', { id, turnId: d.s.conversations.get(id)?.queued?.[0]?.id as string, cut: false });
    await change(w, id);
    read.resolve([]);
    await taking;
    await settled();
    assert.equal(w.asked()[0]?.length, 1);
    assert.equal(d.s.conversations.get(id)?.queued?.length, 1, 'it still waits');
  }, ['claude']));
}

for (const shared of [false, true]) {
  test(`a Codex goal cut for its wider level costs that once: ${shared ? 'its thread is let go of while the server works for another chat' : 'its server ends'}`, both(async (w) => {
    const { id } = await rested(w, 'codex', NARROWS['the level of the conversation']!);
    const { d } = w;
    const server = w.wires[0]!;
    if (shared) {
      const other = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'codex', model: w.model } }).id;
      void keyOf(d.s.turns.send({ conversationId: other, area: 'project', projectId: 'p', text: 'Test it', images: [], files: [], choice: { vendor: 'codex', model: w.model } } as never));
      await openAs(server, 'other');
      server.reply(await server.expect('turn/start'), { turn: { id: 'long' } });
      server.emit(turnStarted('other', 'long'));
      await until('the other one works', () => d.s.turns.current(other) !== undefined);
    }
    server.emit(turnStarted('thread', 'two'));
    server.reply(await server.expect('turn/interrupt'), {});
    server.emit(turnEnded('thread', 'two', 'interrupted'));
    await until('it is let go of', () => d.s.sessions.live(id) === undefined);
    if (!shared) return until('its server ends', () => server.kills > 0);
    assert.deepEqual((await server.expect('thread/unsubscribe'))['params'], { threadId: 'thread' });
    assert.equal(server.kills, 0);
  }, ['codex']));
}

for (const [name, change] of Object.entries({ ...NARROWS, 'a file nobody may touch': { make: (w: World) => void (w.settings.now = { protected: ['F:/secret'] }) } })) {
  test(`what Faber sends by itself goes to no session wider than the person allows now: ${name}`, both(async (w, desk) => {
    const { id, sid } = await rested(w, 'claude', change);
    void w.d.s.turns.sendByItself(id, 'Look again.', { why: 'wake.schedule' }).catch(() => {});
    await settled();
    desk.starts.at(-1)?.log(LOADED);
    if (name === 'the project rests') {
      await settled();
      return assert.equal(w.asked().flat().length, 1, 'nothing goes');
    }
    await until('it goes', () => w.asked().flat().length === 2);
    assert.deepEqual([w.asked()[0]?.length, w.d.s.sessions.live(id)?.sid !== sid], [1, true]);
  }, ['claude']));
}
