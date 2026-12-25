// What a lead's team leaves behind and waits for: names that stay an address, a wait that keeps the turn open, records that
// go along with a new conversation, and echoes of a team question that take nothing of the person's.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_ANSWER } from '../../../src/drivers/helper.ts';
import { branchHere } from '../../../src/engine/branch.ts';
import { settle } from '../../../src/engine/conversations/load.ts';
import { shownMessage } from '../../../src/engine/conversations/view.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { LOOK_AGAIN } from '../../../src/engine/wait.ts';
import type { Message } from '../../../src/shared/model.ts';
import { settled, until } from './support/desk.ts';
import { BRIEF, crewDesk } from './support/helpers.ts';

for (const [language, names] of [['en', ['Check config', 'Helper 2', 'Helper 3']], ['pt-BR', ['Ajudante 1', 'Ajudante 2', 'Ajudante 3']]] as const) {
  test(`helpers with one title keep names of their own in ${language}, and an ended one's report is still asked by its name`, async (t) => {
    const d = await crewDesk(t, { settings: { language } });
    const { id } = await d.working('project');
    const piece = { job: 'build', title: 'Check config', brief: BRIEF };
    const h0 = await d.hire(id, 'h0', piece);
    await d.hire(id, 'h1', piece);
    h0.report();
    await d.hire(id, 'h2', piece);
    assert.deepEqual(['h0', 'h1', 'h2'].map((call) => d.tool(id, call)?.team?.name), names);
    d.control(id, 'old-report', { to: names[0] as string, wait: true });
    const answer = d.replies().find(([call]) => call === 'old-report');
    assert.ok(answer?.[1] === true && answer[2].includes('check passed'), String(answer?.[2]));
  });
}

test('a title that is itself a numbered name does not give two helpers one address', async (t) => {
  const d = await crewDesk(t);
  const { id } = await d.working('project');
  for (const call of ['h0', 'h1']) await d.hire(id, call, { job: 'build', title: 'Helper 2', brief: BRIEF });
  assert.deepEqual(['h0', 'h1'].map((call) => d.tool(id, call)?.team?.name), ['Helper 2', 'Helper 3']);
});

test('a wait asked while helpers work keeps the lead’s turn open, and one asked after their reports lets it end', async (t) => {
  const d = await crewDesk(t, { replaced: { siblings } });
  const { id, team: [h0, h1] } = await d.crew(2);
  const wait = async (call: string): Promise<string> => {
    const before = d.commands.length;
    d.says(id, { type: 'conversationCall', id: call, input: { action: 'wait', note: 'until the team reports' } });
    const found = () => d.commands.slice(before).flatMap(({ command }) => (command.kind === 'helperReply' && command.id === call ? [command.text] : []))[0];
    await until(found);
    return found() as string;
  };
  const said = await wait('w1');
  assert.match(said, /do not end your turn yet/);
  assert.match(said, /Piece 0, Piece 1/);
  assert.match(said, /"wait":true/);
  h0?.report();
  h1?.report();
  await settled();
  assert.match(await wait('w2'), /^End your turn now/);
});

test('the wait for a helper is moved on while it works, and ends once the worker is gone', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  d.done(id);
  await settled();
  const before = d.s.conversations.get(id)?.waitingOn?.until as number;
  await d.pass(LOOK_AGAIN);
  const moved = d.s.conversations.get(id)?.waitingOn;
  assert.ok((moved?.until ?? 0) > before);
  assert.deepEqual([moved?.problem, d.s.conversations.get(id)?.queued ?? []], [undefined, []]);
  // Gone without a word: nothing but the state check can notice.
  Object.assign(d.s.helpers, { running: () => [] });
  assert.ok(h0);
  await d.pass(LOOK_AGAIN);
  const c = d.s.conversations.get(id);
  assert.equal([...(c?.messages ?? []), ...(c?.queued ?? [])].filter((m) => m.wake?.why === 'wake.wait').length, 1);
});

test('what a team said is shown, and a new conversation from that answer carries it with the team ended', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(2);
  h0?.team('tell', { do: 'tell', to: 'Piece 1', text: 'Use bar.' });
  h0?.team('ask1', { do: 'ask', text: 'Which field?' });
  d.control(id, 'answer1', { to: 'Piece 0', answer: 'Use name.' });
  const reply = d.lastOf(id);
  const said = structuredClone(reply.tools?.[0]?.team?.messages);
  assert.equal(said?.length, 3);
  assert.deepEqual(shownMessage(reply).tools?.[0]?.team?.messages, said);
  const archive = (d.s.store as unknown as { archive: { transcripts: object } }).archive;
  Object.assign(archive.transcripts, { copyCalls: async () => {}, copyDetails: async () => {} });
  const copy = await branchHere(d.s, id, reply.id);
  const team = d.s.conversations.get(copy)?.messages.at(-1)?.tools?.[0]?.team;
  assert.deepEqual(team?.messages.slice(0, 3), said);
  assert.equal(team?.state, 'ended');
});

test('a question left open when Faber closed lapses on restore, and no answer is made up', async (t) => {
  const d = await crewDesk(t);
  const { id, team: [h0] } = await d.crew(1);
  h0?.team('ask1', { do: 'ask', text: 'Which field?' });
  const restored = structuredClone(d.lastOf(id)) as Message;
  settle(restored, 5, () => 'lapse');
  const team = restored.tools?.[0]?.team;
  assert.equal(team?.state, 'ended');
  assert.deepEqual(team?.messages.map((m) => [m.kind, m.state]), [['ask', 'lapsed'], ['noAnswer', undefined]]);
  assert.equal(team?.messages[1]?.text, NO_ANSWER);
});

test('a late echo of a team question leaves the message the person sent meanwhile on its way', async (t) => {
  for (const [vendor, on] of [['claude', 'codex'], ['codex', 'claude']] as const) {
    const d = await crewDesk(t, { vendor, on });
    const { id, team: [h0] } = await d.crew(1);
    h0?.team('free', { do: 'ask', text: 'May I start?' });
    d.control(id, 'free-answer', { to: 'Piece 0', tell: 'Yes.' });
    for (const [call] of d.replies()) d.echo(id, call, 'Heard.');
    Object.assign(d.live.get(id) as object, { effort: 'medium' });
    await d.call('send', { req: { conversationId: id, area: 'project', projectId: 'p', text: 'One more thing', images: [], files: [], choice: { vendor } } } as never);
    await settled();
    d.says(id, { type: 'tool', id: 'step', name: 'Read', input: {} });
    d.echo(id, 'step', 'Read it.');
    await settled();
    h0?.team('ask1', { do: 'ask', text: 'Which field?' });
    const sending = () => (d.s.conversations.get(id)?.queued ?? []).map((q) => [q.text, q.sending ?? false]);
    const before = sending();
    d.says(id, { type: 'injected', tag: 'team:ask1' });
    d.says(id, { type: 'steerFailed', tag: 'team:ask1' });
    await settled();
    assert.deepEqual(before, [['One more thing', true]], vendor);
    assert.deepEqual(sending(), before, vendor);
  }
});

test('the AI that already helped still counts in the request’s team after it left, and a new message of the person starts over', async (t) => {
  for (const [vendor, other] of [['claude', 'codex'], ['codex', 'claude']] as const) {
    const d = await crewDesk(t, { vendor, on: other });
    d.around.vendors = ['claude', 'codex'];
    const { id } = await d.working('project');
    const piece = { job: 'read', title: 'Piece', brief: BRIEF, difficulty: 'easy' };
    const hired: string[] = [];
    const hire = async (call: string): Promise<void> => {
      const helper = await d.hire(id, call, piece);
      hired.push(helper.vendor);
      helper.report();
      await settled();
      d.echo(id, call, 'Reported.');
      d.done(id);
      await settled();
    };
    await hire('h0');
    await d.s.turns.sendByItself(id, 'Continue', { why: 'wake.keepGoing' });
    await settled();
    await hire('h1');
    await d.call('send', { req: { conversationId: id, area: 'project', projectId: 'p', text: 'Next task', images: [], files: [], choice: { vendor } } } as never);
    await settled();
    await hire('h2');
    assert.deepEqual(hired, [other, 'codex', other], vendor);
  }
});

test('a helper works in its lead’s folder, its copy open to it, under every path the lead may never touch', async (t) => {
  const d = await crewDesk(t, { vendor: 'codex', on: 'claude' });
  const guard = { branches: ['faber/kit'] };
  Object.assign(d.s, { copies: { ...d.s.copies, guarded: () => guard } });
  const { id } = await d.working('project');
  // What the lead started with, whatever its copy's own list says by now.
  Object.assign(d.live.get(id) as object, { tuning: { protected: ['legacy'] } });
  const { start } = await d.hire(id, 'h0', { job: 'build', title: 'Piece', brief: BRIEF, difficulty: 'easy' });
  assert.equal(start.launch.cwd, d.live.get(id)?.folder);
  assert.deepEqual(start.launch.tuning.protected, ['legacy']);
  assert.equal((start as { copy?: unknown }).copy, guard);
});
