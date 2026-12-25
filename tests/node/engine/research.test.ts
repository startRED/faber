// Deep research, ported from the tests of `research.rs`, `access.rs` and `send_admission.rs`. The phase and the change of level
// are proved here as the pieces they are; what a CLI is told in each phase is proved with the drivers' personas.
//
// Left out: the recorded sessions of `engine/tests/engine.rs` that plan, edit, approve and report (they run through `sessions`).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkResearch, planResearch, researchPhase } from '../../../src/engine/research.ts';
import type { Message, PermissionMode } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('research');
let desks = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), ...more });
const ASK = '/research Which batteries last longer?';
const person = (text: string): Message => ({ id: text, role: 'user', text, at: 1 }) as Message;
const woke = (why: string, text = 'on'): Message => ({ id: why, role: 'user', text, at: 1, wake: { why } }) as Message;
const reply = (): Message => ({ id: 'r', role: 'assistant', text: 'A plan.', at: 1, status: 'done' }) as Message;

test('the messages alone say where a research stands', () => {
  const phase = (messages: Message[], level: PermissionMode = 'plan') => researchPhase(messages, level);
  assert.equal(phase([person('hello')]), undefined);
  assert.equal(phase([person('/researcher is a word')]), undefined);
  assert.equal(phase([person(ASK), reply()]), 'plan');
  assert.equal(phase([person(ASK), reply(), person('Compare the cold instead.')]), 'plan', 'an edit of the plan stays in it');
  assert.equal(phase([person(ASK), reply()], 'ask'), undefined, 'the person left Plan by hand');
  const approved = [person(ASK), reply(), woke('wake.approvedPlan'), reply()];
  assert.equal(phase(approved, 'ask'), 'report', 'and a retry of it is the report again');
  assert.equal(phase([...approved, person('Thanks, and the price?')], 'ask'), undefined, 'a later message is an ordinary one');
  assert.equal(phase([...approved, person('Thanks'), reply()], 'plan'), undefined, 'in Plan too');
  assert.equal(phase([...approved, person(ASK), reply()]), 'plan', 'a second research starts over');
  assert.equal(phase([woke('wake.asked', ASK), reply()]), undefined, 'only the person asks for one');
  assert.equal(phase([person('plan it'), reply(), woke('wake.approvedPlan')], 'ask'), undefined, 'an ordinary plan is not one');
});

test('a research needs a question, and a web to search', async () => {
  const d = await desk();
  const said = (text: string): Promise<string> => keyOf(Promise.resolve().then(() => checkResearch(d.s, text)));
  assert.equal(await said('/research '), 'error.research.question');
  assert.equal(await said('/research \n\t'), 'error.research.question');
  assert.equal(await said(ASK), 'ok');
  await d.s.store.settings.change((now) => ({ ...now, webSearch: 'off' }));
  assert.equal(await said(ASK), 'error.research.searchOff');
  assert.equal(await said('batteries'), 'ok', 'any other message passes');
});

const quiet = async (d: Desk, more: object = {}): Promise<string> => {
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' }, ...more });
  await d.s.conversations.saved(id);
  return id;
};

test('it moves only its own conversation to Plan, in the write of its message', async () => {
  const d = await desk({ settings: { permissions: 'dontAsk' } });
  const id = await quiet(d, { allowAlways: ['Read'] });
  const other = await quiet(d, { allowAlways: ['Read'] });
  const planned = planResearch(d.s, id, ASK);
  assert.ok(planned);
  assert.equal(d.disk.get(id)?.access, undefined, 'nothing is written before the message');
  assert.deepEqual(d.loose, [], 'and nothing stops before the write');
  await d.s.conversations.appendSaved(id, [person(ASK)]);
  planned.applied();
  const saved = d.disk.get(id);
  assert.equal(saved?.messages.length, 1);
  assert.equal(saved?.access?.level, 'plan');
  assert.equal(saved?.access?.beforePlan, 'dontAsk');
  assert.equal(saved?.allowAlways, undefined, 'Plan is stricter: the grants go in the same write');
  assert.deepEqual(d.loose, ['live']);
  assert.deepEqual(d.told.filter((e) => e.type === 'access'), [{ type: 'access', conversationId: id, level: 'plan', own: true, always: [] }]);
  assert.equal(d.s.store.settings.now().permissions, 'dontAsk', 'the default does not move');
  assert.equal(d.s.approvals.mode(other), 'dontAsk');
  assert.deepEqual(d.s.conversations.get(other)?.allowAlways, ['Read']);
  assert.equal(planResearch(d.s, id, ASK), undefined, 'already in Plan');
  assert.equal(planResearch(d.s, other, 'batteries'), undefined);
});

test('a message that could not be saved leaves the level and the grants', async () => {
  const d = await desk({ settings: { permissions: 'ask' } });
  const id = await quiet(d);
  d.approvals.remember?.(id, 'Read');
  const before = structuredClone(d.s.conversations.get(id));
  const planned = planResearch(d.s, id, ASK);
  planned?.undo();
  assert.deepEqual(d.s.conversations.get(id)?.access, before?.access);
  assert.deepEqual(d.s.conversations.get(id)?.allowAlways, before?.allowAlways);
  assert.equal(d.s.approvals.mode(id), 'ask');
  assert.deepEqual(d.loose, []);
});

test('a plan approved at the default follows the default again', async () => {
  const cases: [PermissionMode | undefined, PermissionMode, PermissionMode | undefined][] = [
    [undefined, 'ask', undefined], [undefined, 'dontAsk', 'dontAsk'], ['auto', 'ask', 'ask'],
  ];
  for (const [own, approved, kept] of cases) {
    const d = await desk({ settings: { permissions: 'ask' } });
    const id = await quiet(d, own ? { access: { level: own, epoch: 'e', revision: 'r' } } : {});
    planResearch(d.s, id, ASK)?.applied();
    await d.s.turns.sendByItself(id, 'Plan it.', { why: 'wake.asked' });
    const turnId = d.lastOf(id).id;
    assert.equal(d.s.approvals.mode(id), 'plan');
    await d.asks(id, 'plan', 'ExitPlanMode', { plan: 'Look at the tests.' });
    await d.call('approve_plan', { id, turnId, requestId: 'plan', mode: approved });
    await settled();
    assert.equal(d.s.conversations.get(id)?.access?.level, kept, `${own} ${approved}`);
  }
});
