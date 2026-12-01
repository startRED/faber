import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PART1 } from './tasks-part1.mjs';
import { PART2 } from './tasks-part2.mjs';

export const TASKS = [...PART1, ...PART2];

export const AGENTS_MD = `# Project Rules

## Proof commands

\`\`\`bash
node --test
\`\`\`
`;

/** Write a task's files into a fresh directory. */
export function materialize(folder, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(folder, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

/** Run a hidden verification snippet against `folder` in an isolated Node subprocess (no shell). */
export function runIsolatedCheck(folder, name, code) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const moduleUrl = JSON.stringify(pathToFileURL(resolve(folder, 'src/index.mjs')).href);
  const full = `import assert from 'node:assert/strict';\nconst ROOT = ${JSON.stringify(resolve(folder))};\nconst mod = await import(${moduleUrl});\n${code}`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', full], {
    cwd: folder,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (result.status === 0) return { name, ok: true };
  const detail = (result.error?.message || result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 400);
  return { name, ok: false, detail };
}

/** Run every hidden check declared by a task and return `{ pass, checks }`. */
export function verifyTask(task, folder) {
  const checks = task.hiddenChecks.map(([name, code]) => runIsolatedCheck(folder, name, code));
  return { pass: checks.every((c) => c.ok), checks };
}
