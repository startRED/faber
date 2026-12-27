import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../../../src/core/review.ts';

const row = (line: number, file: string, known: Partial<v.Row> = {}): v.Row => ({ line, file, at: null, what: 'x', should: 'y', evidence: 'e', visible: false, ...known });
const said = (file: string, at: number, what: string, should: string) => row(2, file, { at, what, should });
const person = (name: string, lines: v.Scores, rows: v.Row[] = []): [string, v.Verdict] => [name, { lines, rows }];
const all = (n: number): v.Scores => [n, n, n, n, n];
const round = (lines: v.Scores): v.Round => ({ ...v.score([person('a', lines, [row(1, 'a')]), person('b', lines, [row(1, 'a')])]), total: lines.reduce((a, b) => a + b) });
const ok = (text: string) => (v.parse(text) as { ok: v.Verdict }).ok;

test('the brief puts safeguards under Simple and marks the account of the writer as a claim', () => {
  for (const role of ['defects', 'skeptic'] as const) {
    assert.ok(v.brief(role, 'request', 'claim', 'diff').split('\n').includes('Under line 4 (Simple), flag out-of-scope edits or unnecessary over-engineering, but never penalize necessary validation, error handling, or tests.'));
  }
  const b = v.brief('skeptic', 'Make login remember me', 'All tests pass, it is safe.', '+ remember = true');
  const find = (t: string) => b.indexOf(t);
  const [request, claim, diff] = [find('Make login'), find('All tests pass'), find('+ remember')];
  assert.ok(request < claim && claim < diff && b.slice(0, claim).includes('check it, do not trust it'));
  assert.ok(b.includes('Trust nothing it claims') && !v.brief('defects', 'r', 'c', 'd').includes('Trust nothing'));
  assert.ok(b.includes('{"lines":[5 ints],"rows":[{"line":1-5,'));
});

test('parses fences and explanations', () => {
  assert.equal(ok('words ```json\n{"lines":[4,5,5,5,5],"rows":[{"line":1,"file":"a","what":"a \\"}\\"","should":"b"}]}\n``` tail').rows[0]?.what, 'a "}"');
  assert.deepEqual(ok('{"lines":[4,5,5,5,5],"rows":[]}').lines, all(5));
  assert.deepEqual(v.parse('no object'), { error: 'error.review.no_json' });
  assert.deepEqual(v.parse('{"lines":'), { error: 'error.review.no_json' });
  const kept = ok('{"lines":[1,4,5,5,5],"rows":[{"line":1,"file":"a.rs","what":"w"},{"line":1,"file":"a.rs"}]}');
  assert.deepEqual([kept.lines, kept.rows.length], [[1, 5, 5, 5, 5], 1]);
  for (const bad of ['{"lines":[6,5,5,5,5]}', '{"lines":[4.5,5,5,5,5]}', '{"lines":[5]}']) assert.deepEqual(v.parse(bad), { error: 'error.review.bad_lines' });
  const full = ok('{"lines":[4,5,5,5,5],"rows":[{"line":1,"file":"a","what":"w","should":"s","evidence":" e ","severity":"p2","visible":true}]}').rows[0];
  assert.ok(full);
  assert.deepEqual([full.evidence, full.severity, full.visible], ['e', 'P2', true]);
  assert.equal(Array.from(ok(`{"lines":[4,5,5,5,5],"rows":[{"line":1,"file":"a","what":"${'😀'.repeat(400)}"}]}`).rows[0]?.what ?? '').length, 300);
});

test('median and jesters', () => {
  const [a, b, c] = [person('a', all(2)), person('b', all(3)), person('c', all(5))];
  assert.deepEqual(v.score([a, b]).lines, all(2));
  assert.deepEqual(v.score([a, b, c]).jesters, ['c']);
  assert.deepEqual(v.score([person('a', all(0)), b, c]).jesters, []);
});

test('agreement and limit', () => {
  const many = Array.from({ length: 25 }, (_, i) => row(1, String(i)));
  const r = v.score([person('a', all(4), many), person('b', all(4), [row(2, '0'), row(1, '1')])]);
  assert.deepEqual([r.agreed.length, r.agreed[0]?.file, r.agreed.length + r.notes.length], [1, '1', v.MAX_ROWS]);
});

test('distinct problems in one file never become consensus', () => {
  const first = row(2, 'store.rs', { at: 10, what: 'Save truncates the destination' });
  const second = row(2, 'store.rs', { at: 90, what: 'Load drops queued attachments' });
  const r = v.score([person('a', all(4), [first]), person('b', all(4), [second])]);
  assert.deepEqual([r.agreed.length, r.notes.map((n) => n.what)], [0, [first.what, second.what]]);
  const other = { ...first, what: 'Publica antes de sincronizar', should: 'z', evidence: '' };
  const place = v.score([person('a', all(4), [first]), person('b', all(4), [{ ...other, at: 11 }])]);
  assert.deepEqual(place.agreed.map((f) => [f.what, f.should, f.evidence]), [[`${first.what} / ${other.what}`, 'y / z', 'e']], 'one place agrees across languages, and keeps both texts');
  for (const apart of [{ ...other, at: 12 }, { ...other, line: 3 }, { ...other, at: null }, { ...other, file: 'load.rs' }])
    assert.equal(v.score([person('a', all(4), [first]), person('b', all(4), [apart])]).agreed.length, 0);
  assert.equal(v.score([person('a', all(4), [first, other]), person('b', all(4))]).notes.length, 2, 'one reviewer names two problems of one line');
  const twice = v.score([person('a', all(4), [first, first]), person('b', all(4), [first])]);
  assert.deepEqual([twice.agreed.length, twice.agreed[0]?.reviewers], [1, ['a', 'b']]);
});

test('two reviewers describing one problem in their own words agree', () => {
  const a = said('src/store.rs', 88, 'save() writes without holding the lock', 'take the lock before writing');
  const b = said('./src/store.rs', 90, 'Writes in save are not locked, so two saves can interleave', 'Hold the store lock while saving');
  assert.equal(v.score([person('a', all(4), [a]), person('b', all(4), [b])]).agreed.length, 1);
  assert.ok(!v.sameProblem(a, { ...a, at: 300 }), 'the same words far apart are two places');
  assert.ok(v.sameProblem(a, { ...a, file: 'C:\\repo\\SRC\\store.rs', at: null }));
});

test('one answering reviewer still sends back its evidenced findings', () => {
  const real = said('a.rs', 3, 'divides by zero on an empty cart', 'return 0 for an empty cart');
  const vague = { ...said('b.rs', 9, 'might be slow', 'cache it'), evidence: '' };
  const r = v.score([person('a', all(3), [real, vague])]);
  assert.deepEqual([r.agreed.map((f) => f.what), r.notes.map((f) => f.what)], [[real.what], [vague.what]]);
  assert.equal(v.next([r]), 'fix');
  assert.equal(v.score([person('a', all(4), [vague]), person('b', all(4), [vague])]).agreed.length, 0);
});

test('only what a person notices or P0/P1 sends the agent back', () => {
  const polish: v.Row = { ...said('a.css', 1, 'spacing uneven', 'even spacing'), severity: 'P3' };
  assert.ok(!v.blocks(polish) && v.blocks({ ...polish, visible: true }) && v.blocks({ ...polish, severity: 'P1' }) && v.blocks(row(1, 'a')));
  const r = v.score([person('a', all(4), [polish]), person('b', all(4), [polish])]);
  assert.deepEqual([r.agreed.length, v.next([r])], [1, { stop: 'noAgreed' }]);
  const { severity: _, ...unjudged } = polish;
  for (const [a, b] of [[undefined, 'P2'], ['P2', undefined]] as const) {
    const one = (severity: 'P2' | undefined): v.Row => (severity ? { ...unjudged, severity } : unjudged);
    assert.ok(v.blocks(v.score([person('a', all(4), [one(a)]), person('b', all(4), [one(b)])]).agreed[0] ?? polish));
  }
});

test('next decisions', () => {
  const base = round(all(3));
  assert.deepEqual(v.next([round(all(5))]), { stop: 'target' });
  assert.equal(v.next([round([5, 5, 4, 4, 4]), round([4, 5, 5, 4, 4])]), 'revert');
  assert.equal(v.next([base, round([2, 3, 3, 3, 3])]), 'revert');
  assert.deepEqual(v.next([{ ...base, agreed: [] }]), { stop: 'noAgreed' });
  assert.equal(v.next([base]), 'fix');
  assert.deepEqual(v.next([base, base, base]), { stop: 'flat' });
  assert.deepEqual(v.next([base, round([4, 3, 3, 3, 3]), round([4, 4, 3, 3, 3])]), { stop: 'limit' });
  assert.deepEqual([v.fromRisk('low', 'small'), v.fromRisk('low', 'large'), v.fromRisk('high', 'small')], ['none', 'single', 'crossMaker']);
  assert.equal(v.parseRisk({ risk: ' high ' }), 'high');
});

test('a number written with a fraction or exponent is not an integer, as serde reads it', () => {
  for (const score of ['4.0', '4e0']) assert.deepEqual(v.parse(`{"lines":[${score},5,5,5,5]}`), { error: 'error.review.bad_lines' });
  assert.equal(ok('{"lines":[4,5,5,5,5],"rows":[{"line":1.0,"file":"a","what":"w"}]}').rows.length, 0);
  assert.equal(ok('{"lines":[4,5,5,5,5],"rows":[{"line":1,"file":"a","what":"w","at":3.0}]}').rows[0]?.at, null);
});
