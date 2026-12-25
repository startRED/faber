// A reply that ends at a bad moment: its process goes with a line unread, or its question never leaves the driver.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STOPPED_REQUEST } from '../../../src/core/handover.ts';
import { stopTurn } from '../../../src/engine/approvals/stop.ts';
import type { FakeServer, Message as Line } from '../drivers/codex-wire.ts';
import { flush, greet, openAs, turnStarted } from '../drivers/codex-wire.ts';
import { until } from './support/local_desk.ts';
import { both, LOADED, said, type World } from './support/start_world.ts';

const SESSION = '0f0f0f0f-1111-4222-8333-444444444444';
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
  test(`Stop while ${resumed ? 'a saved' : 'a new'} Codex thread opens: the next message says what the thread was never told, and that it was stopped`, both(async (w, _desk, vendor) => {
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
    const words = wordsOf(await server.expect('turn/start'));
    const count = (part: string): number => words.split(JSON.stringify(part).slice(1, -1)).length - 1;
    assert.deepEqual(['my name is Ana', 'DELETE THE OLD FOLDER', STOPPED_REQUEST, 'what is the weather?'].map(count), [resumed ? 0 : 1, 1, 1, 1], words);
  }, CODEX));
}
