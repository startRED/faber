// Every English text is shown somewhere: the engine suite's own check (engine/tests/shown_texts.rs), which reads files and
// needs nothing of the engine, compiled by itself. As a test of the engine it cost a landing 48 minutes on 2026-12-23: a wait for
// a build folder, then the whole engine compiled to run it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const folder = join(root, '.faber', 'verify');
mkdirSync(folder, { recursive: true });
const out = mkdtempSync(join(folder, 'shown-texts-'));
const run = (program, args) => {
  const { status, error } = spawnSync(program, args, { cwd: root, env: { ...process.env, CARGO_MANIFEST_DIR: join(root, 'engine') }, stdio: 'inherit', windowsHide: true });
  if (error) console.error(String(error));
  return status ?? 1;
};
try {
  const program = join(out, `shown-texts${process.platform === 'win32' ? '.exe' : ''}`);
  process.exitCode = run('rustc', ['--edition=2024', '--test', join(root, 'engine/tests/shown_texts.rs'), '-C', 'debuginfo=0', '-o', program]) || run(program, []);
} finally { rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
