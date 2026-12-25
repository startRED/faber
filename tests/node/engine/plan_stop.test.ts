// A plan card and Stop in one moment: what waits behind the planning turn, what goes out when its CLI finally ends it, and
// what an approval given after Stop starts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Settings, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('plan-stop');
let desks = 0;
const GO = 'Go ahead with the plan.';
const asks = (text: string, vendor: Vendor, conversationId: string): SendRequest => ({ area: 'chat', conversationId, text, images: [], files: [], choice: { vendor } }) as SendRequest;
/** A turn of `vendor` in Plan with its plan on a card, and a message of the person for the other AI waiting behind it. */
const planning = async (vendor: Vendor) => {
  const d = await openDesk({ folder: `${root}/${(desks += 1)}`, vendor, settings: { permissions: 'plan' } as Settings });
  d.around.vendors = ['claude', 'codex'];
  const { id, turn } = await d.working('chat');
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Check the parser.' });
  const other: Vendor = vendor === 'claude' ? 'codex' : 'claude';
  await d.s.turns.send(asks('Older message', other, id));
  const approve = () => keyOf(d.call('approve_plan', { id, turnId: turn.reply, requestId: 'plan', mode: 'ask', plan: null }));
  const stop = () => d.call('interrupt', { id });
  const texts = () => (d.s.conversations.get(id)?.messages ?? []).map((m) => m.text);
  const queued = () => (d.s.conversations.get(id)?.queued ?? []).map((q) => q.text);
  const sid = d.live.get(id)!.sid;
  /** The CLI ends the planning turn, as it does after an interrupt. */
  const closes = async (ok = false) => {
    d.done(id, ok, sid);
    await settled();
  };
  const sends = () => d.commands.filter(({ command }) => command.kind === 'send').length;
  return { d, id, turn, other, approve, stop, texts, queued, closes, sends };
};
const busy = (p: Awaited<ReturnType<typeof planning>>) => p.d.s.turns.running().items.some((item) => item.conversationId === p.id);

for (const vendor of ['claude', 'codex'] as const) {
  test(`Stop while an approved plan waits for its planning turn to close drops the work and holds the older message (${vendor})`, async () => {
    const p = await planning(vendor);
    assert.equal(await p.approve(), 'ok');
    assert.deepEqual(p.queued(), [GO, 'Older message']);
    await p.stop();
    assert.deepEqual(p.queued(), ['Older message']);
    const sent = p.sends();
    await p.closes();
    assert.deepEqual([p.texts().length, p.queued(), p.sends()], [2, ['Older message'], sent], 'nothing starts when the interrupted result arrives');
    assert.equal(p.d.s.conversations.get(p.id)?.messages[1]?.status, 'done');
    assert.equal(busy(p), false);
    await p.d.call('send_queued', { id: p.id, turnId: p.d.s.conversations.get(p.id)!.queued![0]!.id, cut: false });
    await until(() => p.sends() === sent + 1);
    assert.equal(p.d.s.conversations.get(p.id)?.stopped, undefined, 'a new manual turn clears the Stop');
  });

  for (const how of ['a new message', 'Send now'] as const) {
    test(`${how} during the stopped plan’s close starts when the planning turn has ended (${vendor})`, async () => {
      const p = await planning(vendor);
      assert.equal(await p.approve(), 'ok');
      await p.stop();
      const sent = p.sends();
      if (how === 'a new message') await p.d.s.turns.send(asks('New message', p.other, p.id));
      else await p.d.call('send_queued', { id: p.id, turnId: p.d.s.conversations.get(p.id)!.queued![0]!.id, cut: false });
      assert.equal(p.sends(), sent, 'the closing turn still has the session');
      await p.closes();
      await until(() => p.sends() === sent + 1);
      assert.equal(p.texts()[2], how === 'a new message' ? 'New message' : 'Older message');
      assert.deepEqual(p.queued(), how === 'a new message' ? ['Older message'] : []);
    });
  }

  for (const again of [false, true]) {
    test(`Stop and then Approve starts the approved work when the held result arrives, unless stopped again (${vendor}, stopped again ${again})`, async () => {
      const p = await planning(vendor);
      await p.stop();
      assert.equal(await p.approve(), 'ok');
      assert.equal(p.d.approvals.mode(p.id), 'ask');
      assert.equal(p.d.s.store.settings.now().permissions, 'plan', 'the default does not move');
      assert.deepEqual([p.d.waiting(p.id, p.turn.reply), p.queued()], [[], [GO, 'Older message']]);
      assert.equal(busy(p), true, 'Stop stays on screen while the approved work waits');
      const sent = p.sends();
      if (again) await p.stop();
      await p.closes();
      if (again) {
        await settled();
        assert.deepEqual([p.sends(), p.texts().length, p.queued()], [sent, 2, ['Older message']]);
        return;
      }
      await until(() => p.sends() === sent + 1);
      assert.deepEqual([p.texts()[2], p.queued(), p.d.s.conversations.get(p.id)?.stopped], [GO, ['Older message'], undefined]);
    });
  }
}

test('Stop and then Approve of a Codex plan whose turn had finished sends only the approved work', async () => {
  const p = await planning('codex');
  await p.closes(true);
  await p.stop();
  const sent = p.sends();
  assert.equal(await p.approve(), 'ok');
  await until(() => p.sends() === sent + 1);
  assert.deepEqual([p.texts()[2], p.queued()], [GO, ['Older message']]);
});

test('a message sent after Stop is never put into the turn that is closing, and starts after it', async () => {
  const d = await openDesk({ folder: `${root}/${(desks += 1)}` });
  const { id } = await d.working('chat');
  Object.assign(d.live.get(id)!, { effort: 'medium' });
  await d.call('interrupt', { id });
  await d.s.turns.send(asks('Start after Stop', 'claude', id));
  d.says(id, { type: 'mainIdle' } as never);
  await settled();
  assert.deepEqual(d.commands.filter(({ command }) => command.kind === 'steer'), []);
  d.done(id, false);
  await until(() => d.s.conversations.get(id)?.messages.length === 4);
  assert.deepEqual([d.s.conversations.get(id)?.messages[2]?.text, d.s.conversations.get(id)?.queued ?? []], ['Start after Stop', []]);
});

test('a plan accepted stays done, and its work goes out, when the closing process fails', async () => {
  const d = await openDesk({ folder: `${root}/${(desks += 1)}`, settings: { permissions: 'plan' } as Settings });
  const { id, turn } = await d.working('chat');
  await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'x' });
  const sid = d.live.get(id)!.sid;
  assert.equal(await keyOf(d.call('approve_plan', { id, turnId: turn.reply, requestId: 'plan', mode: 'ask', plan: null })), 'ok');
  d.says(id, { type: 'error', message: 'error.cli.interruptTimeout', fatal: true }, sid);
  await until(() => d.s.conversations.get(id)?.messages.length === 4);
  const messages = d.s.conversations.get(id)!.messages;
  assert.deepEqual([messages[1]?.status, messages[1]?.incomplete, messages[2]?.wake?.why, d.s.conversations.get(id)?.queued ?? []], ['done', true, 'wake.approvedPlan', []]);
});
