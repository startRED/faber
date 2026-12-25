// A helper told something while it was saying its last words answers once more, and that answer is what its lead reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { until } from './support/desk.ts';
import { crewDesk } from './support/helpers.ts';

test("a Claude helper told during its last words answers in a second turn, and that is its report", async (t) => {
  const d = await crewDesk(t, { vendor: 'codex', on: 'claude' });
  const { id, team: [h0] } = await d.crew(1);
  await d.call('tell_helper', { id, callId: 'h0', text: 'Also look at the retries.' });
  h0!.report('The config check found nothing risky.');
  assert.deepEqual(d.atWork(id), ['Piece 0'], 'its end waits for what the message brings');
  h0!.says({ type: 'injected', tag: h0!.notes[0]![0] });
  h0!.report('Retries above 5 are not dangerous in themselves.');
  assert.deepEqual(d.atWork(id), []);
  const [, ok, report] = d.replies()[0]!;
  assert.equal(ok, true);
  assert.ok(report.startsWith('Retries above 5'), report);
  assert.ok(!report.includes('found nothing risky'), report);
  assert.equal(d.tool(id, 'h0')?.told?.[0]?.taken, true);
});

test('approving a plan lets a helper of the planning still say what it found, and the work that starts gets it', async (t) => {
  const d = await crewDesk(t, { vendor: 'claude', settings: { permissions: 'plan', beforePlan: 'dontAsk' } });
  const { id, team: [quick, slow] } = await d.crew(2);
  const turnId = d.s.turns.current(id)!.reply;
  d.says(id, { type: 'permission', requestId: 'plan', tool: 'ExitPlanMode', input: { plan: 'Check the parser.' } });
  await until(() => d.s.conversations.get(id)?.messages.some((m) => m.permissions?.length));
  await d.call('approve_plan', { id, turnId, requestId: 'plan', mode: 'ask', plan: null });
  assert.ok([quick, slow].every((helper) => helper!.commands.some((c) => c.kind === 'interrupt') && !helper!.closed), 'they stop working, and may still speak');
  d.done(id);
  await until(() => d.live.get(id));
  assert.equal(d.s.conversations.get(id)?.messages.at(-2)?.text, 'Go ahead with the plan.', 'the work waits for none of them');
  quick!.report('The parser drops the last line.');
  await until(() => d.cameBack(id).length > 0 || d.notes().length > 0);
  assert.match([...d.cameBack(id), ...d.notes()].join(' '), /The parser drops the last line\./);
  await d.pass(10_000);
  assert.ok(slow!.closed);
  assert.deepEqual(d.atWork(id), []);
});
