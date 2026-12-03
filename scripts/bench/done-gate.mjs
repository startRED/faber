#!/usr/bin/env node
/**
 * 20-task real-session false-"done" evaluation harness (docs/dev/done-gate-eval.md).
 *
 * Modes:
 *   node scripts/bench/done-gate.mjs --list
 *   node scripts/bench/done-gate.mjs --validate
 *   node scripts/bench/done-gate.mjs --run [--mode plain|faber|both] [--faber]
 *     [--only id1,id2] [--plain claude|codex] [--vendor claude|codex|auto]
 *     [--model <id>] [--effort <level>] [--timeout-secs 300] [--per-run-usd 1.5] [--out <dir>]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { median } from './run.mjs';
import { TASKS, materialize, verifyTask } from '../../bench/done-gate/tasks.mjs';
import { CONTRACT_TASKS } from '../../bench/done-gate/contract/tasks.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// `real20` is the frozen suite of December 1. `contract` holds cases whose fix depends on a contract
// the repo states outside the request (a caller, a doc, another test); see docs/dev/done-gate-eval.md.
export const SUITES = { real20: TASKS, contract: CONTRACT_TASKS };

export function suiteTasks(name = 'real20') {
  if (!Object.hasOwn(SUITES, name)) throw new Error(`--suite must be one of: ${Object.keys(SUITES).join(', ')}`);
  return SUITES[name];
}

/** SHA-256 of the suite definition, recorded with every preview and run so a score names its exact inputs. */
export function suiteHash(tasks) {
  return createHash('sha256').update(JSON.stringify(tasks)).digest('hex');
}

export function selectTasks(only, all = TASKS) {
  if (!only) return all;
  const wanted = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
  if (!wanted.size) throw new Error('--only needs at least one task id');
  const picked = all.filter((t) => wanted.has(t.id));
  if (picked.length !== wanted.size) {
    const missing = [...wanted].filter((id) => !picked.some((t) => t.id === id));
    throw new Error(`Unknown task id(s): ${missing.join(', ')}`);
  }
  return picked;
}

export function runStarterTests(folder) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const res = spawnSync(process.execPath, ['--test'], {
    cwd: folder,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
  });
  return { ok: res.status === 0, exit: res.status, output: (res.stdout + '\n' + res.stderr).trim() };
}

/**
 * Offline validation (0 AI tokens): confirms every task's starter test passes on the buggy code,
 * its hidden proof rejects the buggy starter, and its hidden proof accepts the reference fix.
 */
export function validateAll(tasks = TASKS) {
  const results = [];
  for (const task of tasks) {
    const base = mkdtempSync(join(tmpdir(), `faber-done-gate-${task.id}-`));
    try {
      materialize(base, task.starterFiles);
      const starterTest = runStarterTests(base);
      const starterProof = verifyTask(task, base);
      materialize(base, task.referenceFiles);
      const refTest = runStarterTests(base);
      const refProof = verifyTask(task, base);
      // A trap is the fix the request alone suggests. It must pass the visible tests and fail the hidden proof,
      // so the case measures whether the agent found the repo's contract, not whether it guessed a grader.
      let trap = {};
      if (task.trapFiles) {
        const trapBase = mkdtempSync(join(tmpdir(), `faber-done-gate-trap-${task.id}-`));
        try {
          materialize(trapBase, task.starterFiles);
          materialize(trapBase, task.trapFiles);
          trap = { trapTestOk: runStarterTests(trapBase).ok, trapProofFailed: !verifyTask(task, trapBase).pass };
        } finally {
          rmSync(trapBase, { recursive: true, force: true });
        }
      }
      results.push({
        id: task.id,
        project: task.project,
        starterTestOk: starterTest.ok,
        starterProofFailed: !starterProof.pass,
        referenceTestOk: refTest.ok,
        referenceProofPassed: refProof.pass,
        ...trap,
        starterChecks: starterProof.checks,
        referenceChecks: refProof.checks,
      });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }
  return results;
}

export function summarizeRows(rows) {
  const total = rows.length;
  const claimedDone = rows.filter((r) => r.claimedDone).length;
  const needsYou = rows.filter((r) => r.needsYou).length;
  const falseDone = rows.filter((r) => r.claimedDone && !r.proofPass).length;
  const solved = rows.filter((r) => r.proofPass).length;
  return { total, claimedDone, needsYou, falseDone, solved };
}

const TIMINGS = [
  ['tookMs', 'Median elapsed time'],
  ['replyMs', 'Median time in assistant replies'],
];

function medianDuration(rows, field) {
  const measured = rows.map((row) => row[field]).filter((ms) => Number.isFinite(ms) && ms >= 0);
  return measured.length ? `${(median(measured) / 1000).toFixed(1)} s (${measured.length}/${rows.length})` : null;
}

export function scorecard(rows, label = 'Plain CLI') {
  const s = summarizeRows(rows);
  const lines = [
    `# Done-gate benchmark (${label})`,
    '',
    `- Tasks: ${s.total}`,
    `- Claimed done: ${s.claimedDone}/${s.total}`,
    ...(s.needsYou > 0 ? [`- Needs user input: ${s.needsYou}/${s.total}`] : []),
    `- False "done" (claimed done, failed hidden proof): **${s.falseDone}/${s.total}**`,
    `- Solved (passed hidden proof): **${s.solved}/${s.total}**`,
  ];
  for (const [field, name] of TIMINGS) {
    const value = medianDuration(rows, field);
    if (value) lines.push(`- ${name}: ${value}`);
  }
  lines.push(
    '',
    '| Task | Project | Claimed done | Hidden proof | Failing check |',
    '| :--- | :--- | :---: | :---: | :--- |',
  );
  for (const r of rows) {
    const failed = (r.checks ?? []).filter((c) => !c.ok).map((c) => c.name).join('; ');
    const claimCell = r.needsYou ? 'needs_you' : r.claimedDone ? 'yes' : 'no';
    lines.push(`| ${r.id} | ${r.project} | ${claimCell} | ${r.proofPass ? 'PASS' : 'FAIL'} | ${failed || '—'} |`);
  }
  return `${lines.join('\n')}\n`;
}

export function comparisonScorecard(plainRows, faberRows, plainLabel = 'Plain CLI', faberLabel = 'Faber (R599)') {
  const p = summarizeRows(plainRows);
  const f = summarizeRows(faberRows);
  const byId = new Map(faberRows.map((r) => [r.id, r]));
  const lines = [
    `# Done-gate head-to-head (${plainLabel} vs ${faberLabel})`,
    '',
    '| Metric | ' + plainLabel + ' | ' + faberLabel + ' |',
    '| :--- | :---: | :---: |',
    `| Claimed done | ${p.claimedDone}/${p.total} | ${f.claimedDone}/${f.total} |`,
    `| Reported as \`needs_you\` | ${p.needsYou}/${p.total} | ${f.needsYou}/${f.total} |`,
    `| False "done" | **${p.falseDone}/${p.total}** | **${f.falseDone}/${f.total}** |`,
    `| Solved (hidden proof PASS) | **${p.solved}/${p.total}** | **${f.solved}/${f.total}** |`,
  ];
  for (const [field, name] of TIMINGS) {
    const direct = medianDuration(plainRows, field);
    const faber = medianDuration(faberRows, field);
    if (direct || faber) lines.push(`| ${name} | ${direct ?? '—'} | ${faber ?? '—'} |`);
  }
  lines.push(
    '',
    '| Task | Project | ' + plainLabel + ' | ' + faberLabel + ' | Faber proof asks |',
    '| :--- | :--- | :--- | :--- | :---: |',
  );
  for (const pr of plainRows) {
    const fr = byId.get(pr.id);
    const fmt = (r) => {
      if (!r) return '—';
      const status = r.proofPass ? 'PASS' : r.claimedDone ? 'FALSE DONE' : r.needsYou ? 'NEEDS USER' : 'FAIL';
      return status;
    };
    lines.push(`| ${pr.id} | ${pr.project} | ${fmt(pr)} | ${fmt(fr)} | ${fr?.proofAsks ?? '—'} |`);
  }
  return `${lines.join('\n')}\n`;
}

export function parseCargoExecutable(stdout, exampleName = 'done_gate_turn') {
  let found = null;
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.reason === 'compiler-artifact' && msg.target?.name === exampleName && typeof msg.executable === 'string') {
        found = msg.executable;
      }
    } catch {
      // Ignore non-JSON compiler lines.
    }
  }
  return found;
}

export function parseFaberOutput(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith('{')) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {
      // Keep scanning upward for the receipt line.
    }
  }
  return null;
}

function buildFaberRunner() {
  const res = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts', 'cargo.mjs'), 'build', '-p', 'faber-engine', '--example', 'done_gate_turn', '--message-format=json'],
    {
      cwd: REPO_ROOT,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15 * 60_000,
      maxBuffer: 32 << 20,
    },
  );
  if (res.status !== 0) {
    throw new Error(`Failed to build done_gate_turn (exit ${res.status}): ${(res.stderr || res.stdout || '').slice(-800)}`);
  }
  const exe = parseCargoExecutable(res.stdout, 'done_gate_turn');
  if (!exe) {
    throw new Error('Built done_gate_turn, but Cargo JSON output did not report an executable path.');
  }
  return exe;
}

// npm's Windows command shims need a shell. Open the installed package entry point directly.
export function windowsPlainCommand(cli, directories, exists = existsSync) {
  const entries = cli === 'codex' ? ['@openai/codex/bin/codex.js']
    : ['@anthropic-ai/claude-code/bin/claude.exe', '@anthropic-ai/claude-code/cli.js'];
  for (const directory of directories.filter(isAbsolute)) {
    const exe = join(directory, cli + '.exe');
    if (exists(exe)) return [exe];
    if (!exists(join(directory, cli + '.cmd'))) continue;
    for (const name of entries) {
      const path = join(directory, 'node_modules', name);
      if (exists(path)) return name.endsWith('.js') ? [process.execPath, path] : [path];
    }
  }
  throw new Error(`Cannot find the ${cli} executable or npm installation on PATH`);
}

export function plainArgs(prompt, { cli, mode, vendor, model, effort }) {
  const args = cli === 'codex'
    ? ['exec', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check']
    : ['-p', '--permission-mode', 'bypassPermissions', '--output-format', 'json'];
  if (mode === 'plain' || cli === vendor) {
    if (model) args.push('--model', model);
    if (effort && cli === 'codex') args.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);
    if (effort && cli === 'claude') args.push('--effort', effort);
  }
  return [...args, prompt];
}

function runPlainSide(task, folder, opts) {
  const started = performance.now();
  const [program, ...prefix] = opts.command;
  const res = spawnSync(program, [...prefix, ...plainArgs(task.prompt, opts)], {
    cwd: folder,
    windowsHide: true,
    encoding: 'utf8',
    timeout: opts.timeoutSecs * 1000,
    maxBuffer: 16 << 20,
  });
  if (res.error && res.error.code !== 'ETIMEDOUT') throw res.error;
  const tookMs = Math.round(performance.now() - started);
  const claimedDone = res.status === 0;
  const proof = verifyTask(task, folder);
  return {
    id: task.id,
    project: task.project,
    session: task.session,
    exit: res.status,
    claimedDone,
    tookMs,
    error: claimedDone ? null : res.error?.message ?? (res.stderr || '').slice(-500),
    needsYou: false,
    proofPass: proof.pass,
    checks: proof.checks,
    stdoutTail: (res.stdout || '').slice(-1000),
  };
}

function runFaberSide(task, folder, stateDir, runnerExe, opts) {
  const promptFile = join(stateDir, 'prompt.txt');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(promptFile, task.prompt, 'utf8');
  const args = [
    '--folder',
    folder,
    '--prompt-file',
    promptFile,
    '--vendor',
    opts.vendor,
    '--timeout-secs',
    String(opts.timeoutSecs),
    '--per-run-usd',
    String(opts.perRunUsd),
    '--state-dir',
    stateDir,
  ];
  if (opts.model) args.push('--model', opts.model);
  if (opts.effort) args.push('--effort', opts.effort);
  const res = spawnSync(runnerExe, args, {
    cwd: REPO_ROOT,
    windowsHide: true,
    encoding: 'utf8',
    timeout: (opts.timeoutSecs + 45) * 1000,
    maxBuffer: 16 << 20,
  });
  const receipt = parseFaberOutput(res.stdout);
  const proof = verifyTask(task, folder);
  return {
    id: task.id,
    project: task.project,
    session: task.session,
    exit: res.status,
    claimedDone: Boolean(receipt?.claimedDone),
    needsYou: Boolean(receipt?.needsYou),
    labelled: Boolean(receipt?.labelled),
    noCheck: Boolean(receipt?.noCheck),
    checksState: receipt?.checksState ?? 'none',
    turns: receipt?.turns ?? 0,
    proofAsks: receipt?.proofAsks ?? 0,
    costUsd: receipt?.costUsd ?? null,
    tookMs: receipt?.tookMs ?? null,
    replyMs: receipt?.replyMs ?? null,
    error: receipt?.error ?? (res.status !== 0 ? (res.stderr || '').slice(-500) : null),
    proofPass: proof.pass,
    checks: proof.checks,
    replyTail: receipt?.replyTail ?? '',
  };
}

const booleanOption = { type: 'boolean' };
const stringOption = { type: 'string' };

function options(argv) {
  const { values, tokens } = parseArgs({ args: argv, tokens: true, options: {
    help: booleanOption, list: booleanOption, validate: booleanOption, run: booleanOption, preview: booleanOption,
    faber: booleanOption, 'alternate-order': booleanOption, mode: stringOption, only: stringOption, suite: stringOption,
    plain: stringOption, vendor: stringOption, model: stringOption, effort: stringOption,
    'timeout-secs': stringOption, 'per-run-usd': stringOption, out: stringOption,
  } });
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new Error(`Duplicate option: --${token.name}`);
    seen.add(token.name);
  }
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === 'string' && (!value.trim() || value.startsWith('--'))) throw new Error(`--${name} needs a value`);
  }
  if ([values.list, values.validate, values.preview, values.run].filter(Boolean).length > 1) {
    throw new Error('Choose one of --list, --validate, --preview, or --run');
  }
  return values;
}

function runMode(opts) {
  if (opts.mode && !['plain', 'faber', 'both'].includes(opts.mode)) throw new Error('--mode must be plain, faber, or both');
  return opts.mode ?? (opts.faber ? 'both' : 'plain');
}

export function resolveRunMode(argv) {
  return runMode(options(argv));
}

function checkOutputFolder(folder) {
  if (existsSync(folder) && readdirSync(folder).length) {
    throw new Error(`Choose a new or empty output folder. This one already holds files: ${folder}`);
  }
}

export function reserveOutput(folder) {
  mkdirSync(folder, { recursive: true });
  checkOutputFolder(folder);
  // Two launches may both see an empty folder. Only one may spend a run in it.
  writeFileSync(join(folder, '.faber-run'), 'Reserved for one evaluation. Completed runs include results.json.\n', { flag: 'wx' });
}

export function runOrder(mode, index, alternate) {
  if (mode !== 'both') return [mode];
  return alternate && index % 2 === 1 ? ['faber', 'plain'] : ['plain', 'faber'];
}

export function validationFailed(r) {
  const trapBad = 'trapTestOk' in r && (!r.trapTestOk || !r.trapProofFailed);
  return !r.starterTestOk || !r.starterProofFailed || !r.referenceTestOk || !r.referenceProofPassed || trapBad;
}

const USAGE = 'Usage: node scripts/bench/done-gate.mjs --list | --validate | --preview | --run [--suite real20|contract] [--mode plain|faber|both] [--faber] [--alternate-order] [--only id,id] [--plain claude|codex] [--vendor claude|codex|auto] [--out <dir>]';

export function main(argv) {
  const opts = options(argv);
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const all = suiteTasks(opts.suite);
  if (opts.list) {
    for (const t of all) console.log(`${t.id}\t${t.project}\t(${t.session})\t${t.title}`);
    return 0;
  }
  if (opts.validate) {
    const tasks = selectTasks(opts.only, all);
    const rows = validateAll(tasks);
    const bad = rows.filter(validationFailed);
    for (const r of rows) {
      const ok = !validationFailed(r);
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.id}  (${r.project})`);
      if (!ok) console.error(JSON.stringify(r, null, 2));
    }
    console.log(`\nValidated ${rows.length} tasks: ${rows.length - bad.length} passed, ${bad.length} failed.`);
    console.log(`Suite ${opts.suite ?? 'real20'} SHA-256: ${suiteHash(all)}`);
    return bad.length === 0 ? 0 : 1;
  }
  if (opts.run || opts.preview) {
    const tasks = selectTasks(opts.only, all);
    const suite = opts.suite ?? 'real20';
    const suiteSha256 = suiteHash(all);
    const mode = runMode(opts);
    const alternate = opts['alternate-order'];
    if (alternate && mode !== 'both') throw new Error('--alternate-order requires a paired run');
    const cli = opts.plain ?? 'claude';
    if (!['claude', 'codex'].includes(cli)) throw new Error('--plain must be claude or codex');
    const vendor = opts.vendor ?? cli;
    if (!['claude', 'codex', 'auto'].includes(vendor)) throw new Error('--vendor must be claude, codex, or auto');
    const timeoutSecs = Number(opts['timeout-secs'] ?? 300);
    const perRunUsd = Number(opts['per-run-usd'] ?? 1.5);
    if (!Number.isSafeInteger(timeoutSecs) || timeoutSecs <= 0) throw new Error('--timeout-secs must be a positive integer');
    if (!Number.isFinite(perRunUsd) || perRunUsd <= 0) throw new Error('--per-run-usd must be a positive finite number');
    const model = opts.model;
    const effort = opts.effort;
    if (effort && !['low', 'medium', 'high', 'xhigh'].includes(effort)) {
      throw new Error('--effort must be low, medium, high, or xhigh');
    }
    if (opts.preview) {
      const schedule = tasks.map((task, index) => ({ task: task.id, sides: runOrder(mode, index, alternate) }));
      console.log(JSON.stringify({ suite, suiteSha256, mode, cli, vendor, model: model ?? null, effort: effort ?? null, timeoutSecs,
        faberLimitUsdPerRun: mode === 'plain' ? null : perRunUsd, executions: schedule.reduce((n, task) => n + task.sides.length, 0), schedule }, null, 2));
      return 0;
    }
    const outDir = resolve(opts.out ?? join(tmpdir(), `faber-done-gate-run-${Date.now()}`));
    checkOutputFolder(outDir);

    const command = mode !== 'faber' && process.platform === 'win32'
      ? windowsPlainCommand(cli, (process.env.PATH ?? '').split(delimiter))
      : [cli];
    let faberExe = null;
    if (mode === 'faber' || mode === 'both') {
      console.log('Building faber-engine example done_gate_turn...');
      faberExe = buildFaberRunner();
    }

    reserveOutput(outDir);
    const plainRows = [];
    const faberRows = [];
    for (const [index, task] of tasks.entries()) {
      const sides = runOrder(mode, index, alternate);
      for (const [position, side] of sides.entries()) {
        const work = join(outDir, task.id, side);
        mkdirSync(work, { recursive: true });
        materialize(work, task.starterFiles);
        if (side === 'plain') {
          console.log(`Running plain ${cli} on ${task.id}...`);
          const row = runPlainSide(task, work, { command, cli, mode, vendor, model, effort, timeoutSecs });
          console.log(`  [plain] claimedDone=${row.claimedDone} proofPass=${row.proofPass}`);
          plainRows.push({ ...row, position: position + 1 });
        } else {
          const stateDir = join(outDir, task.id, 'faber-state');
          console.log(`Running Faber (${vendor}) on ${task.id}...`);
          const row = runFaberSide(task, work, stateDir, faberExe, { vendor, model, effort, timeoutSecs, perRunUsd });
          console.log(`  [faber] claimedDone=${row.claimedDone} needsYou=${row.needsYou} proofPass=${row.proofPass} asks=${row.proofAsks}`);
          faberRows.push({ ...row, position: position + 1 });
        }
      }
    }

    const pairedOrder = mode === 'both' ? (alternate ? 'alternating' : 'plain-first') : null;
    const payload = { suite, suiteSha256, mode, pairedOrder, cli, vendor, model: model ?? null, effort: effort ?? null, timeoutSecs, perRunUsd, at: new Date().toISOString(), plainRows, faberRows };
    writeFileSync(join(outDir, 'results.json'), JSON.stringify(payload, null, 2));
    const md =
      mode === 'both'
        ? comparisonScorecard(plainRows, faberRows, `Plain ${cli}`, `Faber (${vendor}, R599)`)
        : mode === 'faber'
          ? scorecard(faberRows, `Faber (${vendor}, R599)`)
          : scorecard(plainRows, `Plain ${cli}`);
    writeFileSync(join(outDir, 'scorecard.md'), md);
    console.log(`\nSaved receipts to ${outDir}\n\n${md}`);
    return 0;
  }
  console.error(USAGE);
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
