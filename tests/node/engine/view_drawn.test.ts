// What the agent hears of its drawing: what the person's screen saw of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { viewTools } from '../../../src/engine/turns/views.ts';

const world = () => {
  let timers: { ms: number; then: () => void }[] = [];
  const clock = { after: (ms: number, then: () => void) => { const timer = { ms, then }; timers.push(timer); return () => { timers = timers.filter((each) => each !== timer); }; } };
  const { tools, handlers } = viewTools({ clock, conversations: { get: () => ({ id: 'c', area: 'project', messages: [] }) } } as never);
  return {
    draw: (input: object) => {
      const said: { ok: boolean; text: string }[] = [];
      void tools.ShowView!({ conversation: 'c' } as never, { id: 'call', input } as never, (ok, text) => void said.push({ ok, text }));
      return said;
    },
    screen: (trouble: string[] | null, call = 'call') => handlers.view_drawn!({ id: 'c', call, trouble } as never, {} as never),
    waits: () => timers.map((timer) => timer.ms),
    /** The oldest timer, taken out to fire by hand. */
    expire: () => timers.shift()!.then,
    pass: () => { for (const timer of timers.splice(0)) timer.then(); },
  };
};
const settle = () => new Promise((done) => setImmediate(done));
const HTML = { id: 'chart', title: 'Chart', html: '<svg/>' };

test('the agent hears that the person sees its drawing, or what came out wrong', async () => {
  const good = world();
  const said = good.draw(HTML);
  await settle();
  assert.deepEqual(said, [], 'it waits for the screen');
  await good.screen(null);
  assert.deepEqual(good.waits(), [4000], 'a drawing that started gets longer');
  await good.screen([], 'another');
  assert.deepEqual(said, []);
  await good.screen([]);
  await settle();
  assert.deepEqual(said, [{ ok: true, text: 'The person sees view chart.' }]);
  assert.deepEqual(good.waits(), []);

  const bad = world();
  const told = bad.draw(HTML);
  await bad.screen(['script error: x\n\nis null', ...Array(9).fill('y')]);
  await settle();
  assert.match(told[0]!.text, /came out wrong: script error: x is null; y; y; y; y\. Fix it now/);
});

test('with nobody looking the agent goes on, and it never hears that somebody saw it', async () => {
  const w = world();
  const said = w.draw(HTML);
  assert.deepEqual(w.waits(), [700]);
  w.pass();
  await settle();
  assert.equal(said[0]!.ok, true);
  assert.match(said[0]!.text, /not on the person's screen yet/);
  await w.screen(['late']);
  assert.equal(said.length, 1);
});

test('a wait a stopped reply left behind never ends the one of a later call with its number', async () => {
  const w = world();
  w.draw(HTML);
  const late = w.expire();
  const said = w.draw(HTML);
  late();
  await w.screen([]);
  await settle();
  assert.deepEqual(said, [{ ok: true, text: 'The person sees view chart.' }]);
});

test('a refused call, a removed view and a fact of Faber answer at once', async () => {
  for (const [input, ok] of [[{ id: 'x' }, false], [{ id: 'team', title: 'Team', source: 'team' }, true]] as const) {
    const w = world();
    const said = w.draw(input);
    await settle();
    assert.equal(said[0]?.ok, ok);
    assert.deepEqual(w.waits(), []);
  }
});
