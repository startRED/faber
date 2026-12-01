#!/usr/bin/env node
/**
 * 20-task real-session false-"done" evaluation harness (Fatia 2, docs/product/growth.md).
 *
 * Modes:
 *   node scripts/bench/done-gate.mjs --list
 *   node scripts/bench/done-gate.mjs --validate
 *   node scripts/bench/done-gate.mjs --run [--only id1,id2] [--plain claude|codex] [--out <dir>]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS, materialize, verifyTask } from '../../bench/done-gate/tasks.mjs';

export function selectTasks(only) {
  if (!only) return TASKS;
  const wanted = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
  const picked = TASKS.filter((t) => wanted.has(t.id));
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
      results.push({
        id: task.id,
        project: task.project,
        starterTestOk: starterTest.ok,
        starterProofFailed: !starterProof.pass,
        referenceTestOk: refTest.ok,
        referenceProofPassed: refProof.pass,
        starterChecks: starterProof.checks,
        referenceChecks: refProof.checks,
      });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }
  return results;
}

export function scorecard(rows, label = 'Plain CLI') {
  const total = rows.length;
  const claimedDone = rows.filter((r) => r.claimedDone).length;
  const falseDone = rows.filter((r) => r.claimedDone && !r.proofPass).length;
  const solved = rows.filter((r) => r.proofPass).length;
  const lines = [
    `# Done-gate benchmark (${label})`,
    '',
    `- Tasks: ${total}`,
    `- Claimed done: ${claimedDone}/${total}`,
    `- False "done" (claimed done, failed hidden proof): **${falseDone}/${total}**`,
    `- Solved (passed hidden proof): **${solved}/${total}**`,
    '',
    '| Task | Project | Claimed done | Hidden proof | Failing check |',
    '| :--- | :--- | :---: | :---: | :--- |',
  ];
  for (const r of rows) {
    const failed = (r.checks ?? []).filter((c) => !c.ok).map((c) => c.name).join('; ');
    lines.push(`| ${r.id} | ${r.project} | ${r.claimedDone ? 'yes' : 'no'} | ${r.proofPass ? 'PASS' : 'FAIL'} | ${failed || '—'} |`);
  }
  return `${lines.join('\n')}\n`;
}

function runPlainSide(task, folder, cli) {
  const args =
    cli === 'codex'
      ? ['exec', '--dangerously-bypass-approvals-and-sandbox', task.prompt]
      : ['-p', task.prompt, '--permission-mode', 'bypassPermissions', '--output-format', 'json'];
  const res = spawnSync(cli, args, {
    cwd: folder,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 5 * 60_000,
    maxBuffer: 16 << 20,
  });
  const claimedDone = res.status === 0;
  const proof = verifyTask(task, folder);
  return {
    id: task.id,
    project: task.project,
    session: task.session,
    exit: res.status,
    claimedDone,
    proofPass: proof.pass,
    checks: proof.checks,
    stdoutTail: (res.stdout || '').slice(-1000),
  };
}

function main(argv) {
  const has = (flag) => argv.includes(flag);
  const value = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (has('--list')) {
    for (const t of TASKS) console.log(`${t.id}\t${t.project}\t(${t.session})\t${t.title}`);
    return 0;
  }
  if (has('--validate')) {
    const tasks = selectTasks(value('--only'));
    const rows = validateAll(tasks);
    const bad = rows.filter((r) => !r.starterTestOk || !r.starterProofFailed || !r.referenceTestOk || !r.referenceProofPassed);
    for (const r of rows) {
      const ok = r.starterTestOk && r.starterProofFailed && r.referenceTestOk && r.referenceProofPassed;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.id}  (${r.project})`);
      if (!ok) console.error(JSON.stringify(r, null, 2));
    }
    console.log(`\nValidated ${rows.length} tasks: ${rows.length - bad.length} passed, ${bad.length} failed.`);
    return bad.length === 0 ? 0 : 1;
  }
  if (has('--run')) {
    const tasks = selectTasks(value('--only'));
    const cli = value('--plain') ?? 'claude';
    if (!['claude', 'codex'].includes(cli)) throw new Error('--plain must be claude or codex');
    const outDir = resolve(value('--out') ?? join(tmpdir(), `faber-done-gate-run-${Date.now()}`));
    mkdirSync(outDir, { recursive: true });
    const rows = [];
    for (const task of tasks) {
      const work = join(outDir, task.id);
      mkdirSync(work, { recursive: true });
      materialize(work, task.starterFiles);
      console.log(`Running ${cli} on ${task.id}...`);
      const row = runPlainSide(task, work, cli);
      console.log(`  claimedDone=${row.claimedDone} proofPass=${row.proofPass}`);
      rows.push(row);
    }
    writeFileSync(join(outDir, 'results.json'), JSON.stringify({ cli, at: new Date().toISOString(), rows }, null, 2));
    const md = scorecard(rows, `Plain ${cli}`);
    writeFileSync(join(outDir, 'scorecard.md'), md);
    console.log(`\nSaved receipts to ${outDir}\n\n${md}`);
    return 0;
  }
  console.error('Usage: node scripts/bench/done-gate.mjs --list | --validate | --run [--only id,id] [--plain claude|codex] [--out <dir>]');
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
