// The folders the generated requests are about, and what this engine answers to one: for the fuzzing and for its frozen sample.
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Var, checkedInput, deniesDataWrite, touchesCredentials, touchesSignIn } from '../../../../src/store/permissions.ts';

const FOLDERS = [
  'work/dir/sub', 'work/a b', 'work/nested/.git', 'work/node_modules/x', 'outside/deep', 'data/conversations', 'data/reports/run', 'data/copies', 'home/.codex', 'home/.ssh',
  'home/AppData/Roaming', 'home/AppData/Local', 'moved/cx', 'tmp', 'bin',
];
const FILES = [
  'work/a.txt', 'work/long file name here.txt', 'work/a b/c.txt', 'work/.env', 'work/dir/x.js', 'outside/key.txt', 'data/reports/run/log.txt', 'Faber-storage.json', 'bin/bash.exe',
  'bin/pwsh.exe', 'bin/npm.exe', 'bin/git.exe', 'bin/rg.exe', 'bin/cargo.exe',
];
export const LINKS: Readonly<Record<string, string>> = { 'work/way': 'data', 'work/out': 'outside', 'work/dir/up': '.', 'work/gone': 'nothing', 'work/dir/keys': 'home/.ssh' };

export function layOut(world: string): void {
  for (const dir of FOLDERS) mkdirSync(path.join(world, dir), { recursive: true });
  for (const file of FILES) if (!existsSync(path.join(world, file))) writeFileSync(path.join(world, file), file.endsWith('.json') ? '{}' : 'x');
  for (const [from, to] of Object.entries(LINKS)) {
    try {
      symlinkSync(path.join(world, to), path.join(world, from), 'junction');
    } catch {
      // It is there.
    }
  }
}

/** `full` and `ask` are the levels a person works at, `files` the isolated questions on the side, which decide by themselves. */
export type Mode = 'full' | 'ask' | 'shell' | 'files';
export type Answer = 'data' | 'refused' | 'allow';
/** What the engine answers before anything is sandboxed. */
export async function judge(mode: Mode, tool: string, input: Record<string, unknown>, cwd: string, read: Var): Promise<Answer> {
  if (await deniesDataWrite(mode === 'full' ? 'dontAsk' : mode === 'files' ? 'isolated' : 'ask', tool, input, cwd)) return 'data';
  if (mode === 'files') return (await checkedInput({ root: cwd, tool, input, sandbox: null, resolve: () => null })) ? 'allow' : 'refused';
  if (mode !== 'full') return (await touchesCredentials(input, cwd, read)) ? 'refused' : 'allow';
  const own = typeof input.cwd === 'string' ? path.join(cwd, input.cwd) : null;
  return (await touchesSignIn(input, cwd, read)) || (own !== null && (await touchesSignIn(input, own, read))) ? 'refused' : 'allow';
}
