// A real git repository for the scenarios that need one (testkit/src/screen/projects_ui.rs and projects.rs).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from './app.ts';
import { startSettings } from './helpers.ts';
import type { Launch } from './sandbox.ts';

/** The git program itself: never a script a shell would have to run. */
function program(): string {
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.join(folder, 'git.exe');
    if (folder && existsSync(file)) return file;
  }
  throw new Error('git is unavailable');
}

/** Runs git in `root` with nothing of the person's: no inherited variables, config, hooks or monitor. */
export function git(root: string, ...args: string[]): string {
  const off = ['-c', 'core.hooksPath=NUL', '-c', 'core.fsmonitor=false'];
  const env = {
    SystemRoot: process.env.SystemRoot ?? '', HOME: root, XDG_CONFIG_HOME: root, USERPROFILE: root,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL', GIT_TERMINAL_PROMPT: '0',
  };
  return execFileSync(program(), [...off, ...args], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
}

/** Settings done, and one project, "Demo", whose folder is a git repository with a single commit. */
export function gitProject(ctx: Ctx): { repo: string; launch: Launch } {
  startSettings(ctx, 'en');
  const repo = path.join(ctx.sandbox.dir, 'repo');
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '--initial-branch=owner');
  git(repo, 'config', 'user.name', 'Fixture');
  git(repo, 'config', 'user.email', 'fixture@example.invalid');
  writeFileSync(path.join(repo, 'fixture'), 'original');
  git(repo, 'add', '--', 'fixture');
  git(repo, 'commit', '--no-gpg-sign', '-m', 'fixture');
  writeFileSync(path.join(ctx.sandbox.data, 'projects.json'), JSON.stringify([{ id: 'demo', name: 'Demo', path: repo }]));
  return { repo, launch: { gitBin: path.dirname(program()) } };
}
