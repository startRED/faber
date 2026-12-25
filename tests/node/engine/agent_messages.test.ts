// What Faber and other agents send into a conversation by itself: held after Stop, taken into a running turn once and only
// where the account may be spent on, and never in the place of what the person has waiting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import { compaction } from '../../../src/engine/compact.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Wake } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('agent-messages');
let desks = 0;
const deskOf = (options: Partial<DeskOptions> = {}) => openDesk({ folder: `${root}/${(desks += 1)}`, ...options });
type Desk = Awaited<ReturnType<typeof deskOf>>;
const asks = (text: string, conversationId?: string): SendRequest => ({ area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' }, ...(conversationId ? { conversationId } : {}) }) as SendRequest;
const wake = (why: Wake['why']): Wake => ({ why });
/** A conversation at work on a session that says its level of effort, as the real ones do. */
const working = async (d: Desk) => {
  const made = await d.working('chat');
  Object.assign(d.live.get(made.id)!, { effort: 'medium' });
  return made;
};
const steered = (d: Desk) => d.commands.flatMap(({ command }) => (command.kind === 'steer' ? [{ text: command.turn.text, tag: command.tag }] : []));
const sends = (d: Desk) => d.commands.filter(({ command }) => command.kind === 'send').length;
const queue = (d: Desk, id: string) => d.s.conversations.get(id)?.queued ?? [];
const toolOpens = (d: Desk, id: string) => d.says(id, { type: 'tool', id: 'step', name: 'Read', input: {} } as never);
const toolEnds = async (d: Desk, id: string) => {
  d.says(id, { type: 'toolResult', id: 'step', ok: true, text: '', parts: [] } as never);
  await settled();
};
const takes = async (d: Desk, id: string, tag: string) => {
  d.says(id, { type: 'injected', tag } as never);
  await settled();
};

test('what arrives by itself after Stop stays in the queue, also when the conversation is idle', async () => {
  for (const [why, ok] of [['wake.asked', true], ['wake.childDone', false], ['wake.keepGoing', false]] as const) {
    const d = await deskOf();
    const { id } = await working(d);
    d.done(id, ok);
    await settled();
    d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
    await d.s.turns.sendByItself(id, 'Held message', wake(why));
    d.s.turns.drain(id);
    await settled();
    assert.deepEqual([sends(d), d.s.conversations.get(id)?.messages.length, d.s.conversations.get(id)?.stopped], [1, 2, true], why);
    assert.deepEqual(d.disk.get(id)?.queued?.map((q) => [q.text, q.wake?.why, q.sending ?? false]), [['Held message', why, false]], why);
  }
});

test('an agent’s message joins the running turn once, at a step’s end if a tool runs, already on the disk and under its own name', async () => {
  for (const why of ['wake.asked', 'wake.childDone'] as const) {
    for (const running of [false, true]) {
      const d = await deskOf();
      const { id } = await working(d);
      if (running) toolOpens(d, id);
      const kept: (string | undefined)[] = [];
      const live = d.live.get(id)!;
      const { steer } = live.session;
      live.session.steer = (turn, tag) => {
        kept.push(d.disk.get(id)?.queued?.find((q) => q.id === tag)?.text);
        steer.call(live.session, turn, tag);
      };
      await d.s.turns.sendByItself(id, 'Agent message', wake(why));
      await settled();
      if (running) {
        assert.deepEqual(steered(d), [], 'a running tool keeps its boundary');
        await toolEnds(d, id);
      }
      assert.deepEqual([steered(d).map((s) => s.text), kept], [['Agent message'], ['Agent message']], why);
      d.says(id, { type: 'mainIdle' } as never);
      assert.equal(steered(d).length, 1, 'already handed over is not sent twice');
      await takes(d, id, steered(d)[0]!.tag);
      const messages = d.s.conversations.get(id)!.messages;
      assert.deepEqual([queue(d, id), messages[2]?.text, messages[2]?.wake?.why, messages[2]?.joins], [[], 'Agent message', why, undefined]);
    }
  }
});

test('an agent’s message waits after Stop, after the agent finished, behind another wake, for another AI, and on an account not to be spent on', async () => {
  const blocked: Record<string, (d: Desk, id: string) => void> = {
    stopped: (d, id) => void d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true)),
    finished: (d, id) => void d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.finishedAt = 3)),
    'another wake ahead': (d, id) => void d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'older', text: 'Older', choice: { vendor: 'auto' }, at: 1, wake: wake('wake.compacted') }, ...(c.queued ?? [])])),
    'another AI chosen': (d, id) => void d.s.conversations.edit(id, 'turns', (c) => void (c.queued = (c.queued ?? []).map((q) => ({ ...q, choice: { vendor: 'codex' } })))),
    'unknown billing': (d) => void (d.around.snaps.claude = snap({ billing: 'unknown' as never })),
    'billed per use': (d) => void (d.around.snaps.claude = snap({ billing: 'usageBilled' as never })),
    'no quota': (d) => void (d.around.snaps.claude = snap({ billing: 'subscription', reach: { out: null } as never })),
    'a goal with no money left': (d, id) => {
      d.s.conversations.edit(id, 'turns', (c) => void ((c as { goalFix?: string }).goalFix = 'p'));
      d.around.capped = true;
    },
  };
  for (const [name, block] of Object.entries(blocked)) {
    const d = await deskOf();
    const { id } = await working(d);
    toolOpens(d, id);
    await d.s.turns.sendByItself(id, 'Blocked message', wake('wake.asked'));
    block(d, id);
    await toolEnds(d, id);
    assert.deepEqual(steered(d), [], name);
    assert.deepEqual(queue(d, id).filter((q) => q.text === 'Blocked message').map((q) => q.sending ?? false), [false], name);
  }
});

test('an agent’s message that cannot be saved is not handed to the turn', async () => {
  const d = await deskOf();
  const { id } = await working(d);
  d.failing.saves = true;
  await d.s.turns.sendByItself(id, 'Lost message', wake('wake.asked')).catch(() => {});
  await settled();
  assert.deepEqual([steered(d), queue(d, id)], [[], []]);
});

test('an agent’s message never takes the person’s waiting words in before their step ends', async () => {
  for (const why of ['wake.asked', 'wake.childDone', 'wake.keepGoing'] as const) {
    const d = await deskOf();
    const { id } = await working(d);
    await d.s.turns.send(asks('Older human input', id));
    await d.s.turns.sendByItself(id, 'Coordination', wake(why));
    await settled();
    assert.deepEqual(steered(d), [], `${why} cannot take away the person’s edit window`);
    await d.call('edit_queued', { id, turnId: queue(d, id)[0]!.id, text: 'Edited human input' });
    d.says(id, { type: 'mainIdle' } as never);
    await settled();
    await settled();
    const texts = steered(d).map((s) => s.text.split('\n')[0]);
    assert.deepEqual(texts, why === 'wake.keepGoing' ? ['Edited human input'] : ['Edited human input', 'Coordination'], why);
  }
});

test('what joins a running turn is part of the person’s request, unless the turn had already ended', async () => {
  for (const ended of [false, true]) {
    const d = await deskOf();
    const { id } = await working(d);
    await d.s.turns.send(asks('also fix the footer', id));
    d.says(id, { type: 'mainIdle' } as never);
    await settled();
    const [first] = steered(d);
    assert.ok(first);
    if (ended) d.done(id);
    await takes(d, id, first.tag);
    const [, , message] = d.s.conversations.get(id)!.messages;
    assert.deepEqual([message?.text, message?.joins ?? false], ['also fix the footer', !ended]);
  }
});

test('the request handed back after a compaction is dropped with a turn that never took it, never piles up, and goes with the next message', async () => {
  const d = await deskOf();
  const compact = compaction(d.s, { betweenSteps: () => true, queue: () => {}, drain: () => {}, sendAsked: () => {}, ended: () => {} });
  const id = await d.s.turns.send(asks('Build the parser'));
  await settled();
  Object.assign(d.live.get(id)!, { effort: 'medium' });
  toolOpens(d, id);
  compact.compacted(id);
  await settled();
  compact.compacted(id);
  await settled();
  assert.deepEqual(queue(d, id).map((q) => q.wake?.why), ['wake.recalled'], 'one waits at a time');
  d.done(id);
  await settled();
  assert.deepEqual([queue(d, id), steered(d)], [[], []]);
  assert.deepEqual([sends(d), d.s.conversations.get(id)?.messages.length], [1, 2], 'no paid turn of its own');
  d.s.conversations.append(id, [{ id: 'q2', role: 'user', text: 'next words', at: 2 }, { id: 'r2', role: 'assistant', text: '', at: 2, status: 'streaming' }]);
  assert.match(compact.pinned(id, 'next words'), /Build the parser[^]*next words$/, 'the next message carries the request instead');
});
