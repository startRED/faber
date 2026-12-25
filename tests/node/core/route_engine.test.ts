// From engine/tests/route.rs. Its message and next_rung cases belong to model.rs and nudge.rs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at } from '../../../src/core/at.ts';
import * as r from '../../../src/core/route.ts';
import { RUNNABLE } from '../../../src/core/pending_a.ts';
import type { Vendor } from '../../../src/shared/model.ts';

const BOTH: Vendor[] = ['claude', 'codex'];
const NEW = ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'];
const all = () => r.candidates(BOTH, ['gpt-6.2-sol', 'gpt-6-luna']);
const of = (p: r.Profile) => `${p.model} ${p.effort}`;
const row = (model: string, effort: string) => r.PROFILES.find((p) => p.model === model && p.effort === effort)!;
const picked = (kind: string, level: string, confidence: number, from: r.Profile[]) => of(r.choose(kind, level, 'glance', confidence, from)!.profile);

// Short names for the rows the tables name.
const haiku = 'claude-haiku-5-5 medium';
const sonnet = 'claude-sonnet-5-6 low';
const opus = 'claude-opus-5-6 medium';
const terra = 'gpt-6.1-terra low';
const solLow = 'gpt-6.2-sol low';
const sol = 'gpt-6.2-sol xhigh';

test('Antigravity rows, all three providers, and no duplicate or dominated effort', () => {
  const agy = r.PROFILES.filter((p) => p.vendor === 'gemini');
  assert.equal(agy.length, 15);
  for (const [model, scores] of [['gemini-4-neon', [39, 51, 57, 59]], ['gemini-4-hydrogen', [22, 36, 47, 50]], ['gemini-helium', [25, 40, 50, 55]], ['gemini-4-carbon', [50, 53, 55]]] as const) {
    scores.forEach((iq, i) => assert.ok(agy.some((p) => p.model === model && p.effort === ['low', 'medium', 'high', 'xhigh'][i] && p.iq === iq)));
  }
  assert.equal(RUNNABLE.length, 3);
  assert.deepEqual(new Set(r.candidates(['claude', 'codex', 'gemini'], ['gpt-6.2-sol']).map((p) => p.vendor)), new Set(RUNNABLE));
  assert.ok(r.candidates(BOTH, ['gpt-6.2-sol']).every((p) => p.vendor !== 'gemini'));
  assert.ok(!r.PROFILES.some((p) => p.model === 'claude-fable-5-2' && p.effort === 'low'));
  for (const a of r.PROFILES) {
    assert.notEqual(a.effort, 'max');
    for (const b of r.PROFILES.filter((x) => x !== a && x.model === a.model)) {
      assert.notEqual(a.effort, b.effort);
      assert.ok(!(b.iq >= a.iq && b.agent >= a.agent && b.secs <= a.secs && b.cost <= a.cost), `${of(b)} dominates ${of(a)}`);
    }
  }
});

test('measured picks for every kind, level and connected vendor', () => {
  const sets = [r.candidates(['claude'], NEW), r.candidates(['codex'], NEW), r.candidates(BOTH, NEW)];
  const claude = [haiku, sonnet, opus, opus, opus];
  const codex = [terra, solLow, sol, sol, sol];
  for (const kind of r.KINDS.filter((k) => k !== 'visual')) {
    ['easy', 'medium', 'hard', 'expert', 'frontier'].forEach((level, i) => {
      const at = kind === 'math' && level === 'medium' ? 2 : i;
      const want = [claude[at], codex[at], at >= 3 ? claude[at] : codex[at]];
      for (const project of [false, true]) {
        sets.forEach((set, n) => assert.equal(of(r.chooseScoped(kind, level, 'glance', 'tight', 0.9, project, set)!.profile), want[n], `${kind} ${level} ${project} ${n}`));
      }
    });
  }
});

const verdict = (kind: string, difficulty: string, scope: string, check: string, confidence = 0.9): r.Asked => ({ kind, difficulty, scope, check, confidence });

test('the effort ladder inside each conversation model', () => {
  const tasks = [verdict('chat', 'easy', 'tight', 'glance'), verdict('research', 'medium', 'tight', 'glance'), verdict('code', 'hard', 'tight', 'machine'),
    verdict('code', 'hard', 'open', 'machine'), verdict('code', 'hard', 'open', 'blind')];
  for (const [model, efforts] of [['claude-fable-5-2', 'medium medium medium medium high'], ['claude-opus-5-6', 'medium medium medium medium medium'],
    ['claude-sonnet-5-6', 'low low high high xhigh'], ['gpt-6.2-sol', 'low low xhigh xhigh xhigh'], ['gpt-6.1-terra', 'low medium xhigh xhigh xhigh']] as const) {
    const current = row(model, model === 'claude-fable-5-2' ? 'medium' : 'low');
    efforts.split(' ').forEach((effort, i) => assert.equal(of(r.chooseEffort(at(tasks, i), false, current)!.profile), `${model} ${effort}`, `${model} ${i}`));
  }
});

test('only confident visible work lowers an effort, and the model never changes', () => {
  const current = row('gpt-6.2-sol', 'high');
  const easy = verdict('chat', 'easy', 'tight', 'glance');
  const low = r.chooseEffort(easy, false, current)!.profile;
  assert.equal(of(low), 'gpt-6.2-sol low');
  for (const v of [{ ...easy, confidence: 0.69 }, { ...easy, check: 'blind' }]) assert.equal(r.chooseEffort(v, false, current)!.profile, current);
  assert.equal(r.chooseEffort({ ...easy, confidence: 0.7 }, false, current)!.profile, low);
  const hard = { ...easy, kind: 'code', difficulty: 'hard', scope: 'open' };
  assert.equal(r.chooseEffort(hard, true, low)!.profile.effort, 'xhigh');
  assert.equal(r.chooseEffort({ ...hard, check: 'blind' }, true, low)!.profile.effort, 'xhigh');
  let held = row('gpt-6.2-sol', 'medium');
  for (let i = 0; i < 10; i++) {
    held = r.chooseEffort(i % 2 === 0 ? verdict('code', 'hard', 'open', 'machine') : easy, true, held)!.profile;
    assert.equal(held.model, 'gpt-6.2-sol');
  }
  assert.equal(of(r.chooseEffort(verdict('code', 'hard', 'open', 'blind'), true, row('gpt-6.1-terra', 'low'))!.profile), 'gpt-6.1-terra xhigh');
});

test('each task goes to the cheapest model that clears its bar', () => {
  const list = ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'];
  const newer = r.candidates(['codex'], list);
  assert.equal(picked('code', 'hard', 0.9, newer), sol);
  assert.ok(newer.some((p) => p.model === 'gpt-6.2-astra'));
  assert.ok(picked('code', 'hard', 0.9, r.candidates(['codex'], list.slice(2))).startsWith('gpt-6.1-sol '));
  for (const [kind, level, want] of [['chat', 'easy', solLow], ['code', 'easy', solLow], ['writing', 'medium', solLow], ['code', 'medium', solLow], ['math', 'medium', sol], ['research', 'hard', sol], ['code', 'hard', sol]] as const) {
    assert.equal(picked(kind, level, 0.9, all()), want, `${kind} ${level}`);
  }
  const older = ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'];
  const both = r.candidates(BOTH, older);
  assert.equal(picked('writing', 'medium', 0.9, both), 'gpt-6.1-terra medium');
  assert.equal(picked('code', 'medium', 0.9, both), 'gpt-6.1-terra medium');
  assert.equal(picked('code', 'hard', 0.9, both), opus);
  assert.equal(picked('code', 'easy', 0.9, r.candidates(['codex'], older)), terra);
  assert.equal(picked('chat', 'easy', 0.3, all()), solLow);
  assert.equal(picked('code', 'medium', 0.3, all()), sol);
  const claude = r.candidates(['claude'], []);
  assert.equal(picked('code', 'hard', 0.9, claude), opus);
  assert.equal(picked('chat', 'easy', 0.9, claude), haiku);
  const luna = r.candidates(['codex'], ['gpt-6-luna']);
  assert.deepEqual(luna.map(of), ['gpt-6-luna high', 'gpt-6-luna medium']);
  assert.equal(picked('code', 'hard', 0.9, luna), 'gpt-6-luna high');
});

test('the router sees no model or company name, and the guide names each level of work', () => {
  const seen = `${r.INSTRUCTIONS}\n${r.question('Fix the failing test in my Rust project', 0)}`.toLowerCase().split(/[^\p{Alphabetic}\p{N}]/u);
  for (const name of ['claude', 'anthropic', 'fable', 'opus', 'sonnet', 'haiku', 'gpt', 'openai', 'codex', 'chatgpt', 'sol', 'luna']) assert.ok(!seen.includes(name), name);
  const text = r.INSTRUCTIONS;
  assert.ok(Array.from(text).length < 2600);
  const between = (from: string, to: string) => text.slice(text.indexOf(from) + from.length).split(to, 1).join('');
  for (const [level, next, examples] of [
    ['easy:', 'medium:', 'greeting|short fact|sorting|tagging|extracting|summarising text already given|finding a file|reading a log|one-line rewrite|rename|simple arithmetic'],
    ['medium:', 'hard:', 'everyday document|email|slide|spreadsheet|translation|well-scoped code|named bug|one function or file|clear spec|small script|routine investigation|review|explanation'],
    ['hard:', 'scope:', 'engineering across several files|bug with no known cause|feature that touches several parts|reviewing a large change|reading many screenshots|operating a computer|financial model|document built from many sources|proof|subtle mistake is costly|concurrency|security|legal|medical|money'],
  ] as const) {
    for (const example of examples.split('|')) assert.ok(between(level, next).includes(example), `${level} ${example}`);
  }
  for (const words of ['judge what the work is, not how long the message is', 'When two levels fit, choose the harder one', 'writing (texts, emails, documents, slides, spreadsheets', 'A clear spec does not make a migration or a major refactor tight']) assert.ok(text.includes(words), words);
  const [tight = '', open = ''] = between('scope:', 'check:').split('open (');
  for (const w of ['stated in one sentence', 'clear steps to reproduce', 'one file or function', 'spec', 'one deliverable', 'already decided']) assert.ok(tight.includes(w), w);
  for (const w of ['explore and decide', 'choices nobody has written down', 'milestones', 'migration', 'major refactor', 'deep research']) assert.ok(open.includes(w), w);
  assert.ok(!open.includes('many files'));
});

test('the answer names the reason, a verdict is required, and a conversation never moves down', () => {
  const chosen = r.pick(r.read('Sure.\n{"kind":"writing","difficulty":"easy","confidence":0.9}', all())!);
  assert.deepEqual([chosen.vendor, chosen.model, chosen.reason], ['codex', 'gpt-6.2-sol', 'reason.route.writing.easy']);
  assert.equal(r.read('I think it is easy', all()), null);
  assert.equal(r.read('{"kind":"chat","difficulty":"trivial","confidence":1}', all()), null);
  const chat = r.choose('chat', 'easy', 'glance', 0.9, r.candidates(['codex'], ['gpt-6.2-sol', 'gpt-6-luna']))!;
  const current = (model: string, effort: 'medium' | 'high') => ({ vendor: 'codex' as const, model, effort, reason: '', pace: null });
  assert.ok(r.weakerThan(chat, current('gpt-6.2-sol', 'high')));
  assert.ok(!r.weakerThan(chat, current('gpt-6-luna', 'medium')) && !r.weakerThan(chat, current('gpt-6.1-astra', 'medium')));
});

test('blind verdicts raise only where quality matters, one step, never cheaper', () => {
  const checked = (kind: string, level: string, check: string, confidence: number) => r.choose(kind, level, check, confidence, all())!;
  for (const kind of ['code', 'math', 'research']) {
    assert.equal(of(checked(kind, 'medium', 'blind', 0.9).profile), of(checked(kind, 'hard', 'glance', 0.9).profile));
    for (const level of ['medium', 'hard']) assert.equal(of(checked(kind, level, 'blind', 0.3).profile), of(checked(kind, level, 'glance', 0.3).profile));
  }
  const two = r.candidates(BOTH, ['gpt-6.2-sol', 'gpt-6.1-terra']);
  assert.notEqual(of(r.choose('code', 'medium', 'blind', 0.9, two)!.profile), of(r.choose('code', 'medium', 'glance', 0.9, two)!.profile));
  for (const kind of r.KINDS) for (const level of r.LEVELS) for (const confidence of [0.3, 0.9]) {
    const glance = checked(kind, level, 'glance', confidence);
    const blind = checked(kind, level, 'blind', confidence);
    assert.ok(blind.profile.cost >= glance.profile.cost);
    assert.ok(blind.profile.iq > glance.profile.iq || (blind.profile.iq === glance.profile.iq && blind.profile.agent >= glance.profile.agent));
    assert.equal(checked(kind, level, 'machine', confidence).profile, glance.profile);
    assert.equal(r.pick(blind).reason, r.pick(glance).reason);
    if (['chat', 'writing', 'image', 'other'].includes(kind)) assert.equal(blind.profile, checked(kind, level, 'glance', confidence).profile);
  }
  const line = (extra: string) => `{"kind":"research","difficulty":"medium"${extra},"confidence":0.9}`;
  assert.deepEqual(['', ',"check":"nonsense"', ',"check":"blind"'].map((x) => r.asked(line(x))!.check), ['glance', 'glance', 'blind']);
});

test('open medium work starts on the everyday model and well-defined work on the smaller one', () => {
  const sets = [r.candidates(BOTH, NEW), r.candidates(['claude'], NEW), r.candidates(['codex'], NEW)];
  for (const [kind, scope, check, ...want] of [
    ['writing', 'tight', 'glance', solLow, sonnet, solLow], ['writing', 'open', 'glance', sol, opus, sol],
    ['code', 'tight', 'machine', solLow, sonnet, solLow], ['code', 'open', 'machine', sol, opus, sol],
    ['research', 'tight', 'glance', solLow, sonnet, solLow], ['research', 'open', 'glance', sol, opus, sol],
    ['research', 'open', 'blind', opus, opus, sol], ['other', 'open', 'glance', sol, opus, sol],
    ['chat', 'tight', 'glance', solLow, sonnet, solLow], ['chat', 'open', 'glance', solLow, sonnet, solLow],
  ] as const) {
    sets.forEach((set, i) => assert.equal(of(r.chooseScoped(kind, 'medium', check, scope, 0.9, false, set)!.profile), want[i], `${kind} ${scope} ${i}`));
  }
  for (const set of sets) {
    for (const kind of r.KINDS) {
      assert.equal(r.chooseScoped(kind, 'easy', 'glance', 'open', 0.9, false, set)!.profile, r.chooseScoped(kind, 'easy', 'glance', 'tight', 0.9, false, set)!.profile);
    }
    assert.equal(r.chooseScoped('math', 'medium', 'machine', 'open', 0.9, false, set)!.profile, r.chooseScoped('math', 'medium', 'machine', 'tight', 0.9, false, set)!.profile);
  }
  const open = verdict('writing', 'medium', 'open', 'glance');
  for (const [model, tight, wide, cleared] of [['claude-opus-5-6', 'medium', 'medium', true], ['gpt-6.2-sol', 'low', 'high', true], ['claude-sonnet-5-6', 'low', 'high', true], ['gpt-6.1-terra', 'medium', 'high', false]] as const) {
    const now = row(model, 'low');
    assert.equal(r.chooseEffort({ ...open, scope: 'tight' }, false, now)!.profile.effort, tight, model);
    const routed = r.chooseEffort(open, false, now)!;
    assert.deepEqual([routed.profile.effort, r.clearsBar(routed), routed.scope], [wide, cleared, 'open'], model);
  }
  for (const [model, v] of [['gpt-6.1-terra', { ...open, kind: 'research', check: 'blind' }], ['gpt-6.1-terra', { ...open, kind: 'code', difficulty: 'hard', scope: 'tight' }], ['claude-haiku-5-5', open]] as const) {
    assert.equal(r.chooseEffort(v, false, row(model, 'low'))!.profile.effort, 'xhigh');
  }
});

test('the scoped and the makers tables', () => {
  const sets = [r.candidates(BOTH, NEW), r.candidates(['claude'], NEW), r.candidates(['codex'], NEW)];
  for (const [kind, difficulty, scope, check, project, ...want] of [
    ['chat', 'easy', 'tight', 'glance', false, terra, haiku, terra], ['writing', 'medium', 'tight', 'glance', false, solLow, sonnet, solLow],
    ['research', 'hard', 'tight', 'glance', false, sol, opus, sol], ['research', 'hard', 'open', 'blind', false, opus, opus, sol],
    ['code', 'easy', 'tight', 'machine', false, terra, haiku, terra], ['code', 'medium', 'tight', 'machine', false, solLow, sonnet, solLow],
    ['code', 'hard', 'tight', 'machine', false, sol, opus, sol], ['code', 'hard', 'tight', 'blind', false, opus, opus, sol],
    ['code', 'hard', 'open', 'machine', false, opus, opus, sol], ['code', 'hard', 'open', 'blind', false, opus, opus, sol],
    ['math', 'medium', 'tight', 'machine', false, sol, opus, sol], ['research', 'hard', 'open', 'machine', true, opus, opus, sol],
  ] as [string, string, string, string, boolean, ...string[]][]) {
    sets.forEach((set, i) => {
      const at = (p: boolean) => of(r.chooseScoped(kind, difficulty, check, scope, 0.9, p, set)!.profile);
      assert.equal(at(project), want[i], `${kind} ${difficulty} ${scope} ${check} ${i}`);
      if (kind === 'code') assert.equal(at(true), at(false));
    });
  }
  for (const line of ['{"difficulty":"hard"}', '{"difficulty":"hard","scope":"unknown"}', '{"difficulty":"hard","scope":null}']) assert.equal(r.asked(line)!.scope, 'tight');
  // The makers' task table (2026-11-11), as [Claude only, Codex only, both].
  const vendors = [r.candidates(['claude'], NEW), r.candidates(['codex'], NEW), r.candidates(BOTH, NEW)];
  const easy = [haiku, terra, terra];
  const small = [sonnet, solLow, solLow];
  const hard = [opus, sol, sol];
  const top = [opus, sol, opus];
  for (const [kind, difficulty, scope, check, want] of [
    ['research', 'easy', 'tight', 'machine', easy], ['code', 'easy', 'tight', 'machine', easy], ['chat', 'easy', 'tight', 'glance', easy],
    ['chat', 'medium', 'tight', 'glance', small], ['code', 'medium', 'tight', 'machine', small], ['research', 'medium', 'tight', 'machine', small],
    ['writing', 'medium', 'tight', 'glance', small], ['code', 'hard', 'tight', 'machine', hard], ['image', 'hard', 'tight', 'glance', hard],
    ['writing', 'hard', 'tight', 'blind', hard], ['code', 'hard', 'open', 'machine', top], ['research', 'hard', 'open', 'blind', top],
    ['math', 'hard', 'open', 'blind', top], ['code', 'hard', 'open', 'blind', top], ['writing', 'hard', 'open', 'blind', top],
    ['research', 'medium', 'tight', 'blind', hard], ['code', 'hard', 'tight', 'blind', top],
  ] as const) {
    vendors.forEach((set, i) => assert.equal(of(r.chooseScoped(kind, difficulty, check, scope, 0.9, false, set)!.profile), want[i], `${kind} ${difficulty} ${scope} ${check} ${i}`));
  }
  const luna = r.candidates(['codex'], ['gpt-6-luna']);
  for (const kind of ['research', 'code']) {
    const p = r.chooseScoped(kind, 'medium', 'machine', 'tight', 0.9, false, luna)!.profile;
    assert.deepEqual([p.model, p.effort, p.iq, p.agent, p.secs, p.cost], ['gpt-6-luna', 'high', 19, 12, 310, 0.106]);
  }
});

test('frontier steps to summit only with spare quota or learning, and summit stops', () => {
  const rows = r.candidates(BOTH, NEW);
  const spare: r.FactorOf = () => ({ ...r.NEUTRAL, m: 0.01 });
  const none: r.FactorOf = () => r.NEUTRAL;
  const noStep: r.FactorOf = () => ({ ...r.NEUTRAL, stepOk: false });
  const base = r.chooseScoped('code', 'hard', 'blind', 'open', 0.2, true, rows)!;
  assert.equal(of(base.profile), opus);
  const paced = r.choosePacedScoped('code', 'hard', 'blind', 'open', 0.2, true, rows, spare)!;
  assert.deepEqual([paced.profile.effort, paced.pace?.kind], ['high', 'step']);
  assert.equal(r.lifted(paced, rows, spare), paced);
  const learned = r.lifted(base, rows, none);
  assert.deepEqual([learned.profile.effort, learned.pace?.kind], ['high', 'learned']);
  assert.equal(r.choosePacedScoped('code', 'hard', 'blind', 'open', 0.2, true, rows, noStep)!.profile, base.profile);
  assert.equal(r.lifted(base, rows, noStep), base);
  for (const kind of ['code', 'math', 'research']) {
    const summit = r.chooseScoped(kind, 'summit', 'machine', 'tight', 0.9, true, rows)!;
    assert.deepEqual([summit.profile.iq, summit.profile.agent], [61, 60]);
    assert.equal(r.choosePacedScoped(kind, 'summit', 'machine', 'tight', 0.9, true, rows, spare)!.profile, summit.profile);
    assert.equal(r.lifted(summit, rows, spare), summit);
    const frontier = r.chooseScoped(kind, 'hard', 'blind', 'open', 0.9, false, rows)!;
    assert.equal(frontier.profile.effort, 'medium');
    assert.equal(r.choosePacedScoped(kind, 'hard', 'blind', 'open', 0.9, false, rows, spare)!.profile.effort, 'high');
    assert.equal(r.lifted(frontier, rows, none).profile.effort, 'high');
    assert.equal(r.lifted(frontier, rows, () => ({ ...r.NEUTRAL, m: 4 })), frontier);
  }
});
