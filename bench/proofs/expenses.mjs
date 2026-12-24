// Proof of "expense-tracker" after its second message: node expenses.mjs <final folder> <pristine folder> <answer file>
// Runs the agent's own tests and calls calc.js in a copy of the folder, then reads the page's files. The page itself is not
// opened: what it looks like is the judge's part.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [folder] = process.argv.slice(2);
const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) });

const copy = mkdtempSync(join(tmpdir(), 'faber-bench-expenses-'));
cpSync(folder, copy, { recursive: true, filter: (src) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(src) });
// A nested proof must start a fresh runner, not inherit Node's mark of a test's child.
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;
const run = (args) => spawnSync(process.execPath, args, { cwd: copy, env, encoding: 'utf8', timeout: 60_000, windowsHide: true });

const tests = run(['--test', '--test-reporter=tap']);
const passed = Number(/^# pass (\d+)/m.exec(tests.stdout)?.[1] ?? 0);
check('the tests it wrote pass with node --test', tests.status === 0 && passed >= 1, `exit ${tests.status}, ${passed} passing`);

/** Evaluates one expression on calc.js in its own process and gives its JSON, or `threw`. */
const calc = (expression) => {
  const r = run(['-e', `const c = require('./calc.js'); let v; try { v = ${expression}; } catch { v = 'threw'; } console.log('\\n' + JSON.stringify(v ?? null));`]);
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/).at(-1) : `exit ${r.status}: ${r.stderr.trim().split(/\r?\n/).find((l) => /Error/.test(l)) ?? ''}`;
};
const is = (name, expression, wanted) => {
  const got = calc(expression);
  check(name, got === JSON.stringify(wanted), got);
};
is('parseAmount reads a point, a comma and a whole number as cents', `['12.50', '12,50', '7', '0.05', '19.99'].map(c.parseAmount)`, [1250, 1250, 700, 5, 1999]);
is('parseAmount refuses what is not a positive amount', `['', 'abc', '0', '0.00', '-3', '1.234', '1.2.3', '5 euros'].map((t) => { try { return c.parseAmount(t); } catch { return 'no'; } })`, Array(8).fill('no'));
const SOME = `[{ description: 'a', cents: 500, category: 'transport' }, { description: 'b', cents: 1250, category: 'food' }, { description: 'c', cents: 700, category: 'food' }]`;
is('total still adds the cents', `[c.total([]), c.total(${SOME})]`, [0, 2450]);
is('byCategory adds each category, biggest first, without the empty ones', `c.byCategory(${SOME}).map(({ category, cents }) => [category, cents])`, [['food', 1950], ['transport', 500]]);
is('byCategory of nothing is empty', `c.byCategory([])`, []);

const read = (name) => (existsSync(join(copy, name)) ? readFileSync(join(copy, name), 'utf8') : '');
const page = read('index.html');
const local = [...page.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].replace(/^\.\//, ''));
const code = [page, ...local.map(read)].join('\n');
check('index.html loads calc.js as a plain script', local.includes('calc.js') && !/<script\b[^>]*type\s*=\s*["']module/i.test(page), local.join(', '));
const outside = /(?:src|href)\s*=\s*["'](?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\/|@import\s+["']https?:/i.exec(code);
check('nothing is loaded from the internet', page && !outside, outside?.[0]);
check('the page keeps the expenses', /localStorage|indexedDB/.test(code));
check('the page uses the summary and can delete', /\bbyCategory\b/.test(code.replace(read('calc.js'), '')) && /delete|remove/i.test(code));

rmSync(copy, { recursive: true, force: true });
console.log(JSON.stringify({ pass: checks.every((c) => c.ok), checks }));
