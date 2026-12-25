// The person's limits on a project and the card for a conversation an agent wants to start. From
// `engine/src/engine/project_guard.rs`. Left out: `publishing_rule_refuses_antigravity…` (the start of a session: lane turn)
// and what each CLI's own flags are for a mode (the drivers).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { publicationMode, projectLimits } from '../../../src/engine/project_guard.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('project-guard');
let desks = 0;
const desk = () => openDesk({ folder: join(root, String((desks += 1))) });
type D = Awaited<ReturnType<typeof desk>>;
const answer = (d: D, id: string, turnId: string, requestId: string, allow: boolean) => keyOf(d.call('answer', { id, turnId, requestId, allow, always: true }));

test('a guarded project runs in the mode that sends its approvals to Faber, and Plan stays Plan', () => {
  for (const mode of ['dontAsk', 'auto', 'acceptEdits', 'ask'] as const) {
    assert.equal(publicationMode(mode, false), mode);
    assert.equal(publicationMode(mode, true), 'ask');
  }
  assert.equal(publicationMode('plan', true), 'plan');
});

test('rules change only what they say, and words that are no rule change nothing', async () => {
  const d = await desk();
  const limits = projectLimits(d.s);
  assert.equal((await limits.applyRules('p', 'Run at most 2 threads at a time')).limits?.maxConcurrent, 2);
  assert.equal(await keyOf(Promise.resolve().then(() => limits.applyRules('p', '> Ask before publishing'))), 'error.project.rules');
  const saved = await limits.applyRules('p', 'Ask before publishing');
  assert.equal(saved.limits?.maxConcurrent, 2);
  assert.equal(saved.limits?.requirePublishApproval, true);
  assert.equal(await keyOf(Promise.resolve().then(() => limits.setLimits('gone', {}))), 'error.project.notFound');
});

test('turning on the approval of publishing ends every session of the project, and only of it', async () => {
  const d = await desk();
  const active = await d.working('project');
  const idle = await d.working('project');
  d.done(idle.id);
  const chat = await d.working('chat');
  await projectLimits(d.s).applyRules('p', 'Ask before publishing');
  assert.equal(d.live.has(active.id), false);
  assert.equal(d.s.conversations.get(active.id)?.stopped, true, 'held for the person');
  assert.equal(d.s.turns.current(active.id), undefined);
  assert.equal(d.live.has(idle.id), false);
  assert.ok(!d.s.conversations.get(idle.id)?.stopped);
  assert.ok(d.live.has(chat.id));
});

test('the cap lets two work and refuses a third, but never the review that finishes one', async () => {
  const d = await desk();
  const limits = projectLimits(d.s);
  await limits.setLimits('p', { maxConcurrent: 2 });
  assert.equal(limits.admit('p', 'childConversation'), null);
  await d.working('project', { startedBy: 'parent' });
  await d.working('project', { startedBy: 'parent' });
  assert.deepEqual(limits.admit('p', 'childConversation'), { kind: 'concurrencyCap', active: 2, limit: 2 });
  assert.deepEqual(limits.admit('p', 'schedule'), { kind: 'concurrencyCap', active: 2, limit: 2 });
  assert.equal(limits.admit('p', 'reviewHelper'), null);
});

test('conversations that finished and nobody opened yet hold new ones back', async () => {
  const d = await desk();
  const limits = projectLimits(d.s);
  await limits.setLimits('p', { maxPendingReviews: 2 });
  for (const at of [1000, 2000]) d.s.conversations.create({ area: 'project', projectId: 'p', startedBy: 'parent', ended: { at, kind: 'done', workMs: 1000, line: 'Finished' } });
  assert.deepEqual(limits.admit('p', 'childConversation'), { kind: 'reviewQueueFull', pending: 2, limit: 2 });
});

test('pausing leaves background-only work alone', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  d.done(id);
  await settled();
  d.around.work.set(id, { commands: 1, agents: 0, label: 'build', since: 0, running: [{ command: 'build', started: 0 }] });
  assert.equal(d.s.turns.busy(id), true);
  await projectLimits(d.s).setPaused('p', true);
  assert.ok(!d.s.conversations.get(id)?.stopped);
});

test('a pause stops what runs and lets nothing in', async () => {
  const d = await desk();
  const limits = projectLimits(d.s);
  const { id } = await d.working('project');
  assert.equal((await limits.setPaused('p', true)).paused, true);
  assert.equal(d.s.conversations.get(id)?.stopped, true);
  assert.notEqual(limits.admit('p', 'schedule'), null);
  assert.equal((await limits.setPaused('p', false)).paused, undefined);
  assert.equal(limits.admit('p', 'schedule'), null);
});

test('a proposal starts once, only by the answer to its own card, also after the turn that made it', async () => {
  const d = await desk();
  const { id, turn } = await d.working('project');
  let started = 0;
  const propose = () => d.approvals.proposals.propose(id, { title: 'One child', brief: 'One piece', start: async () => { started += 1; return 'It started.'; } });
  assert.match(propose(), /waiting for the person/);
  assert.match(propose(), /already waiting/);
  d.done(id);
  const [request = ''] = d.waiting(id, turn.reply);
  assert.ok(request, 'the card outlives its turn');
  assert.equal(await answer(d, id, turn.reply, 'different', true), 'error.permission.stale');
  assert.equal(await answer(d, id, turn.reply, request, true), 'ok');
  assert.equal(await answer(d, id, turn.reply, request, true), 'error.permission.stale');
  assert.equal(started, 1);
  await settled();
  assert.equal(d.s.conversations.get(id)?.messages.at(-2)?.text, 'It started.');
});

test('a declined, stopped, archived, moved or overtaken proposal starts nothing', async () => {
  for (const how of ['no', 'stop', 'archive', 'next', 'restart'] as const) {
    const d = await desk();
    const { id, turn } = await d.working('project');
    let started = 0;
    d.approvals.proposals.propose(id, { title: 'One', brief: 'One', start: async () => { started += 1; return ''; } });
    const [request = ''] = d.waiting(id);
    if (how === 'stop') d.s.turns.interrupt(id, true);
    if (how === 'archive') d.s.conversations.edit(id, 'conversations', (c) => void (c.archivedAt = 1));
    if (how === 'next') {
      d.done(id);
      await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
      assert.deepEqual(d.waiting(id, turn.reply), []);
    }
    let asked = d;
    if (how === 'restart') {
      await d.s.conversations.saved(id);
      asked = await openDesk({ folder: join(root, String((desks += 1))), disk: d.disk });
    }
    assert.equal(await answer(asked, id, turn.reply, request, how !== 'no'), how === 'no' ? 'ok' : 'error.permission.stale', how);
    assert.equal(started, 0);
  }
});
