// What `npm run proof` passed on, by the very files, so `ship.mjs` does not prove the same files on the same base once more a
// moment later. Kept in the repository's own Git folder, for this Node only; any changed file or base is another key.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const KEPT = 50;
const git = (cwd, args, env = process.env) => execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const store = (cwd) => resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']), 'faber-proved.json');
const read = (cwd) => {
  try {
    const keys = JSON.parse(readFileSync(store(cwd), 'utf8'));
    return Array.isArray(keys) ? keys : [];
  } catch { return []; }
};
const key = (tree, base) => `${tree} on ${base} by ${process.version}`;

/** The files as a commit of everything here would hold them, and the base they are compared with. The index stays as it is. */
export function filesNow(cwd, base = 'origin/dev') {
  const folder = mkdtempSync(join(tmpdir(), 'faber-proved-'));
  try {
    const index = join(folder, 'index');
    const own = resolve(cwd, git(cwd, ['rev-parse', '--git-path', 'index']));
    if (existsSync(own)) copyFileSync(own, index);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    git(cwd, ['add', '--all'], env);
    return { tree: git(cwd, ['write-tree'], env), base: git(cwd, ['merge-base', base, 'HEAD']) };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

export const proved = (cwd, { tree, base }) => read(cwd).includes(key(tree, base));

export function remember(cwd, { tree, base }) {
  const mine = key(tree, base);
  writeFileSync(store(cwd), JSON.stringify([mine, ...read(cwd).filter((other) => other !== mine)].slice(0, KEPT)));
}
