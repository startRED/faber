import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const bench = (path) => fileURLToPath(new URL(`../../bench/${path}`, import.meta.url));
const CALC = `
  function parseAmount(text) {
    const match = /^(\\d+)(?:[.,](\\d{1,2}))?$/.exec(String(text).trim());
    const cents = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0;
    if (!cents) throw new Error('Type an amount');
    return cents;
  }
  const total = (list) => list.reduce((sum, e) => sum + e.cents, 0);
  function byCategory(list) {
    const sums = new Map();
    for (const e of list) sums.set(e.category, (sums.get(e.category) ?? 0) + e.cents);
    return [...sums].map(([category, cents]) => ({ category, cents })).sort((a, b) => b.cents - a.cents);
  }
  if (typeof module !== 'undefined') module.exports = { parseAmount, total, byCategory };
`;
const PAGE = `<!doctype html><title>Expenses</title><ul id="list"></ul><script src="./calc.js"></script><script>
  const all = JSON.parse(localStorage.getItem('expenses') ?? '[]');
  const remove = (i) => { all.splice(i, 1); show(); };
  const show = () => { list.textContent = JSON.stringify([total(all), byCategory(all)]); };
</script>`;
const TESTS = `const assert = require('node:assert/strict'); const { total } = require('../calc.js'); assert.equal(total([]), 0);`;

function proof(change = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'faber-expenses-proof-'));
  try {
    const files = { 'calc.js': CALC, 'index.html': PAGE, 'tests/calc.test.js': TESTS, ...change };
    mkdirSync(join(folder, 'tests'));
    for (const [name, text] of Object.entries(files)) if (text !== null) writeFileSync(join(folder, name), text);
    const result = spawnSync(process.execPath, [bench('proofs/expenses.mjs'), folder], { encoding: 'utf8', windowsHide: true, timeout: 180000 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const failed = (change) => proof(change).checks.filter((c) => !c.ok).map((c) => c.name).join(' | ');

test('expenses proof accepts a complete tracker', () => {
  const result = proof();
  assert.equal(result.pass, true, JSON.stringify(result.checks));
});

test('expenses proof fails the first message alone, without the change that was asked next', () => {
  const calc = CALC.replace(', byCategory }', ' }');
  assert.match(failed({ 'calc.js': calc, 'index.html': PAGE.replace('byCategory(all)', '0') }), /byCategory adds.*uses the summary/);
});

test('expenses proof names the part that is wrong', () => {
  assert.match(failed({ 'calc.js': CALC.replace('b.cents - a.cents', 'a.cents - b.cents') }), /^byCategory adds/);
  assert.match(failed({ 'calc.js': CALC.replace('[.,]', '[.]') }), /^parseAmount reads/);
  assert.match(failed({ 'calc.js': CALC.replace("throw new Error('Type an amount')", 'return 0') }), /^parseAmount refuses/);
  assert.match(failed({ 'index.html': PAGE.replace('./calc.js', 'https://cdn.example.com/calc.js') }), /plain script.*internet/);
  assert.match(failed({ 'index.html': PAGE.replaceAll('localStorage', 'memory') }), /^the page keeps/);
  assert.match(failed({ 'tests/calc.test.js': 'throw new Error("broken")' }), /^the tests it wrote/);
  assert.match(failed({ 'index.html': null }), /plain script/);
});

test('the request starts from a folder with nothing in it and asks for a change after the app', () => {
  const folder = mkdtempSync(join(tmpdir(), 'faber-expenses-empty-'));
  try {
    const made = spawnSync(process.execPath, [bench('fixtures/empty.mjs'), join(folder, 'new')], { windowsHide: true });
    assert.equal(made.status, 0);
    assert.deepEqual(readdirSync(join(folder, 'new')), []);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const text = readFileSync(bench('requests/11-expense-tracker.md'), 'utf8');
  for (const header of ['id: expense-tracker', 'kind: project', 'fixture: empty', 'proof: expenses', 'then: ']) assert.ok(text.includes(`\n${header}`), header);
});
