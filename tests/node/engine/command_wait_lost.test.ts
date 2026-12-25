// The process that ran a command the reply waits for dies, is replaced or is reported gone late: the wait must not end
// early, not be handed to the person, and not be ended by what belongs to an earlier one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionFrom } from '../../../src/contract/driver.ts';
import { COMMAND_LIMIT } from '../../../src/engine/command_wait.ts';
import { COMMAND_GRACE } from '../../../src/engine/waits/next.ts';
import type { Vendor, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('command-wait-lost');
let desks = 0;
const quiet = sessionFrom(() => {});
const LEFT = { recap: 'So far.', done: false, outcome: 'needsYou', summary: { did: 'd', result: 'r', notDone: 'The review of the render.', verified: 'v' } } as unknown as WrapUp;
const start = (d: Desk, id: string, sid: number, vendor: Vendor, call: string) =>
  d.background.heard(id, sid, vendor, quiet, { kind: 'start', id: call, command: 'hyperframes render .', stoppable: true, turnEnded: false });
const end = (d: Desk, id: string, more: { wrapUp?: WrapUp } = {}) => {
  d.says(id, { type: 'text', text: 'It runs now.' });
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void Object.assign(m, more));
  d.done(id);
};
const pass = async (d: Desk, secs: number) => {
  d.clock.tick(secs * 1000);
  await settled();
};
const waits = (d: Desk, id: string) => d.s.waits.waitingCommand(id);
const wakes = (d: Desk, id: string, why: string) => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.wake?.why === why).length;
const waiting = async (vendor: Vendor = 'claude') => {
  const d = await openDesk({ folder: `${root}/${(desks += 1)}`, vendor });
  const { id, turn } = await d.working('project');
  start(d, id, turn.sid, vendor, 'render');
  end(d, id, { wrapUp: LEFT });
  await settled();
  assert.ok(waits(d, id));
  return { d, id, sid: turn.sid };
};

test('a driver that dies while its command may still run leaves the reply waiting, not asking for the person', async () => {
  const { d, id } = await waiting();
  const before = waits(d, id);
  d.live.delete(id);
  d.says(id, { type: 'error', message: 'error.driverStopped', fatal: true });
  await settled();
  assert.deepEqual(waits(d, id), before);
  assert.equal(d.s.turns.needsYou(id), false);
});

test('what belongs to an earlier reply’s wait neither ends nor shortens the wait of the next one', async () => {
  const { d, id, sid } = await waiting('codex');
  await pass(d, 100);
  await d.s.turns.sendByItself(id, 'And the final render.', { why: 'wake.asked' });
  await settled();
  start(d, id, sid + 100, 'codex', 'new');
  end(d, id, { wrapUp: LEFT });
  await settled();
  const second = waits(d, id);
  assert.ok(second);
  d.background.exited(id, sid);
  await pass(d, COMMAND_LIMIT - 50);
  assert.deepEqual(waits(d, id), second, 'the first one’s limit has passed by now');
  assert.equal(wakes(d, id, 'wake.commandDone'), 0);
});

test('the last command of a process another replaced releases the reply’s wait', async () => {
  const { d, id, sid } = await waiting();
  d.live.set(id, { ...d.live.get(id)!, sid: sid + 1, prepared: true } as never);
  d.background.exited(id, sid);
  await settled();
  assert.deepEqual([waits(d, id)?.running, d.background.results(id, null, 1)[0]?.state ?? null], [false, null], 'exit proves neither success nor failure');
  await pass(d, COMMAND_GRACE);
  assert.equal(wakes(d, id, 'wake.commandDone'), 1);
});

test('Keep going goes on soon only once every process that ran its commands is confirmed gone, and a second receipt changes nothing', async () => {
  for (const order of ['error first', 'exit first'] as const) {
    const d = await openDesk({ folder: `${root}/${(desks += 1)}` });
    const id = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' } }).id;
    await d.call('keep_going', { id, on: true });
    await settled();
    await d.s.turns.sendByItself(id, 'Render it.', { why: 'wake.asked' });
    await settled();
    const sid = d.s.turns.current(id)!.sid;
    start(d, id, sid, 'claude', 'render');
    // A retired session can still own another command of this conversation.
    start(d, id, sid + 100, 'claude', 'audio');
    end(d, id);
    await settled();
    const wait = () => d.s.conversations.get(id)?.keepGoing?.waiting?.until as number;
    const original = wait();
    assert.ok(original, 'it waits for the commands');
    const dies = async () => {
      d.says(id, { type: 'error', message: 'error.driverStopped', fatal: true }, sid);
      await settled();
    };
    if (order === 'error first') {
      await dies();
      assert.equal(wait(), original, 'the error alone proves no command ended');
    }
    d.background.exited(id, sid);
    await settled();
    assert.equal(wait(), original, 'another session’s command still runs');
    d.background.exited(id, sid + 100);
    await settled();
    const shortened = wait();
    assert.ok(shortened < original && shortened <= d.clock.now() / 1000 + COMMAND_GRACE, order);
    if (order === 'exit first') {
      await dies();
      assert.equal(wait(), shortened);
    }
    await pass(d, 1);
    d.background.exited(id, sid + 100);
    await settled();
    assert.equal(wait(), shortened, 'a duplicate exit cannot set the wait anew');
  }
});
