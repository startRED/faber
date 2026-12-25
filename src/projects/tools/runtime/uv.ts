// Runs uv, which makes a runtime's Python environment out of files that were already checked. It gets its arguments one by one,
// never a line for a shell, and nothing of the person's environment but where the system and its folders are.
import { isAbsolute } from 'node:path';
import type { NativeChild, SpawnOptions } from '../../../native/types.ts';
import { Fail } from '../../../shared/failure.ts';
import type { ToolRuntime } from '../../../shared/projects.ts';
import { findCliSoon, remembered } from '../../../store/cli.ts';
import { commandOf } from './words.ts';

export const UV_TIMEOUT = 300_000;
const KEPT = new Set(['PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'LOCALAPPDATA', 'APPDATA']);

/** uv on this computer: the program itself, never a script around it. */
export const findUv = remembered(async () => {
  const cli = await findCliSoon('uv');
  return cli && cli.prefix.length === 0 && isAbsolute(cli.command) ? cli.command : undefined;
});
/** The two steps: the environment, then the packages, offline and only with the hashes of the lock. */
export function uvArguments(root: string, runtime: ToolRuntime): [environment: string[], packages: string[]] {
  // With a version of its own, uv fetches exactly that Python and checks it against the hash it ships with.
  const [version, source, prompt] = runtime.python === undefined ? ['3.12', '--no-python-downloads', 'faber-audio'] : [runtime.python, '--managed-python', 'faber-computer'];
  return [
    ['venv', '--python', version, source, '--relocatable', '--link-mode', 'copy', '--prompt', prompt, '.venv'],
    ['pip', 'install', '--python', commandOf(root, runtime), '--offline', '--no-index', '--no-build', '--no-deps', '--find-links', 'wheels', '--require-hashes', '-r', 'requirements.txt'],
  ];
}
export function uvStart(file: string, cwd: string, args: readonly string[], inherited: NodeJS.ProcessEnv = process.env): SpawnOptions {
  const known = (name: string): boolean => KEPT.has(process.platform === 'win32' ? name.toUpperCase() : name) || name === 'SystemRoot';
  const env: Record<string, string | null> = {};
  for (const name of Object.keys(inherited)) if (!known(name)) env[name] = null;
  return { file, args, cwd, env: { ...env, UV_NO_PROGRESS: '1', UV_NO_CONFIG: '1', UV_NO_CACHE: '1' } };
}
export type Start = (options: SpawnOptions) => Promise<NativeChild>;
/** Throws unless uv ends well in time. Whatever happens, nothing it started is left running. */
export async function runUv(start: Start, options: SpawnOptions, timeout = UV_TIMEOUT): Promise<void> {
  const child = await start(options).catch(() => undefined);
  if (!child) throw new Fail('error.tools.install');
  let timer: NodeJS.Timeout | undefined;
  try {
    child.stdin.end();
    child.stdout.resume();
    child.stderr.resume();
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => done(undefined), timeout);
    });
    const code = await Promise.race([child.exited.catch(() => undefined), late]);
    if (code !== 0) throw new Fail('error.tools.install');
  } finally {
    clearTimeout(timer);
    child.close();
  }
}
