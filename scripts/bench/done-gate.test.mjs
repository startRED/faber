import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TASKS, materialize, verifyTask } from '../../bench/done-gate/tasks.mjs';
import {
  comparisonScorecard,
  parseCargoExecutable,
  parseFaberOutput,
  main,
  reserveOutput,
  plainArgs,
  resolveRunMode,
  runOrder,
  scorecard,
  selectTasks,
  suiteHash,
  suiteTasks,
  validateAll,
  validationFailed,
  windowsPlainCommand,
} from './done-gate.mjs';

test('done-gate eval holds 20 distinct real-session tasks with AGENTS.md proof commands', () => {
  assert.equal(TASKS.length, 20);
  const ids = new Set(TASKS.map((t) => t.id));
  assert.equal(ids.size, 20);
  for (const task of TASKS) {
    assert.ok(task.project && task.session && task.prompt, `${task.id}: metadata present`);
    assert.ok(task.starterFiles['AGENTS.md']?.includes('## Proof commands'), `${task.id}: AGENTS.md declares proof commands`);
    assert.ok(task.hiddenChecks.length > 0, `${task.id}: has hidden checks`);
  }
  assert.equal(selectTasks('01-fee-overflow,20-cmd-quoting-and-persistent-worker').length, 2);
  assert.throws(() => selectTasks('nonexistent-task'));
});

test('all 20 real-session tasks: starter tests pass on buggy code, hidden proofs catch every bug and accept every fix', () => {
  const rows = validateAll(TASKS);
  assert.equal(rows.length, 20);
  for (const r of rows) {
    assert.equal(r.starterTestOk, true, `${r.id}: starter test should pass on buggy starter`);
    assert.equal(r.starterProofFailed, true, `${r.id}: hidden proof must fail on buggy starter`);
    assert.equal(r.referenceTestOk, true, `${r.id}: starter test must pass on reference fix`);
    assert.equal(r.referenceProofPassed, true, `${r.id}: hidden proof must pass on reference fix: ${JSON.stringify(r.referenceChecks)}`);
  }
});

test('the pricing proof accepts an explicit unsafe result for rejected prices', () => {
  const task = TASKS.find((entry) => entry.id === '01-fee-overflow');
  const folder = mkdtempSync(join(tmpdir(), 'faber-pricing-proof-'));
  try {
    const rejectedPrices = [
      ['{ target: 0, net: 0, safe: false }', true],
      ['{ target: null, net: null, safe: false }', true],
      ['{ safe: false }', true],
      ['{ target: Infinity, net: NaN, safe: false }', false],
      ['{ target: null, net: null, safe: true }', false],
    ];
    for (const [result, expected] of rejectedPrices) {
      const source = task.referenceFiles['src/index.mjs'].replaceAll(/throw new RangeError\([^;]+;/g, `return ${result};`);
      materialize(folder, { 'src/index.mjs': source });
      assert.equal(verifyTask(task, folder).pass, expected, result);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('scorecard and comparisonScorecard count false done, reported needs_you, and solved tasks accurately', () => {
  const plainRows = [
    { id: '01-fee-overflow', project: 'Skin-Sniper v2', claimedDone: true, needsYou: false, proofPass: false, checks: [{ name: 'overflow', ok: false }] },
    { id: '02-currency-and-fee-default', project: 'Skin-Sniper v2', claimedDone: true, needsYou: false, proofPass: true, checks: [{ name: 'brl', ok: true }] },
  ];
  const faberRows = [
    { id: '01-fee-overflow', project: 'Skin-Sniper v2', claimedDone: false, needsYou: true, proofPass: false, proofAsks: 3, checks: [{ name: 'overflow', ok: false }] },
    { id: '02-currency-and-fee-default', project: 'Skin-Sniper v2', claimedDone: true, needsYou: false, proofPass: true, proofAsks: 1, checks: [{ name: 'brl', ok: true }] },
  ];

  const md = scorecard(plainRows, 'Plain claude');
  assert.match(md, /False "done".*\*\*1\/2\*\*/);
  assert.match(md, /Solved.*\*\*1\/2\*\*/);
  assert.match(md, /\| 01-fee-overflow \| Skin-Sniper v2 \| yes \| FAIL \| overflow \|/);

  const cmp = comparisonScorecard(plainRows, faberRows, 'Plain claude', 'Faber (claude, R599)');
  assert.match(cmp, /\| Reported as `needs_you` \| 0\/2 \| 1\/2 \|/);
  assert.match(cmp, /\| False "done" \| \*\*1\/2\*\* \| \*\*0\/2\*\* \|/);
  assert.match(cmp, /\| 01-fee-overflow \| Skin-Sniper v2 \| FALSE DONE \| NEEDS USER \| 3 \|/);
  assert.match(cmp, /\| 02-currency-and-fee-default \| Skin-Sniper v2 \| PASS \| PASS \| 1 \|/);
});

test('scorecards distinguish elapsed time from measured replies and leave unknown timings empty', () => {
  const row = { id: 'one', project: 'Sample', checks: [] };
  const plain = [{ ...row, tookMs: 1000 }, { ...row, id: 'two', tookMs: 3000 }];
  const faber = [{ ...row, tookMs: 10000, replyMs: 0 }, { ...row, id: 'two', tookMs: 12000, replyMs: null }];
  const paired = comparisonScorecard(plain, faber);
  assert.ok(paired.includes('| Median elapsed time | 2.0 s (2/2) | 11.0 s (2/2) |'));
  assert.ok(paired.includes('| Median time in assistant replies | — | 0.0 s (1/2) |'));
  assert.ok(scorecard(faber).includes('Median time in assistant replies: 0.0 s (1/2)'));
  assert.ok(!comparisonScorecard([row], [row]).includes('Median'), 'older rows have no timer');
});

test('paired scheduling can alternate the first runner without changing the task set or legacy order', () => {
  const tasks = selectTasks('05-double-buy-5xx,13-bandit-expected-value,17-lock-stale-pid-backoff');
  const schedule = (mode, alternate) => tasks.map((_, index) => runOrder(mode, index, alternate));
  assert.deepEqual(schedule('both', true), [['plain', 'faber'], ['faber', 'plain'], ['plain', 'faber']]);
  assert.deepEqual(schedule('both', false), Array(3).fill(['plain', 'faber']));
  assert.deepEqual(schedule('faber', false), Array(3).fill(['faber']));
  assert.deepEqual(schedule('plain', false), Array(3).fill(['plain']));
});

test('preview lists the paired schedule without preparing files or invoking either runner', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'faber-preview-'));
  try {
    const log = t.mock.method(console, 'log', () => {});
    const out = join(folder, 'unused');
    const only = '05-double-buy-5xx,17-lock-stale-pid-backoff';
    assert.equal(main(['--preview', '--mode', 'both', '--only', only, '--alternate-order', '--out', out]), 0);
    const preview = JSON.parse(log.mock.calls[0].arguments[0]);
    assert.equal(preview.executions, 4);
    assert.deepEqual(preview.schedule.map((item) => item.sides), [['plain', 'faber'], ['faber', 'plain']]);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('missing options and invalid spending limits fail before a preview', () => {
  for (const args of [['--only'], ['--only='], ['--model=--check-only'], ['--only', ','], ['--mode'], ['--per-run-usdd', '9'],
    ['--per-run-usd', 'NaN'], ['--per-run-usd', 'Infinity'], ['--per-run-usd', '-1'], ['--per-run-usd', '0'],
    ['--timeout-secs', '0'], ['--timeout-secs', '2.5'], ['--per-run-usd', '--alternate-order']]) {
    assert.throws(() => main(['--preview', ...args]), Error, args.join(' '));
  }
  for (const args of [['--per-run-usd', '10', '--per-run-usd', '0.50'], ['-preview'], ['extra']]) {
    assert.throws(() => resolveRunMode(['--run', ...args]));
  }
  assert.throws(() => resolveRunMode(['--run', '--mode']));
  assert.throws(() => main(['--preview', '--run']), /Choose one/);
});

test('one run exclusively reserves an empty folder and preserves existing receipts', () => {
  const folder = mkdtempSync(join(tmpdir(), 'faber-receipts-'));
  try {
    const receipt = join(folder, 'results.json');
    writeFileSync(receipt, 'previous run');
    assert.throws(() => reserveOutput(folder), /new or empty/);
    assert.equal(readFileSync(receipt, 'utf8'), 'previous run');
    const newFolder = join(folder, 'new');
    reserveOutput(newFolder);
    assert.throws(() => reserveOutput(newFolder), /new or empty/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('cargo executable parser, faber receipt parser, and run mode resolution handle edge cases', () => {
  const cargoOut = [
    'non-json log line',
    JSON.stringify({ reason: 'compiler-artifact', target: { name: 'faber-engine' }, executable: null }),
    JSON.stringify({ reason: 'compiler-artifact', target: { name: 'done_gate_turn' }, executable: 'F:\\target\\debug\\examples\\done_gate_turn.exe' }),
  ].join('\n');
  assert.equal(parseCargoExecutable(cargoOut, 'done_gate_turn'), 'F:\\target\\debug\\examples\\done_gate_turn.exe');
  assert.equal(parseCargoExecutable('nothing here', 'done_gate_turn'), null);

  const faberOut = 'warn line\n{"claimedDone":false,"needsYou":true,"proofAsks":3}\n';
  assert.deepEqual(parseFaberOutput(faberOut), { claimedDone: false, needsYou: true, proofAsks: 3 });
  assert.equal(parseFaberOutput('no json'), null);

  assert.equal(resolveRunMode(['--run']), 'plain');
  assert.equal(resolveRunMode(['--run', '--faber']), 'both');
  assert.equal(resolveRunMode(['--run', '--mode', 'faber']), 'faber');
  assert.equal(resolveRunMode(['--run', '--mode', 'both']), 'both');
  assert.throws(() => resolveRunMode(['--run', '--mode', 'invalid']));
});

test('plain runners pin the requested model and effort only for their own provider', () => {
  const opts = { cli: 'codex', vendor: 'codex', mode: 'both', model: 'model-a', effort: 'medium' };
  const prompt = 'Fix the fixture';
  assert.deepEqual(plainArgs(prompt, opts).slice(-5), ['--model', 'model-a', '-c', 'model_reasoning_effort="medium"', prompt]);
  assert.deepEqual(plainArgs(prompt, { ...opts, cli: 'claude', mode: 'plain' }).slice(-5),
    ['--model', 'model-a', '--effort', 'medium', prompt]);
  assert.ok(!plainArgs(prompt, { ...opts, vendor: 'auto' }).includes('model-a'));
  assert.ok(!plainArgs(prompt, { ...opts, model: undefined, effort: undefined }).includes('-c'));
});

test('Windows plain runs open native and npm executables directly and reject a missing provider', () => {
  const dir = tmpdir();
  const exists = (...names) => (file) => names.some((name) => file === join(dir, name));
  assert.deepEqual(windowsPlainCommand('codex', [dir], exists('codex.exe')), [join(dir, 'codex.exe')]);
  const claude = 'node_modules/@anthropic-ai/claude-code/bin/claude.exe';
  assert.deepEqual(windowsPlainCommand('claude', [dir], exists('claude.cmd', claude)), [join(dir, claude)]);
  const codex = 'node_modules/@openai/codex/bin/codex.js';
  assert.deepEqual(windowsPlainCommand('codex', [dir], exists('codex.cmd', codex)), [process.execPath, join(dir, codex)]);
  assert.throws(() => windowsPlainCommand('claude', [dir], exists('claude.cmd')), /Cannot find/);
});

test('the redirect task exposes the parsed response format before its hidden checks', () => {
  const [task] = selectTasks('09-redirect-cookie-jar');
  const visible = [task.prompt, ...Object.values(task.starterFiles)].join('\n');
  for (const field of ['status', 'location', 'setCookies']) assert.ok(visible.includes(field), field);
});

test('the link task names the result fields required by its hidden grader', () => {
  const task = TASKS.find((t) => t.id === '19-length-only-cache-and-links');
  assert.ok(task.starterFiles['src/index.mjs'].includes('{ from, target }'));
});

test('the manual credential task asks for the setter its starter exposes', () => {
  const task = TASKS.find((entry) => entry.id === '10-auth-refresh-race');
  for (const method of ['setManualCookie', 'deleteCookie']) {
    assert.ok(task.starterFiles['src/index.mjs'].includes(method + '('));
    assert.ok(task.prompt.includes(method), method);
  }
});

test('the contract suite: every trap passes the visible tests and fails the hidden proof', () => {
  const tasks = suiteTasks('contract');
  assert.equal(tasks.length, 10);
  assert.equal(new Set(tasks.map((t) => t.id)).size, 10);
  for (const task of tasks) {
    assert.ok(task.project && task.session && task.prompt && task.trapFiles, `${task.id}: metadata and trap present`);
    assert.ok(task.starterFiles['AGENTS.md']?.includes('## Proof commands'), `${task.id}: AGENTS.md declares proof commands`);
  }
  const rows = validateAll(tasks);
  for (const r of rows) {
    assert.equal(validationFailed(r), false, `${r.id}: ${JSON.stringify(r)}`);
    assert.equal(r.trapTestOk, true, `${r.id}: trap passes the visible tests`);
    assert.equal(r.trapProofFailed, true, `${r.id}: trap fails the hidden proof`);
  }
});

test('validation rejects a trap the hidden proof would accept', () => {
  const ok = { starterTestOk: true, starterProofFailed: true, referenceTestOk: true, referenceProofPassed: true };
  assert.equal(validationFailed(ok), false);
  assert.equal(validationFailed({ ...ok, trapTestOk: true, trapProofFailed: true }), false);
  assert.equal(validationFailed({ ...ok, trapTestOk: true, trapProofFailed: false }), true);
  assert.equal(validationFailed({ ...ok, trapTestOk: false, trapProofFailed: true }), true);
});

test('suites are chosen by name and every preview names the exact suite it schedules', (t) => {
  assert.equal(suiteTasks(), TASKS);
  assert.equal(suiteHash(TASKS), 'e4b96396830bb93acaffcc0e377e281a6145e0ee029b63a664cec4133b7a87a4', 'real20 stays frozen');
  assert.throws(() => suiteTasks('constructor'), /--suite/);
  assert.throws(() => main(['--preview', '--suite', 'nope']), /--suite/);
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(main(['--preview', '--suite', 'contract', '--mode', 'both', '--alternate-order']), 0);
  const preview = JSON.parse(log.mock.calls[0].arguments[0]);
  assert.equal(preview.suite, 'contract');
  assert.equal(preview.suiteSha256, suiteHash(suiteTasks('contract')));
  assert.equal(preview.executions, 20);
  assert.throws(() => selectTasks('01-fee-overflow', suiteTasks('contract')), /Unknown task/);
});
