import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepingUnknown } from '../../../src/shared/codec/codec.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { plan as planCodec } from '../../../src/shared/codec/model.ts';
import * as p from '../../../src/drivers/progress.ts';
import type { Plan, StepState } from '../../../src/drivers/progress.ts';
import { overlap } from '../../../src/drivers/progress/wave.ts';
import { pathOf } from '../../../src/drivers/progress/plan.ts';
import { PLAN_DESCRIPTION, planSchema } from '../../../src/drivers/progress/schema.ts';

const chars = (s: string | undefined): number => [...(s ?? '')].length;
const made = (before: Plan | undefined, input: unknown, at: number): Plan => {
  const plan = p.plan(before, input, at);
  assert.ok(plan);
  return plan;
};
/** What the agent reads when its call is refused. */
const refusal = (act: () => unknown): string => {
  try {
    act();
  } catch (e) {
    assert.ok(e instanceof p.Refused, String(e));
    return e.message;
  }
  return assert.fail('was not refused');
};
const refused = (input: unknown, before?: Plan): string => refusal(() => p.plan(before, input, 1));
const starts = (words: string, key: string): void => assert.ok(words.startsWith(key), words);
const states = (plan: Plan): [string, StepState][] => plan.steps.map((s) => [s.text, s.state]);
const ids = (steps: readonly { id?: string }[]): (string | undefined)[] => steps.map((s) => s.id);
const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, i) => from + i);
const partList = (from: number, to: number, area: string, extra: object = {}): object[] =>
  range(from, to).map((i) => ({ id: `p${i}`, area, name: 'Part', state: 'missing', ...extra }));
const first = <T>(items: readonly T[] | undefined, n = 0): T => {
  const item = items?.[n];
  assert.ok(item !== undefined);
  return item;
};

test('presentation is optional, restricted and never discards a conclusion', () => {
  for (const present of ['comparison', 'media', 'sites', 'summary', 'unknown', 42, null]) {
    const box = p.wrapUp({ outcome: 'done', did: 'Built it.', result: 'Ready.', verified: 'Checked.', present });
    assert.equal(box.present, ['comparison', 'media', 'sites', 'summary'].includes(present as string) ? present : undefined);
    assert.equal(box.done, true);
  }
});

test('repeating the removal of a part keeps the first reason', () => {
  const sent = { id: 'a', area: 'Search', name: 'Old route', state: 'missing', removed: true, why: 'Covered by the new route' };
  const plan = made(undefined, { parts: [sent] }, 1);
  const next = made(plan, { parts: [{ id: 'a', removed: true }] }, 2);
  assert.deepEqual(next.parts, plan.parts);
  const restored = made(next, { parts: [{ id: 'a', removed: false }] }, 3);
  starts(refused({ parts: [{ id: 'a', removed: true }] }, restored), 'error.plan.noWhy');
});

test('parts keep their tries through done and redo and reset only when missing again', () => {
  const plan = made(undefined, { parts: [{ id: 'a', area: 'Cart', name: 'Total', state: 'now' }] }, 1);
  Object.assign(first(plan.parts), { tries: 2, tries_passed: true });
  const done = made(plan, { parts: [{ id: 'a', state: 'done', evidence: 'ran it' }] }, 2);
  const redo = made(done, { parts: [{ id: 'a', state: 'redo', why: 'Total wrong' }] }, 3);
  for (const each of [done, redo]) assert.deepEqual([first(each.parts).tries, first(each.parts).tries_passed], [2, true]);
  const missing = first(made(redo, { parts: [{ id: 'a', state: 'missing' }] }, 4).parts);
  assert.deepEqual([missing.tries, missing.tries_passed, missing.tries_epoch], [undefined, undefined, 1], 'no tries are not stored');
});

test('parts merge the shared example without checklist steps', () => {
  const before = made(undefined, {
    parts: [
      { id: 'search', area: 'Busca', name: 'Digitar na busca', state: 'done', evidence: 'Typed pizza, list showed 3 results' },
      { id: 'open', area: 'Busca', name: 'Abrir a conversa', state: 'now', example: '"pizza" -> looked at 40, found 3' },
      { id: 'back', area: 'Busca', name: 'Voltar sem perder a busca', state: 'missing' },
    ],
  }, 10);
  assert.deepEqual(before.steps, []);
  assert.equal(first(before.parts).evidence, 'Typed pizza, list showed 3 results');
  const next = made(before, { steps: [], parts: [{ id: 'search', state: 'redo', why: 'Total was wrong going from 1 to 2' }] }, 20);
  assert.deepEqual([first(next.parts).state, first(next.parts).since], ['redo', 20]);
  assert.deepEqual(next.parts?.slice(1), before.parts?.slice(1));
  const now = made(before, { parts: [{ id: 'search', state: 'now', why: 'Rechecking the total' }] }, 20);
  assert.equal(first(now.parts).state, 'redo');
});

test('parts bound their text and the merged list', () => {
  const sample = { id: 'first', area: 'á'.repeat(31), name: 'é'.repeat(60), state: 'done', example: 'å'.repeat(121), why: 'ç'.repeat(121), evidence: 'ø'.repeat(201) };
  const plan = made(undefined, { parts: [sample] }, 10);
  const part = first(plan.parts);
  assert.equal(part.area, `${'á'.repeat(29)}…`);
  assert.equal(part.name, 'é'.repeat(60));
  for (const [text, max] of [[part.example, 120], [part.why, 120], [part.evidence, 200]] as const) {
    assert.equal(chars(text), max);
    assert.ok(text?.endsWith('…'));
  }
  const many = (count: number, areas: number): object[] => range(0, count).map((i) => ({ id: `p${i}`, area: `Area ${i % areas}`, name: 'Find', state: 'missing' }));
  starts(refused({ parts: many(60, 1) }, plan), 'error.plan.tooManyParts');
  starts(refused({ parts: many(8, 8) }, plan), 'error.plan.tooManyAreas');
  starts(refused({ parts: [{ id: 'bad id' }] }, plan), p.BAD_ID);
  starts(refused({ parts: [{ id: 'first', since: 20 }] }, plan), 'error.plan.badParts: unknown field `since`');
  starts(refused({ parts: null }, plan), 'error.plan.badParts: send parts as a list');
  starts(refused({ parts: [{ id: 'first', name: 4 }] }, plan), 'error.plan.badParts');
});

test('parts require proof for done and a reason for redo or removal', () => {
  const plan = made(undefined, {
    steps: [{ text: 'Check', state: 'pending' }],
    parts: [
      { id: 'a', area: 'Search', name: 'Type a query', state: 'done', evidence: 'Found three' },
      { id: 'b', area: 'Search', name: 'Open a result', state: 'now' },
    ],
  }, 10);
  starts(refused({ parts: [{ id: 'a', state: 'redo', why: ' ' }] }, plan), 'error.plan.noWhy');
  starts(refused({ parts: [{ id: 'b', state: 'done' }] }, plan), 'error.plan.noEvidence');
  starts(refused({ parts: [{ id: 'b', removed: true }] }, plan), 'error.plan.noWhy');
  const ghost = first(made(plan, { parts: [{ id: 'b', removed: true, why: 'Already covered by search' }] }, 30).parts, 1);
  assert.deepEqual([ghost.id, ghost.removed, ghost.why, ghost.since], ['b', true, 'Already covered by search', 10]);
});

test('fresh starts the map over and keeps only how many earlier parts worked', () => {
  const done = { state: 'done', evidence: 'seen' };
  const old = made(undefined, { parts: partList(0, 15, 'Settings', done) }, 1);
  assert.deepEqual([old.partsAt, old.earlier], [1, undefined]);
  const next = made(old, { fresh: true, parts: partList(20, 22, 'Window') }, 9);
  assert.deepEqual(ids(next.parts ?? []), ['p20', 'p21'], 'no ghosts of the old map');
  assert.deepEqual([next.earlier, next.partsAt, first(next.parts).since], [15, 9, 9]);
  const steps = made(next, { steps: [{ text: 'Go', state: 'in_progress' }] }, 12);
  assert.deepEqual([steps.earlier, steps.partsAt, steps.at], [15, 9, 12], 'a steps-only call keeps when the map last changed');
  assert.equal(made(steps, { fresh: true, parts: partList(30, 31, 'Done', done) }, 20).earlier, 15, 'adds the parts that worked, none here');
});

test('removed parts never count toward the part and area limits', () => {
  const why = { removed: true, why: 'Changed' };
  let plan = made(undefined, { parts: partList(0, 60, 'Old') }, 1);
  plan = made(plan, { parts: partList(0, 60, 'Old', why) }, 2);
  [...'ABCDEFGH'].forEach((area, i) => {
    plan = made(plan, { parts: partList(100 + i * 7, 107 + i * 7, area) }, 3);
  });
  assert.equal(plan.parts?.filter((x) => !x.removed).length, 56, '60 ghosts and 8 areas live beside 56 live parts');
  plan = made(plan, { parts: partList(100, 105, 'A', why) }, 4);
  assert.equal(plan.parts?.filter((x) => x.removed).length, 60, 'past the limit the oldest ghosts go');
  assert.equal(plan.parts?.some((x) => x.id === 'p0'), false);
  assert.ok(refused({ parts: partList(200, 201, 'Ninth') }, plan).includes('send fresh'));
});

test('a cut, a demotion or refused parts are reported and the steps still apply', () => {
  const long = { steps: range(0, 15).map((i) => ({ text: `Step ${i}`, state: i < 2 ? 'in_progress' : 'pending' })) };
  const cut = p.planNoted(undefined, long, 1);
  assert.equal(cut.plan?.steps.length, p.MAX_STEPS);
  assert.ok(cut.notes[0]?.includes('3 more were dropped'));
  assert.ok(cut.notes[1]?.includes('became pending: Step 1'));
  const before = made(undefined, { parts: partList(0, 2, 'A') }, 1);
  const kept = p.planNoted(before, { steps: [{ text: 'Build', state: 'in_progress' }], parts: [{ id: 'p0', state: 'done' }] }, 2);
  assert.deepEqual([kept.plan?.steps[0]?.text, kept.plan?.parts, kept.plan?.partsAt], ['Build', before.parts, 1]);
  starts(first(kept.notes), 'The map was not changed (error.plan.noEvidence');
  refused({ parts: [{ id: 'p0', state: 'done' }] }, before);
  assert.deepEqual(p.planNoted(undefined, { steps: [{ text: 'One', state: 'pending' }] }, 1).notes, []);
});

test('the map is behind when no part is under way or the steps moved long after it', () => {
  const plan = made(undefined, {
    steps: [{ text: 'Build', state: 'in_progress' }],
    parts: [{ id: 'a', area: 'A', name: 'One', state: 'now' }, { id: 'b', area: 'A', name: 'Two', state: 'missing' }],
  }, 1);
  assert.equal(p.mapBehind(plan, true), undefined, 'a part under way, sent with the steps');
  const later = made(plan, { steps: [{ text: 'Build', state: 'done', evidence: 'ran' }, { text: 'Test', state: 'in_progress' }] }, 2 + p.BEHIND_MS);
  assert.ok(p.mapBehind(later, true), 'steps moved over ten minutes after the map');
  assert.equal(p.mapBehind(later, false), undefined, 'a call that moved no step');
  const caughtUp = made(later, { parts: [{ id: 'b', state: 'now' }] }, 2 + p.BEHIND_MS);
  assert.equal(p.mapBehind(caughtUp, true), undefined);
  const idle = made(caughtUp, { parts: [{ id: 'b', state: 'missing' }, { id: 'a', state: 'missing' }] }, 3 + p.BEHIND_MS);
  assert.ok(p.mapBehind(idle, false), 'a step in progress and no part under way');
});

test('a plan is replaced whole, moves on with advance and keeps one step in progress', () => {
  const list = { steps: [
    { text: 'Read the login page', state: 'in_progress' },
    { text: 'Fix the redirect', state: 'in_progress' },
    { text: '  Check   it\nworks ', state: 'pending' },
  ] };
  const start = made(undefined, list, 1);
  assert.deepEqual(states(start), [['Read the login page', 'active'], ['Fix the redirect', 'pending'], ['Check it works', 'pending']]);
  const moved = made(start, { advance: true, evidence: 'Read auth.rs' }, 2);
  assert.equal(first(start.steps).state, 'active', 'the plan before is left as it was');
  assert.deepEqual(states(moved).slice(0, 2), [['Read the login page', 'done'], ['Fix the redirect', 'active']]);
  assert.equal(first(moved.steps).evidence, 'Read auth.rs');
  const end = made(made(moved, { advance: true, evidence: 'Redirect updated' }, 3), { advance: true, evidence: 'Login test passed' }, 4);
  assert.ok(end.steps.every((s) => s.state === 'done'), 'advancing past the end finishes it');
  refused({ advance: true, evidence: 'Nothing' });
  assert.equal(p.plan(end, { steps: [] }, 6), undefined, 'an empty list clears it');
});

test('a plan update keeps future fields on the plan and its steps', () => {
  const codec = keepingUnknown(planCodec);
  const part = { id: 'p', area: 'App', name: 'Page', state: 'missing', since: 1, removed: false, pictures: [], future: 7 };
  const batch = { integratedCheck: 'test all', items: { s1: {} }, changedAfter: { s1: 1 }, future: true };
  const saved = { at: 1, future: false, steps: [{ id: 's1', text: 'Build', state: 'pending', check: 'test one', later: 0 }], contract: { future: 'keep', batch }, parts: [part] };
  const updated = made(decode(codec, JSON.stringify(saved)), { size: 'normal' }, 2);
  assert.deepEqual(JSON.parse(encode(codec, updated as ReturnType<typeof codec.read>)), { ...saved, at: 2, size: 'normal' });
  const sent = made(updated, { steps: [{ text: 'Build', state: 'pending' }], parts: [{ id: 'p', name: 'Home' }], contract: {} }, 3);
  assert.deepEqual(JSON.parse(encode(codec, sent as ReturnType<typeof codec.read>)), {
    ...saved, at: 3, size: 'normal', contract: { ...saved.contract, size: 'normal' }, parts: [{ ...part, name: 'Home' }], partsAt: 3,
  });
});

test('the first estimate starts the count, a new number keeps it and economy mode holds it', () => {
  const start = p.estimate(undefined, { estimate: 1.0 }, 0);
  assert.deepEqual(start, { cents: 100, base: 0, economy: false });
  assert.deepEqual(p.estimate(start, {}, 300), start, 'a call with no number keeps it');
  assert.deepEqual(p.estimate(start, { estimate: null }, 300), start);
  const revised = p.estimate(start, { estimate: 0.8 }, 140);
  assert.deepEqual(revised, { cents: 80, base: 0, economy: false });
  assert.ok(revised && p.passed(revised, 140) && !p.passed({ ...revised, base: 140 }, 140));
  const on = { cents: 100, base: 0, economy: true };
  assert.deepEqual(p.estimate(on, { estimate: 2.5 }, 900), on);
  assert.equal(p.estimate(undefined, { estimate: 0.001 }, 7)?.cents, 1);
  for (const estimate of [0, -3, '5', 1e9]) assert.match(refusal(() => p.estimate(undefined, { estimate }, 0)), /above 0 and at most 10000\./);
  assert.ok(PLAN_DESCRIPTION.includes('estimate'), 'the lead is told to give one for big work');
  assert.equal(made(undefined, { steps: [{ text: 'Build it', state: 'pending' }], estimate: 1 }, 1).estimate, undefined, 'it belongs to the job, not the list');
});

test('a job has passed its estimate only above one and a half times it', () => {
  const e = { cents: 100, base: 40, economy: false };
  assert.deepEqual([40, 189, 190, 191, 10].map((spent) => p.passed(e, spent)), [false, false, false, true, false]);
});

test('a done conclusion reads its requirements and an empty could_not_reach', () => {
  const box = p.wrapUp({
    outcome: 'done', did: 'd', result: 'r', verified: 'v', could_not_reach: 'nothing', assumed: 'metric units',
    requirements: [{ asked: 'blue button', proof: 'npm test' }, { proof: 'no ask' }],
  });
  assert.deepEqual(box.summary, { did: 'd', result: 'r', verified: 'v', requirements: [{ asked: 'blue button', proof: 'npm test' }], assumed: 'metric units' });
  const unreached = p.wrapUp({ outcome: 'done', did: 'd', result: 'r', verified: 'v', could_not_reach: 'the API key' });
  assert.deepEqual([unreached.outcome, unreached.done], ['needsYou', undefined], "what it could not reach is the person's");
});

test('what the agent leaves outside the request is kept apart from what is left of it', () => {
  const caveats = 'No screen reader here; not committed, since it was not asked.';
  const box = p.wrapUp({ outcome: 'done', did: 'd', result: 'r', verified: 'v', left_out: caveats });
  assert.deepEqual([box.summary?.leftOut, box.summary?.notDone, box.outcome], [caveats, undefined, 'done']);
  assert.equal(box.recap, `r. Left out: ${caveats}`);
  assert.equal(p.wrapUp({ outcome: 'done', did: 'd', result: 'r', verified: 'v', left_out: 'None.' }).summary?.leftOut, undefined);
});

test('a status is one short line and a wrap-up question comes with its buttons', () => {
  assert.equal(p.status({ text: ' Fixing the\nlogin page ' }), 'Fixing the login page');
  assert.equal(chars(p.status({ text: 'Checking every screen of the app in all five languages at once' })) <= p.STATUS_CHARS + 1, true);
  refusal(() => p.status({}));
  const base = { did: 'Built the page.', result: 'The page works.', verified: 'Opened it.', ask: 'Ship it?' };
  const box = p.wrapUp({ ...base, outcome: 'done', actions: ['Yes', 'Not yet', 'Later'] });
  assert.deepEqual([box.ask, box.actions, box.done], ['Ship it?', ['Yes', 'Not yet'], true]);
  const bare = p.wrapUp({ ...base, outcome: 'needs_you' });
  assert.deepEqual([bare.ask, bare.actions, bare.done], [undefined, undefined, undefined], 'a question with no button is no question');
  refusal(() => p.wrapUp({ outcome: 'done', did: ' ', result: 'x', verified: 'y' }));
  for (const old of [{ recap: 'Finished', done: true }, { recap: 'Finished' }]) refusal(() => p.wrapUp(old));
  starts(refusal(() => p.wrapUp({ outcome: 'done', did: 'Fixed it.', result: 'Works.' })), 'A done conclusion needs verified');
});

/** Everything shown of a message, and what its block held. */
const played = (trailer: p.Trailer, message: string): { shown: string; payload: p.Payload | undefined } => {
  const prefix = trailer.feed(message);
  const { text, payload } = trailer.finish(prefix);
  return { shown: prefix + text, payload };
};
const valid = (payload: p.Payload | undefined): boolean => {
  if (!payload?.ok) return false;
  p.wrapUp(payload.value);
  return true;
};

test('a trailer streams only visible text and accepts split markers', () => {
  const trailer = new p.Trailer();
  let visible = '';
  for (const part of ['Done.\n<|fa', 'ber-wrap-', 'up|>\n{"outcome":"done","did":"Fixed",', '"result":"Works","verified":"Tests"}\n<|/faber-wrap-up|>']) {
    visible += trailer.feed(part);
    assert.ok(!visible.includes('<|'));
  }
  const { text, payload } = trailer.finish(visible);
  assert.equal(visible + text, 'Done.\n');
  assert.ok(payload?.ok && p.wrapUp(payload.value).done);
});

test('a trailer keeps quoted or nonfinal blocks and rejects bad or missing ones', () => {
  const block = '<|faber-wrap-up|>\n{bad}\n<|/faber-wrap-up|>';
  const trailer = new p.Trailer();
  for (const whole of [`Example:\n${block}\nMore text.`, `\`\`\`text\n${block}\n\`\`\``, 'No block.']) {
    assert.deepEqual(played(trailer, whole), { shown: whole, payload: undefined });
  }
  const bad = played(trailer, `Answer.\n${block}`);
  assert.equal(bad.shown, 'Answer.\n');
  assert.equal(bad.payload?.ok, false);
  const incomplete = played(trailer, 'Answer.\n<|faber-wrap-up|>\n{"outcome":"done","did":"Fixed","result":"Works"}\n<|/faber-wrap-up|>');
  assert.equal(incomplete.shown, 'Answer.\n');
  refusal(() => valid(incomplete.payload));
  const open = played(trailer, 'Working.\n<|faber-wrap-up|>');
  assert.deepEqual(open, { shown: 'Working.\n', payload: { ok: false, error: 'missing closing delimiter' } });
  assert.deepEqual(played(trailer, 'Cut <|faber-w'), { shown: 'Cut ', payload: undefined });
});

test('a trailer strips valid blocks with following text or inline JSON', () => {
  const json = '{"outcome":"blocked","did":"Tried","result":"Waiting"}';
  for (const block of [`<|faber-wrap-up|>\n${json}\n<|/faber-wrap-up|>`, `<|faber-wrap-up|>${json}<|/faber-wrap-up|>`]) {
    const { shown, payload } = played(new p.Trailer(), `Words.\n${block}\nMore words.`);
    assert.equal(shown, 'Words.\n\nMore words.');
    assert.ok(valid(payload));
  }
});

test('a block closed with its opening mark leaves the answer', () => {
  const json = '{"outcome":"blocked","did":"Tried","result":"Waiting"}';
  for (const [block, kept, good] of [
    [`<|faber-wrap-up|>\n${json}\n<|faber-wrap-up|>`, '', true],
    [`<|faber-wrap-up|>\n${json}\n<|/faber-wrap-up|>\n<|faber-wrap-up|>\n`, '\n', true],
    [`<|faber-wrap-up|>\n${json}\n<|/faber-wrap-up|>\nWait.\n<|faber-wrap-up|>`, '\nWait.\n', true],
    ['<|faber-wrap-up|>\nAll good\n<|faber-wrap-up|>', 'All good\n', false],
    ['<|faber-wrap-up|>\nAll good\n<|/faber-wrap-up|>', 'All good\n', false],
    ['<|faber-wrap-up|>\n`parse()` is fixed', '`parse()` is fixed', false],
    ['<|faber-wrap-up|>\n`{a}` is fixed', '`{a}` is fixed', false],
    ['<|faber-wrap-up|>\n```JSON\n{"outcome":', '', false],
    ['<|faber-wrap-up|>\n```rust\nfn a() {}\n```\n<|/faber-wrap-up|>', '```rust\nfn a() {}\n```\n', false],
  ] as const) {
    const { shown, payload } = played(new p.Trailer(), `Words.\n${block}`);
    assert.equal(shown, `Words.\n${kept}`, block);
    assert.ok(payload, block);
    assert.equal(valid(payload), good, block);
  }
});

test('new tools omit wrap_up but legacy calls are recognized', () => {
  for (const tools of [p.codexTools(), p.mcpTools()]) assert.deepEqual(tools.map((tool) => tool.name), ['plan', 'status']);
  assert.equal(p.codexTools()[0]?.type, 'function');
  assert.equal(p.toolOf(p.WRAP_UP), p.WRAP_UP_TOOL);
  assert.equal(p.claudeTool('mcp__faber__wrap_up'), p.WRAP_UP_TOOL);
  assert.deepEqual([p.toolOf('other'), p.claudeTool('plan'), p.claudeTool('mcp__faber__other')], [undefined, undefined, undefined]);
});

test('a step names its files and the steps it waits on, and the plan round trips', () => {
  const list = { steps: [
    { text: 'Build the model', state: 'in_progress', id: 'model', files: ['src/model.rs', './src\\db/', 'src/model.rs'] },
    { text: 'Build the screen', state: 'pending', files: ['ui'], waits: ['model', 'model'] },
    { text: 'Check it', state: 'pending', waits: ['model', 's2'] },
  ] };
  const plan = made(undefined, list, 1);
  assert.deepEqual(ids(plan.steps), ['model', 's2', 's3'], 'an id left out is its position');
  assert.deepEqual(first(plan.steps).files, ['src/model.rs', 'src/db', 'src/model.rs']);
  assert.deepEqual([plan.steps[1]?.waits, plan.steps[2]?.waits], [['model'], ['model', 's2']]);
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan, 'stored and loaded back');
  assert.deepEqual(made(plan, list, 2).steps, plan.steps, 'a rewrite of the same list keeps every id');
  assert.equal(made(plan, { advance: true, evidence: 'Model built' }, 3).steps[1]?.id, 's2');
});

test('a plan stored before ids, files and waits loads and every pending step is ready', () => {
  const old: Plan = JSON.parse('{"steps":[{"text":"Read","state":"done"},{"text":"Fix","state":"pending"},{"text":"Check","state":"pending"}],"at":5}');
  assert.equal(p.ready(old).length, 2);
  assert.equal(made(old, { advance: true, evidence: 'Read the file' }, 6).steps[1]?.state, 'active');
  assert.deepEqual(first(made(undefined, { steps: [{ text: 'Go', state: 'pending' }] }, 1).steps), { id: 's1', text: 'Go', state: 'pending' }, 'nothing empty is written');
});

test('an unknown wait, a wait on itself, a cycle and a repeated id are refused with their keys', () => {
  const wait = (waits: unknown): string => refused({ steps: [{ text: 'A', state: 'pending' }, { text: 'B', state: 'pending', waits }] });
  for (const bad of [['s9'], [7], 's1']) starts(wait(bad), p.UNKNOWN_WAIT);
  starts(wait(['s2']), p.SELF_WAIT);
  const round = refused({ steps: [
    { text: 'A', state: 'pending', waits: ['s3'] },
    { text: 'B', state: 'pending', waits: ['s1'] },
    { text: 'C', state: 'pending', waits: ['s1'] },
    { text: 'D', state: 'pending' },
  ] });
  assert.equal(round, `${p.CYCLE}: s1, s2, s3`, 'the steps that never start, not the ones that do');
  starts(refused({ steps: [{ text: 'A', state: 'pending', id: 's2' }, { text: 'B', state: 'pending' }] }), p.DUPLICATE_ID);
  for (const id of ['two words', 'x'.repeat(25), ' ', '', 3]) starts(refused({ steps: [{ text: 'A', state: 'pending', id }] }), p.BAD_ID);
  starts(refused({ steps: [{ text: '', state: 'pending', id: 'a', waits: ['missing'] }] }), p.NO_TEXT);
});

test('a file stays inside the project and a step names at most twenty', () => {
  const files = (files: unknown): string => refused({ steps: [{ text: 'A', state: 'pending', files }] });
  for (const bad of ['/etc/passwd', '\\\\server\\share\\a', 'C:\\work\\a.rs', 'c:a.rs', '../x', 'src/../../x', 'a\\..\\..\\x', '', './', ' ', '.', 'a'.repeat(201), 3]) {
    starts(files([bad]), p.BAD_FILE);
  }
  starts(files('a.rs'), p.BAD_FILE);
  const steps = (names: string[]): object => ({ steps: [{ text: 'A', state: 'pending', files: names }] });
  assert.equal(first(made(undefined, steps(['a'.repeat(200), '..hidden/x', 'a..b']), 1).steps).files?.length, 3);
  starts(files(range(0, 21).map((i) => `f${i}.rs`)), p.TOO_MANY_FILES);
  made(undefined, steps(range(0, 20).map((i) => `f${i}.rs`)), 1);
});

test('ready follows the waits of the pending steps', () => {
  const plan = made(undefined, { steps: [
    { text: 'A', state: 'in_progress', id: 'a' },
    { text: 'B', state: 'pending', id: 'b' },
    { text: 'C', state: 'pending', id: 'c', waits: ['a'] },
    { text: 'D', state: 'pending', id: 'd', waits: ['b', 'c'] },
  ] }, 1);
  const finish = (n: number): (string | undefined)[] => {
    first(plan.steps, n).state = 'done';
    return ids(p.ready(plan));
  };
  assert.deepEqual(ids(p.ready(plan)), ['b']);
  assert.deepEqual(finish(0), ['b', 'c']);
  finish(1);
  assert.deepEqual(finish(2), ['d']);
  assert.deepEqual(finish(3), []);
});

test('a wave holds the ready steps that share no file with each other or with a running one', () => {
  const plan = made(undefined, { steps: [
    { text: 'A', state: 'pending', id: 'a', files: ['src/db'] },
    { text: 'B', state: 'pending', id: 'b', files: ['src/ui', 'README.md'] },
    { text: 'C', state: 'pending', id: 'c', files: ['SRC/db/model.rs'] },
    { text: 'D', state: 'pending', id: 'd', files: ['src'], waits: ['a'] },
    { text: 'E', state: 'pending', id: 'e' },
    { text: 'F', state: 'pending', id: 'f', files: ['docs'], read: true },
  ] }, 1);
  const [a, b, c, d, e] = plan.steps as [p.PlanStep, p.PlanStep, p.PlanStep, p.PlanStep, p.PlanStep];
  const wave = (): (string | undefined)[] => ids(p.wave(plan));
  assert.deepEqual(wave(), ['a', 'b'], "c is inside a's folder, d waits, e names no files, f only reads");
  assert.deepEqual([p.canStart(plan, 'a'), p.canStart(plan, 'c')], [undefined, undefined]);
  assert.match(p.canStart(plan, 'f') ?? '', /helper/);
  assert.match(p.canStart(plan, 'd') ?? '', /waits/);
  Object.assign(a, { state: 'active', worker: { conversation: 'w' } });
  assert.deepEqual(wave(), ['b'], 'a runs, so c waits for it');
  assert.equal(p.canStart(plan, 'c'), 'the running step a may change SRC/db/model.rs too: start this once a is done');
  assert.match(p.canStart(plan, 'e') ?? '', /^that step names no files, .*running step a/);
  assert.match(p.canStart(plan, 'a') ?? '', /already/);
  a.state = 'done';
  assert.deepEqual(wave(), ['b', 'c'], 'done, a frees its files; d overlaps c, which comes first');
  for (const step of [b, c, d]) step.state = 'done';
  assert.deepEqual(wave(), ['e'], 'a step with no files starts when nothing runs');
  Object.assign(e, { state: 'active', worker: { conversation: 'w' } });
  a.state = 'pending';
  delete a.worker;
  assert.deepEqual(wave(), []);
  assert.match(p.canStart(plan, 'a') ?? '', /^the running step e names no files, .*read: true on e/, 'nothing starts beside a step with no files');
  // On 2026-12-27 a review linked to a reading step kept three independent steps from starting.
  e.read = true;
  assert.deepEqual([wave(), p.canStart(plan, 'a')], [['a'], undefined], 'one that only reads keeps nobody waiting');
  delete e.read;
  assert.deepEqual(p.waveWhere(plan, () => false), []);
});

const delegated = (list: unknown): Plan => {
  const plan = made(undefined, list, 1);
  for (const s of plan.steps) if (s.state !== 'pending') s.worker = { conversation: `conv-${s.id}` };
  return plan;
};

test('a plan sent again keeps the files of a running step and never drops it', () => {
  const step = (text: string, state: string, id: string, files: string[], more = {}): object => ({ text, state, id, files, ...more });
  const before = delegated({ steps: [step('Model', 'in_progress', 'a', ['src/model']), step('Screen', 'pending', 'b', ['ui'])] });
  const send = (...steps: object[]): Plan => {
    const after = made(before, { steps }, 2);
    p.keepWorkers(before, after);
    return after;
  };
  starts(refusal(() => send(step('Model', 'in_progress', 'a', ['ui']), step('Screen', 'pending', 'b', ['src/model']))), p.RUNNING);
  starts(refusal(() => send(step('Screen', 'pending', 'b', ['src/model']))), p.RUNNING);
  starts(refusal(() => p.keepWorkers(before, undefined)), p.RUNNING);
  const after = send(step('Model v2', 'pending', 'a', ['./src//model/']), step('Screen', 'pending', 'b', ['ui']));
  assert.deepEqual([first(after.steps).state, first(after.steps).worker], ['active', first(before.steps).worker]);
  assert.deepEqual(ids(p.wave(after)), ['b']);
  const done = send({ text: 'Model', state: 'done', id: 'a', evidence: 'Model unit tests pass' }, step('Screen', 'pending', 'b', ['src/model']));
  assert.equal(p.wave(done).length, 1, 'done frees the files');
});

test('a new plan never inherits the conversation of a finished step that had its id', () => {
  const before = delegated({ steps: [
    { text: 'Model', state: 'done', id: 's1', files: ['src'], evidence: 'Model built' },
    { text: 'Screen', state: 'done', id: 's2', files: ['ui'], evidence: 'Screen built' },
  ] });
  const after = made(before, { steps: [{ text: 'Something else', state: 'pending' }, { text: 'Screen', state: 'done' }] }, 2);
  p.keepWorkers(before, after);
  assert.deepEqual([first(after.steps).worker, p.canStart(after, 's1')], [undefined, undefined]);
  assert.deepEqual([after.steps[1]?.worker, after.steps[1]?.evidence], [before.steps[1]?.worker, 'Screen built']);
});

test('advance makes a step current and a conversation may still be started for it', () => {
  const start = made(undefined, { steps: [{ text: 'A', state: 'in_progress', files: ['a'] }, { text: 'B', state: 'pending', files: ['b'] }] }, 1);
  const plan = made(start, { advance: true, evidence: 'Built a' }, 2);
  assert.deepEqual([plan.steps[1]?.state, p.canStart(plan, 's2'), ids(p.wave(plan))], ['active', undefined, ['s2']]);
  assert.equal(p.canStart(plan, 's1'), 'that step is already done');
});

test('marking a step done requires evidence and already done steps keep theirs', () => {
  const step = (id: string, text: string, state: string, evidence?: string): object => ({ id, text, state, ...(evidence && { evidence }) });
  assert.equal(
    refused({ steps: [{ text: 'Read the login page', state: 'done' }] }),
    `${p.NO_EVIDENCE}: s1 (Read the login page). Marking a step done needs evidence: what you ran or looked at that shows it is done.`,
  );
  const start = made(undefined, { steps: [step('read', 'Read the login page', 'in_progress'), step('fix', 'Fix the redirect', 'pending')] }, 1);
  for (const evidence of [undefined, '   ']) assert.match(refused({ advance: true, evidence }, start), /noEvidence: read/);
  assert.match(refused({ steps: [step('read', 'Read the login page', 'done'), step('fix', 'Fix the redirect', 'in_progress')] }, start), /noEvidence: read/);
  const plan = made(start, { advance: true, evidence: `  ${'x'.repeat(210)}\nsecond line  ` }, 2);
  const kept = first(plan.steps).evidence;
  assert.ok(kept?.endsWith('…') && chars(kept) === 200);
  const again = (evidence?: string): object => ({ steps: [step('read', 'Read the login page', 'done'), step('fix', 'Fix the redirect', 'done', evidence)] });
  assert.match(refused(again(), plan), /noEvidence: fix/);
  const both = made(plan, again('Ran redirect check.'), 4);
  assert.deepEqual(both.steps.map((s) => s.evidence), [kept, 'Ran redirect check.']);
  starts(refused({ steps: [step('read', 'Publish', 'done')] }, both), p.NO_EVIDENCE);
});

test('two names of one place are kept as one and overlap', () => {
  assert.ok(overlap(['src/État.rs'], ['src/état.rs']) && overlap(['Données'], ['données/x.rs']) && !overlap(['src/état.rs'], ['src/etat.rs']));
  const plan = made(undefined, { steps: [{ text: 'A', state: 'pending', files: ['src/db'] }, { text: 'B', state: 'pending', files: ['src/./db//model.rs', '.\\src\\db\\.\\'] }] }, 1);
  assert.deepEqual(plan.steps[1]?.files, ['src/db/model.rs', 'src/db']);
  assert.deepEqual(ids(p.wave(plan)), ['s1'], "b shares a's folder");
  assert.ok(overlap(['src/./DB//x'], ['src/db/x']));
  for (const bad of ['/src', '//server/share', 'C:/x', './../x', 'src/../../x', '.', './', '//']) assert.equal(pathOf(bad), undefined, bad);
});

test('linked conversations reserve files and cannot be dropped', () => {
  const before = made(undefined, { steps: [
    { text: 'Model', state: 'in_progress', files: ['src'], conversation: 'child' },
    { text: 'Test', state: 'pending', files: ['src/test'] },
  ] }, 1);
  assert.ok(p.canStart(before, 's1') && p.canStart(before, 's2'));
  assert.deepEqual(p.wave(before), []);
  refusal(() => p.keepWorkers(before, undefined));
  const changed = structuredClone(before);
  first(changed.steps).files = ['other'];
  refusal(() => p.keepWorkers(before, changed));
  const linked = structuredClone(before);
  first(linked.steps, 1).conversation = 'other';
  refusal(() => p.checkLinked(linked));
  p.checkLinked(before);
});

test('the plan tool offers the steps fields it reads', () => {
  const step = (planSchema().properties as Record<string, { items: { properties: Record<string, Record<string, unknown>> } }>).steps?.items.properties;
  assert.deepEqual([step?.files?.maxItems, step?.waits?.type, step?.evidence?.type], [p.MAX_FILES, 'array', 'string']);
});

test('the first sentence of a recap ends at its first stop', () => {
  assert.equal(p.firstSentence('The page works again. It was not seen on a phone.'), 'The page works again.');
  assert.equal(p.firstSentence('Version 1.2 is out'), 'Version 1.2 is out');
  assert.equal(p.firstSentence('Pronto! Falta ver no celular.'), 'Pronto!');
});

test("a step's check is kept across updates and advance", () => {
  const start = made(undefined, { steps: [
    { id: 's1', text: 'Fix parser', state: 'in_progress', check: 'cargo test parser' },
    { id: 's2', text: 'Lint', state: 'pending', check: 'npm run lint' },
  ] }, 1);
  const updated = made(start, { steps: [{ id: 's1', text: 'Fix parser', state: 'done', evidence: 'ran' }, { id: 's2', text: 'Lint', state: 'in_progress' }] }, 2);
  const advanced = made(updated, { advance: true, evidence: 'npm run lint' }, 3);
  for (const each of [start, updated, advanced]) assert.deepEqual(each.steps.map((s) => s.check), ['cargo test parser', 'npm run lint']);
});

test('a contract is bounded, kept by advance and replaced with the plan', () => {
  const steps = [{ text: 'Build', state: 'in_progress' }];
  const start = made(undefined, { steps, contract: { extends: 'é'.repeat(400), proof: 'Run checks', target: 'Under 1 second' } }, 1);
  assert.equal(chars(start.contract?.extends), 300);
  assert.equal(start.contract?.proof, 'Run checks');
  const advanced = made(start, { advance: true, evidence: 'Checked' }, 2);
  assert.deepEqual(advanced.contract, start.contract);
  assert.deepEqual(made(advanced, { steps, contract: { new_because: 'Nothing fits' } }, 3).contract, { newBecause: 'Nothing fits' });
  assert.equal(made(start, { steps }, 4).contract, undefined);
  const risky = made(start, { size: 'risky', contract: { proof: 'x' } }, 5);
  assert.deepEqual([risky.size, risky.contract?.size, made(risky, { size: 'normal', steps }, 6).size], ['risky', 'risky', 'risky'], 'never lowered');
  assert.equal(refused({ steps, size: 'big' }), 'Send size as small, normal or risky.');
});

test('a declared batch is kept for the request and its pieces have checks of their own', () => {
  const steps = (check = 'npm test a'): object[] => [{ id: 'a', text: 'A', state: 'pending', check }, { id: 'b', text: 'B', state: 'pending', check: 'npm test b' }];
  const batch = { integratedCheck: ' npm test ', items: { a: { requiredTools: [] }, b: { repeatedPattern: true } } };
  const start = made(undefined, { steps: steps(), contract: { batch } }, 5);
  assert.deepEqual(start.contract, { batch: { integratedCheck: 'npm test', items: { a: {}, b: { repeatedPattern: true } }, changedAfter: { a: 5, b: 5 } } });
  const next = made(start, { steps: steps('npm test a2') }, 9);
  assert.deepEqual(next.contract?.batch?.changedAfter, { a: 9, b: 5 }, 'only the changed piece starts its count again');
  refused({ steps: steps(), contract: { batch: { ...batch, integratedCheck: 'npm run other' } } }, start);
  refused({ steps: [] }, start);
  assert.match(refused({ steps: steps('npm  test'), contract: { batch } }), /distinct from the integrated check/);
  assert.match(refused({ steps: steps(), contract: { batch: { ...batch, items: { a: { odd: 1 } } } } }), /contract\.batch needs/);
  assert.match(refused({ steps: steps(), contract: { batch: { ...batch, integratedCheck: 'a && b' } } }), /one integrated check/);
});
