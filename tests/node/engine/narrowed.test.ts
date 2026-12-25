// Nothing begins by itself with more than the person allows now. Every setting that narrows is changed while the session of an
// earlier answer rests, and then each way a turn may begin with nobody there is tried: the CLI's own (a goal of Codex, a
// command Claude Code left running) and what Faber sends. The real conversations, turns, sessions and drivers, over pipes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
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
  'the project rests': { make: (w) => project(w, { paused: true }) },
};
const KEEPS: Readonly<Record<string, Change>> = {
  'nothing changed': { make: () => {} },
  'a looser level': { before: (w) => settings(w, { permissions: 'ask' }), make: (w, id) => w.d.call('set_access', { id, level: 'dontAsk' } as never) },
  'more of the web': { before: (w) => settings(w, { webSearch: 'off' }), make: (w) => picks(w, { webSearch: 'live' }) },
  'how it writes': { make: (w) => picks(w, { showAssumptions: true }) },
};

/** A project's conversation whose first answer ended, with its session open. */
const rested = async (w: World, vendor: Vendor, change: Change) => {
  await change.before?.(w);
  const { d } = w;
  Object.assign(d.s.routing, { snap: () => snap({ billing: 'subscription' }) });
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor, model: w.model } });
  const send = (text: string) => keyOf(d.s.turns.send({ conversationId: id, area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor, model: w.model } } as never));
  void send('Build it');
  if (vendor === 'codex') {
    await until('the server starts', () => w.wires.length === 1);
    const server = w.wires[0]!;
    await greet(server);
    await openAs(server, 'thread');
    server.reply(await server.expect('turn/start'), { turn: { id: 'one' } });
    server.emit(turnStarted('thread', 'one'));
    server.emit(turnEnded('thread', 'one'));
  } else {
    await until('the agent is asked', () => w.asked().flat().length === 1);
    w.agents[0]?.say({ type: 'system', subtype: 'init', session_id: SESSION, model: w.model, tools: [] }, begins, result);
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
