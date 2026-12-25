import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at } from '../../../src/core/at.ts';
import { readFileSync } from 'node:fs';
import * as r from '../../../src/core/route.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { LOW_M } from '../../../src/core/budget.ts';

const claude = () => r.candidates(['claude'], []);
const model = (p: r.Profile) => [p.model, p.effort];
const family = (p: r.Profile | null) => p && p.model.split('-')[1];

test('a later turn is judged by what it does and the words of the person win', () => {
  const turn = (text: string, byFaber: boolean, underWay: boolean, openHard: boolean, project = true) =>
    r.turnRole({ text, byFaber, project, underWay, openHard }, 'claude');
  const carry = 'pode continuar agora sozinho as tarefas que vc tava fazendo e conduzindo tudo sozinho até o shipping pronto';
  assert.equal(turn(carry, false, true, false), 'conducting');
  assert.equal(turn('', true, true, false), 'conducting');
  assert.equal(turn('design the sync layer', false, false, true), 'planning');
  assert.equal(turn('resolve the schema conflict across all workers', false, true, true), 'planning');
  assert.equal(turn('continue', true, true, true), 'conducting');
  assert.equal(turn('a question', false, false, false), null);
  const picked = turn('use opus 5.5 no alto', false, true, false) as { named: r.Profile };
  assert.deepEqual(model(picked.named), ['claude-opus-5-6', 'high']);
  assert.deepEqual(model((turn('Use o Fable', false, true, false) as { named: r.Profile }).named), ['claude-fable-5-2', 'medium']);
  assert.equal(turn('faz mais barato', false, false, false), null);
  assert.equal(r.turnRole({ text: 'o sol nasceu', byFaber: false, project: true, underWay: false, openHard: false }, 'codex'), null);
  assert.equal(turn(carry, false, true, true, false), null, 'Chat keeps its rules');
  assert.equal(turn('é'.repeat(281), false, true, false), null);
  assert.equal(turn('é'.repeat(280), false, true, false), 'conducting');
});

test('only an explicit ask names a model, in the five languages', () => {
  const none = ['não use o opus', "don't use opus", 'no uses el opus', "n'utilise pas opus", 'nicht mit opus', 'write a haiku',
    'add a sonnet generator', 'fix src/fable.ts', 'use opus.config', 'use o `src/fable.ts`', 'the opus is done',
    'a page with haiku examples', 'uma página com haiku', 'un poema con haiku', 'une page avec haiku', 'eine Seite mit haiku'];
  for (const text of none) assert.equal(r.named(text, 'claude'), null, text);
  for (const [text, want] of [['use o opus', 'opus'], ['Use opus 5.5 high', 'opus'], ['não use o opus, use o sonnet', 'sonnet'],
    ['no projeto use o haiku', 'haiku'], ['mude para o sonnet', 'sonnet'], ['switch to haiku', 'haiku'], ['usa el opus', 'opus'],
    ['cambia a sonnet', 'sonnet'], ['passe à opus', 'opus'], ['utilise haiku', 'haiku'], ['wechsle zu sonnet', 'sonnet'],
    ['nimm opus', 'opus'], ['modelo fable', 'fable']] as const) {
    assert.equal(family(r.named(text, 'claude')), want, text);
  }
});

test('the fifteen percent rule only moves a pick to a stronger row for a little more', () => {
  const models = ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'];
  let changed = 0;
  let unchanged = 0;
  for (const vendors of [['claude'], ['codex'], ['claude', 'codex']] as Vendor[][]) {
    const pool = r.candidates(vendors, models);
    for (const kind of r.KINDS.filter((k) => k !== 'visual')) {
      for (const level of ['easy', 'medium', 'hard', 'expert', 'frontier']) {
        for (const project of [false, true]) {
          const floor = r.bar(kind, level, project);
          const clears = (p: r.Profile) => p.iq >= floor[0] && p.agent >= floor[1];
          const fast = kind === 'chat' && (level === 'easy' || level === 'medium') && pool.some((p) => clears(p) && p.secs <= r.CHAT_SECS);
          const plain = pool.filter((p) => clears(p) && (!fast || p.secs <= r.CHAT_SECS)).sort((a, b) => a.cost - b.cost || a.secs - b.secs)[0]
            ?? r.strongest(pool)!;
          const picked = r.chooseScoped(kind, level, 'glance', 'tight', 0.9, project, pool)!.profile;
          if (picked.model === plain.model && picked.effort === plain.effort) unchanged++;
          else {
            changed++;
            assert.ok(picked.iq >= plain.iq && picked.agent >= plain.agent, `${kind} ${level}`);
            assert.ok(Math.fround(picked.cost) <= Math.fround(plain.cost) * r.QUALITY_PRICE_PREMIUM, `${kind} ${level}`);
          }
        }
      }
    }
  }
  assert.equal(changed + unchanged, 210);
  assert.ok(changed > 0 && unchanged > 0);
});

test('the quality premium uses quota weights and read cost across vendors', () => {
  const pool = r.candidates(['codex', 'claude'], ['gpt-6.1-terra', 'gpt-6.2-sol']);
  for (const [weight, name, effort] of [[1.05, 'gpt-6.2-sol', 'low'], [1.1, 'gpt-6.1-terra', 'medium']] as const) {
    for (const sol of [{ ...r.NEUTRAL, m: weight, stepOk: false }, { ...r.NEUTRAL, w: weight, stepOk: false }]) {
      const found = r.cheapest('code', 'medium', pool, (p) => (p.model === 'gpt-6.2-sol' ? sol : r.NEUTRAL), false, true)!;
      assert.deepEqual(model(found.profile), [name, effort]);
      assert.ok(found.price > 0.203 && found.price <= 0.204 * 1.15);
    }
  }
  const spare = r.cheapest('code', 'hard', pool, (p) => ({ ...r.NEUTRAL, m: p.vendor === 'claude' ? 0.46 : 1, stepOk: false }), false, false)!;
  assert.deepEqual(model(spare.profile), ['claude-opus-5-6', 'medium']);
  assert.ok(spare.price > 0.648 && spare.price <= 0.648 * 1.15);
  const read = r.cheapest('code', 'medium', pool, (p) => ({ ...r.NEUTRAL, read: p.model === 'gpt-6.1-terra' ? 0.17 : 0 }), false, true)!;
  assert.equal(read.profile.model, 'gpt-6.2-sol');
});

test('the premium needs both scores, the price bound and the time cap, then breaks ties', () => {
  const base = r.PROFILES.find((p) => p.model === 'gpt-6.2-sol' && p.effort === 'high')!;
  const better = { ...base, iq: 53, agent: 51, cost: base.cost * 1.1 };
  const pick = (...rows: r.Profile[]) => r.cheapest('code', 'hard', rows, () => r.NEUTRAL, false, false)!.profile;
  assert.equal(pick(base, better), better);
  for (const worse of [{ ...better, agent: base.agent - 1 }, { ...better, iq: base.iq - 1 }, { ...better, cost: base.cost * 1.151 }, { ...better, secs: 1201 }]) {
    assert.equal(pick(base, worse), base);
  }
  const faster = { ...better, secs: better.secs - 1 };
  const cheaper = { ...better, cost: better.cost - 0.001 };
  const strongest = { ...base, iq: 55, agent: 53, cost: base.cost * 1.14 };
  assert.equal(pick(base, better, strongest), strongest);
  assert.equal(pick(base, better, faster, cheaper), cheaper);
  assert.equal(pick(base, better, faster), faster);
  assert.equal(pick(base, faster, better), faster);
});

test('ties follow Rust: the strongest is the last, the cheapest the first', () => {
  const a = at(r.PROFILES, 0);
  const b = { ...a, model: 'other' };
  assert.equal(r.strongest([a, b]), b);
  assert.equal(r.cheapest('chat', 'easy', [a, b], () => r.NEUTRAL, false, false)!.profile, a);
});

test('chat prefers rows within its time only when one clears its own bar', () => {
  const own = r.choose('chat', 'medium', 'glance', 0.9, claude())!.profile;
  assert.deepEqual(model(own), ['claude-sonnet-5-6', 'low']);
  const slow = claude().map((p) => ({ ...p, secs: p.secs + r.CHAT_SECS }));
  assert.equal(r.choose('chat', 'medium', 'glance', 0.9, slow)!.profile.model, own.model);
  const quick = { ...own, secs: r.CHAT_SECS - 1, cost: own.cost * 3 };
  assert.equal(r.choose('chat', 'medium', 'glance', 0.9, [...slow, quick])!.profile, quick);
  for (const kind of r.KINDS.filter((k) => k !== 'chat')) {
    const row = r.choose(kind, 'medium', 'glance', 0.9, claude())!.profile;
    assert.deepEqual(model(row), kind === 'math' ? ['claude-opus-5-6', 'medium'] : ['claude-sonnet-5-6', 'low'], kind);
  }
});

test('verdicts stop at frontier and only the step paths reach summit', () => {
  for (const kind of r.KINDS) {
    assert.deepEqual(r.nextBar(kind, 'frontier', false), [61, 60]);
    assert.deepEqual(r.nextBar(kind, 'summit', true), [61, 60]);
    for (const difficulty of r.LEVELS) for (const scope of [...r.SCOPES, ...r.BEST_SCOPES]) for (const check of r.CHECKS) {
      for (const confidence of [0.2, 0.9]) assert.notEqual(r.levelOf(kind, difficulty, check, scope, confidence), 'summit');
    }
  }
  assert.equal(r.capSecs('research', 'hard'), 600);
  for (const level of ['expert', 'frontier']) assert.deepEqual([r.capSecs('research', level), r.capSecs('writing', level)], [1200, 600]);
});

const neutral = () => r.NEUTRAL;

test('a visual build asking for the best runs on Opus high, never on the top model', () => {
  const line = '{"kind":"visual","difficulty":"hard","check":"glance","scope":"open","best":true,"confidence":0.9}';
  const best = r.asked(line)!;
  assert.deepEqual([best.kind, best.scope], ['visual', 'open best']);
  assert.equal(r.asked(line.replace('true', 'false'))!.scope, 'open');
  assert.equal(r.asked(line.replace('"best":true,', ''))!.scope, 'open');
  const pick = (a: r.Asked, project: boolean) => model(r.choosePacedScoped(a.kind, a.difficulty, a.check, a.scope, a.confidence, project, claude(), neutral)!.profile);
  for (const project of [false, true]) {
    assert.deepEqual(pick(best, project), ['claude-opus-5-6', 'high']);
    assert.deepEqual(pick(r.asked(line.replace('true', 'false'))!, project), ['claude-opus-5-6', 'medium']);
    for (const confidence of [0.2, 0.9]) for (const check of r.CHECKS) {
      assert.notEqual(pick({ ...best, confidence, check }, project)[0], 'claude-fable-5-2');
    }
  }
  const code = { ...best, kind: 'code', scope: 'open' };
  assert.deepEqual(pick(code, true), ['claude-opus-5-6', 'medium']);
  assert.deepEqual(pick({ ...code, scope: 'open best' }, true), ['claude-opus-5-6', 'high']);
  const writing = { ...best, kind: 'writing', difficulty: 'medium', scope: 'tight' };
  assert.deepEqual(pick(writing, false), ['claude-sonnet-5-6', 'low']);
  assert.deepEqual(pick({ ...writing, scope: 'tight best' }, false), ['claude-sonnet-5-6', 'medium']);
});

test('visual work is led by Opus when Claude has room and by Sol with a note when it does not', () => {
  const both = r.candidates(['claude', 'codex'], ['gpt-6.2-sol', 'gpt-6.1-terra']);
  const codex = both.filter((p) => p.vendor === 'codex');
  const route = (scope: string, factor: r.FactorOf) => {
    const x = r.choosePacedScoped('visual', 'hard', 'glance', scope, 0.9, true, both, factor)!;
    return [x.profile.model, x.profile.effort, x.pace && `${x.pace.kind} ${x.pace.vendor}`];
  };
  assert.deepEqual(route('open', neutral), ['claude-opus-5-6', 'medium', null]);
  assert.deepEqual(route('open best', neutral), ['claude-opus-5-6', 'high', null]);
  assert.equal(r.chooseScoped('visual', 'hard', 'glance', 'open', 0.9, true, both)!.profile.model, 'claude-opus-5-6');
  assert.equal(route('open', (p) => ({ ...r.NEUTRAL, m: p.vendor === 'codex' ? 0.2 : 1 }))[0], 'claude-opus-5-6');
  assert.deepEqual(route('open', (p) => (p.vendor === 'claude' ? { ...r.NEUTRAL, m: 3, stepOk: false } : r.NEUTRAL)), ['gpt-6.2-sol', 'xhigh', 'low claude']);
  assert.equal(route('open', (p) => ({ ...r.NEUTRAL, m: p.vendor === 'claude' ? LOW_M : 1 }))[2], 'fast claude');
  const gated = r.choosePacedScoped('visual', 'hard', 'glance', 'open', 0.9, true, codex, neutral)!;
  assert.equal(gated.profile.model, 'gpt-6.2-sol');
  assert.deepEqual(r.limitNote(gated, both), { kind: 'low', vendor: 'claude' });
  assert.equal(r.limitNote(gated, codex), null);
  assert.equal(r.choosePacedScoped('code', 'hard', 'glance', 'tight', 0.9, true, both, neutral)!.profile.model, 'gpt-6.2-sol');
});

test('one read parses the unified fields and falls back for legacy router JSON', () => {
  const unified = r.oneRead('{"kind":"code","difficulty":"hard","check":"machine","scope":"open","best":false,"confidence":0.92,"size":"large","risk":"high","new_subject":true,"clarify":"ask","question":"Which payment provider should we use?","title":"\\"Add admin checkout auth flow extra words\\"","limits":["no paid API"]}')!;
  assert.deepEqual([unified.asked.kind, unified.size, unified.risk, unified.newSubject], ['code', 'large', 'high', true]);
  assert.deepEqual(unified.clarify, { ask: 'Which payment provider should we use?' });
  assert.equal(unified.title, 'Add admin checkout auth flow extra');
  const legacy = '{"kind":"code","difficulty":"easy","check":"glance","scope":"tight","best":false,"confidence":0.9}';
  const old = r.oneRead(legacy)!;
  assert.deepEqual([old.size, old.risk, old.newSubject, old.clarify, old.title], ['small', 'low', false, 'clear', null]);
  assert.deepEqual(r.asked(legacy), old.asked);
  const nulls = r.oneRead('{"kind":"code","difficulty":"medium","check":"machine","scope":"tight","best":false,"confidence":0.8,"size":null,"risk":null,"new_subject":null,"clarify":null,"question":null,"title":null}')!;
  assert.deepEqual([nulls.asked.difficulty, nulls.clarify], ['medium', 'clear']);
  for (const bad of ['} text {', '}{', '{"difficulty":"easy","kind":null}', '{"difficulty":"easy","confidence":"1"}', '{"kind":"code"}']) {
    assert.equal(r.oneRead(bad), null, bad);
  }
});

test('quota that leaves out every model clearing the bar is said, a plan without them is not', () => {
  const haiku = claude().filter((p) => p.model === 'claude-haiku-5-5');
  const x = r.chooseScoped('code', 'hard', 'glance', 'tight', 0.9, true, haiku)!;
  assert.deepEqual(model(x.profile), ['claude-haiku-5-5', 'xhigh']);
  assert.deepEqual(r.limitNote(x, claude()), { kind: 'limit', vendor: 'claude' });
  assert.equal(r.limitNote(x, haiku), null);
  assert.equal(r.limitNote(r.chooseScoped('code', 'hard', 'glance', 'tight', 0.9, true, claude())!, claude()), null);
});

test('effort moves inside the held model, and learning lifts one rung', () => {
  const sonnet = r.PROFILES.find((p) => p.model === 'claude-sonnet-5-6' && p.effort === 'high')!;
  const verdict = { kind: 'code', difficulty: 'medium', check: 'blind', scope: 'open', confidence: 0.9 };
  assert.equal(r.chooseEffort(verdict, true, sonnet)!.profile.effort, 'high');
  const easy = { ...verdict, difficulty: 'easy', scope: 'tight' };
  assert.equal(r.chooseEffort(easy, true, sonnet)!.profile, sonnet, 'a blind reduction keeps the effort');
  const base = r.chooseScoped('code', 'medium', 'glance', 'tight', 0.9, true, claude())!;
  const up = r.lifted(base, claude(), neutral);
  assert.equal(up.pace?.kind, 'learned');
  assert.ok(up.profile.iq > base.profile.iq || up.profile.agent > base.profile.agent);
  assert.equal(r.lifted({ ...base, kind: 'visual' }, claude(), neutral).pace, null);
  assert.ok(r.weakerThan(base, r.pick(up)) && !r.weakerThan(up, r.pick(base)));
  assert.equal(r.pick(base).reason, 'reason.route.code.medium');
});

test('reading a long request costs by the token, cached on the model that holds it', () => {
  const neon = r.PROFILES.find((p) => p.model === 'gemini-4-neon')!;
  assert.ok(r.readCost(neon, { fresh: 200_000, held: 0, on: null }) > 0);
  assert.deepEqual(r.readingOf(5, 1, 6, 100, 'nobody'), { fresh: 1602, held: 0, on: null });
  assert.ok(r.readCost(neon, r.readingOf(0, 0, 0, 100_000, neon.model)) < r.readCost(neon, { fresh: 100_000, held: 0, on: null }));
  assert.ok(r.question('é'.repeat(5000), 2).startsWith('é'.repeat(4000) + '\n[2 attached'));
  assert.equal(r.usual(true).difficulty, 'hard');
});

test('the profile table and the instructions match the Rust source', () => {
  const rust = readFileSync(new URL('../../../engine-core/src/route.rs', import.meta.url), 'utf8');
  const rows = [...rust.matchAll(/^    p\(Vendor::(\w+), "([^"]+)", "(\w+)", (\d+), (\d+), ([\d.]+), ([\d.]+)\),/gm)];
  assert.deepEqual(r.PROFILES.map((p) => [p.vendor, p.model, p.effort, p.iq, p.agent, p.secs, p.cost]),
    rows.map((m) => [at(m, 1).toLowerCase(), m[2], m[3], Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])]));
  assert.ok(r.INSTRUCTIONS.startsWith("You classify a user's request for a router.") && r.INSTRUCTIONS.includes('one file or function'));
});

test("a router field written twice is no verdict, as serde refuses it; other repeats are not the router's", () => {
  assert.equal(r.oneRead('{"difficulty":"easy","difficulty":"hard"}'), null);
  assert.equal(r.oneRead('{"difficulty":"easy","kin\\u0064":"code","kind":"chat"}'), null);
  assert.equal(r.oneRead('{"difficulty":"easy","x":1,"x":2,"y":{"kind":1,"kind":2},"question":"\\"kind\\": {"}')?.asked.difficulty, 'easy');
});
