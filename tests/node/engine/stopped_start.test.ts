// Stop, a new level and the end of the server while a session starts or is summed up, for the person's own account and for a
// model of this PC.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STOPPED_REQUEST } from '../../../src/core/handover.ts';
import { type Compaction, contextOf } from '../../../src/engine/compact.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';
import { until } from './support/local_desk.ts';
import { both, held, LOADED, said } from './support/start_world.ts';

test('a message stopped while its agent starts reaches the next one, with all that came before', both(async (w, desk, vendor) => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  tools.go();
  assert.equal(await first, 'ok', `${vendor}: a stopped message is no error`);
  assert.deepEqual([w.last().status, w.agents.length, w.d.s.sessions.live(w.id)], ['stopped', 0, undefined], `${vendor}: nothing opens for nobody`);
  assert.equal(await w.send('in blue please'), 'ok');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => (w.asked().at(-1)?.length ?? 0) > 0);
  const [question = '', ...more] = w.asked().flat();
  assert.deepEqual([more, ['my name is Ana', 'WRITE THE REPORT', STOPPED_REQUEST, 'in blue please'].map((words) => question.split(words).length - 1)], [[], [1, 1, 1, 1]], `${vendor}: ${question}`);
}));

test('an agent that goes on from its own session hears what was stopped before it reached it, once', both(async (w, desk, vendor) => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  w.d.s.conversations.edit(w.id, 'sessions', (c) => void (c.sessions = { [vendor]: '0f0f0f0f-1111-4222-8333-444444444444' }));
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  tools.go();
  await first;
  await w.send('in blue please');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => w.asked().flat().length === 1);
  const [question = ''] = w.asked().flat();
  assert.ok(w.launcher.starts[0]?.args.some((arg) => arg.includes('0f0f0f0f')), 'it goes on');
  assert.deepEqual(['Ana', 'WRITE THE REPORT', 'in blue please'].map((words) => question.includes(words)), [false, true, true], `${vendor}: ${question}`);
  // Stopped after it was asked: it knows that one.
  await w.d.call('interrupt', { id: w.id });
  w.agents[0]?.say({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: '0f0f0f0f-1111-4222-8333-444444444444' });
  await until('the turn ends', () => w.d.s.turns.current(w.id) === undefined);
  await w.send('and short');
  await until('the agent is asked again', () => w.asked().flat().length === 2);
  assert.ok(!/REPORT|in blue/.test(w.asked().flat()[1] ?? ''), 'it is told twice');
}));

test('Stop before the server is asked for starts none, and gives nobody else’s model back', both(async (w, desk) => {
  const settings = held(w, 'settings');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', settings.reached);
  await w.d.call('interrupt', { id: w.id });
  settings.go();
  await first;
  await settled();
  assert.deepEqual([desk.starts.length, w.agents.length], [0, 0]);
}, ['local']));

test('the other model takes the server after a Stop: the stopped message ends without an error', both(async (w, desk) => {
  const second = desk.model('second');
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  await desk.port.serve('other', second.id);
  tools.go();
  assert.deepEqual([await first, w.last().status, w.last().error], ['ok', 'stopped', undefined]);
}, ['local']));

test('settings that change at every look end the start with an error instead of going round for ever', both(async (w) => {
  let n = 0;
  w.during.settings = async () => void (w.settings.now = { replyStyleText: String((n += 1)) });
  assert.equal(await w.send('hello'), 'error.driverStopped');
  assert.ok(n < 20 && w.agents.length === 0, String(n));
  assert.equal(w.last().status, 'error');
}));

test('the server dies while a conversation is summed up: the next step and the waiting message still go out', async () => {
  for (const byAgent of [true, false]) {
    await both(async (w, desk) => {
      await w.send('Fix the login page');
      desk.starts[0]?.log(LOADED);
      await until('the agent is asked', () => w.asked().flat().length === 1);
      const [agent] = w.agents;
      agent?.say({ type: 'system', subtype: 'init', session_id: '0f0f0f0f-1111-4222-8333-444444444444', model: w.model, tools: [] });
      const context = contextOf(w.d.s) as Compaction;
      if (byAgent) assert.ok(context.plan(w.id, 'GO ON WITH THE FOOTER').ok);
      agent?.say({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: '0f0f0f0f-1111-4222-8333-444444444444' });
      await until('the turn ends', () => w.d.s.turns.current(w.id) === undefined);
      if (!byAgent) await w.d.call('compact_now', { id: w.id });
      assert.equal(w.d.s.conversations.get(w.id)?.compacting, true);
      await w.send('ALSO THE SIDEBAR');
      assert.equal(w.d.s.conversations.get(w.id)?.queued?.length, 1);
      desk.starts[0]?.dies();
      await until('another server starts for what waited', () => desk.starts.length === 2);
      desk.starts[1]?.log(LOADED);
      await until('the message goes out', () => w.asked()[1]?.length === 1);
      assert.ok(w.asked()[1]?.[0]?.includes('ALSO THE SIDEBAR'));
      const queued = w.d.s.conversations.get(w.id)?.queued ?? [];
      assert.deepEqual(queued.map((q) => q.text.includes('GO ON WITH THE FOOTER')), byAgent ? [true] : [], 'its own next step waits behind it');
    }, ['local'])();
  }
});

test('a start still under way when Faber closes starts no server after it', both(async (w, desk) => {
  const settings = held(w, 'settings');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', settings.reached);
  await desk.port.stop();
  settings.go();
  assert.equal(await first, 'error.localModel.stopped');
  assert.equal(desk.starts.length, 0);
}, ['local']));

test('a message whose session went between its start and the sending goes to a new one, once; a second time the reply says so', async () => {
  const d = await openDesk({ folder: temporaryFolder('stopped-start') });
  const start = d.s.sessions.start;
  let lost = 1;
  Object.assign(d.s.sessions, { start: async (...asked: Parameters<typeof start>) => {
    const started = await start(...asked);
    if (lost-- > 0) d.live.delete(asked[0]);
    return started;
  } });
  const sent = (): number => d.commands.filter(({ command }) => command.kind === 'send').length;
  const { id } = await d.working();
  assert.deepEqual([sent(), d.commands.at(-1)?.sid, d.lastOf(id).status], [1, 2, 'streaming']);
  d.done(id);
  d.live.clear();
  lost = 2;
  await d.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' }).catch(() => {});
  await until('the reply ends', () => d.s.turns.current(id) === undefined);
  assert.deepEqual([sent(), d.lastOf(id).status, d.lastOf(id).error], [1, 'error', 'error.driverStopped']);
});

test('Stop frees at once a conversation whose compaction still waits for its process, which may never come', both(async (w, _, vendor) => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  let hung = false;
  w.during.settings = async () => {
    if (hung) return;
    hung = true;
    await new Promise(() => {});
  };
  void w.d.call('compact_now', { id: w.id });
  await until('the start hangs', () => hung);
  assert.equal(w.d.s.conversations.get(w.id)?.compacting, true);
  await w.d.call('interrupt', { id: w.id });
  assert.notEqual(w.d.s.conversations.get(w.id)?.compacting, true);
  assert.equal(await w.send('in blue please'), 'ok');
  await until('the agent is asked', () => w.asked().flat().length === 1);
  assert.match(w.asked().flat()[0] ?? '', /in blue please/);
}, ['claude']));
