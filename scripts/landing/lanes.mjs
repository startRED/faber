// Lane claims (R154, docs/dev/workflow.md#lane-claims): a worktree on a branch says in `.faber-lane` which product-map
// areas and which files it will change, before it changes one.
//
//   node scripts/landing/lanes.mjs    stops when a changed file is not claimed, an area is not in the map or a claim overlaps
//                             another worktree's; then installs the pre-push guard and prints a red base
//
// `own` is the lane's alone; `share` is a file several lanes may append to. A path claims itself and everything under it.
// The main checkout and detached worktrees need no claim, and another lane's claim nobody saved for a day is ignored.

import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const FILE = '.faber-lane';
const STALE_MS = 24 * 60 * 60 * 1000;

/** The areas and paths of a claim; throws on anything vague. */
export function parse(text) {
  const claim = { areas: [], paths: [] };
  for (const line of text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
    const at = line.indexOf(':');
    const key = line.slice(0, at).trim();
    const value = at < 0 ? '' : line.slice(at + 1).trim();
    if (!value || !['area', 'own', 'share'].includes(key)) throw new Error(`\`${line}\`: write \`area:\`, \`own:\` or \`share:\` and a value`);
    if (key === 'area') {
      claim.areas.push(value);
      continue;
    }
    const path = value.replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    if (!path || path.startsWith('/') || path.includes(':') || path.split('/').some((part) => part === '..' || part === '.')) {
      throw new Error(`\`${line}\`: claim files or folders inside the repository, never all of it`);
    }
    claim.paths.push([path, key === 'share']);
  }
  if (!claim.areas.length) throw new Error('name at least one area (`area: none` for work no person sees)');
  return claim;
}

// Windows and macOS ignore case in file names.
function covers(claimed, path) {
  const [a, b] = [claimed.toLowerCase(), path.toLowerCase()];
  return b === a || b.startsWith(`${a}/`);
}

/** The names an area may take: every heading and the first cell of every table row of the product map, in lower case. */
export function mapAreas(map) {
  return map.split('\n')
    .map((l) => (l.startsWith('#') ? l.replace(/^#+/, '') : l.startsWith('|') ? l.slice(1).split('|')[0] : ''))
    .map((name) => name.trim().replace(/^`+|`+$/g, '').toLowerCase())
    .filter((name) => name && !name.startsWith(':-'));
}

/** What is wrong with a claim, given the changed files, the map's areas and the other live claims with their folders. */
export function problems(mine, changed, areas, others) {
  const found = mine.areas
    .filter((a) => a.toLowerCase() !== 'none' && !areas.includes(a.toLowerCase()))
    .map((a) => `area \`${a}\` is not in docs/product-map.md: use a heading or the first cell of a row, or \`none\``);
  const loose = changed.filter((file) => !mine.paths.some(([path]) => covers(path, file)));
  if (loose.length) found.push(`changed but not claimed: ${loose.join(', ')}. Claim them in ${FILE} as \`own:\` or \`share:\``);
  for (const [place, other] of others) {
    for (const [path, shared] of mine.paths) {
      for (const [theirs, theirShare] of other.paths) {
        if ((!covers(path, theirs) && !covers(theirs, path)) || (shared && theirShare)) continue;
        found.push(`\`${path}\` overlaps \`${theirShare ? 'share' : 'own'}: ${theirs}\` of the lane in ${place}. Two writers never touch the same files: wait for it to land, or ask the lead session`);
      }
    }
  }
  return found;
}

/** The paths in the output of `git status --porcelain -uall`; a rename lists both names. */
export function changedPaths(porcelain) {
  return porcelain.split('\n').filter((line) => line.length > 3)
    .flatMap((line) => line.slice(3).split(' -> '))
    .map((path) => path.trim().replace(/^"+|"+$/g, '').replaceAll('\\', '/'));
}

/** The worktrees of `git worktree list --porcelain`, the main checkout first, each with whether it is on a branch. */
export function worktrees(porcelain) {
  const list = [];
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) list.push({ path: line.slice(9).trim(), branch: false });
    else if (line.startsWith('branch ') && list.length) list.at(-1).branch = true;
  }
  return list;
}

const attempt = (read) => {
  try {
    return read();
  } catch {
    return null;
  }
};

/** What is wrong with the claim of the lane in `root`; empty for the main checkout and detached worktrees. */
export function check(root, porcelain, changed, { real = realpathSync.native, read = (p) => readFileSync(p, 'utf8'), saved = (p) => statSync(p).mtimeMs, now = Date.now() } = {}) {
  const list = worktrees(porcelain);
  const here = attempt(() => real(root));
  const index = list.findIndex(({ path }) => attempt(() => real(path)) === here);
  if (index <= 0 || !list[index].branch) return [];
  const text = attempt(() => read(join(root, FILE)));
  if (text === null) {
    return changed.length ? [`this worktree changes files but claims none: write ${FILE} at its root first (docs/dev/workflow.md#lane-claims)`] : [];
  }
  let mine;
  try {
    mine = parse(text);
  } catch (error) {
    return [`${FILE}: ${error.message}`];
  }
  const others = list.flatMap(({ path }, i) => {
    if (i === index) return [];
    const file = join(path, FILE);
    const claim = attempt(() => (now - saved(file) < STALE_MS ? parse(read(file)) : null));
    return claim ? [[path, claim]] : [];
  });
  return problems(mine, changed, mapAreas(attempt(() => read(join(root, 'docs/product-map.md'))) ?? ''), others);
}

const MARK = '# faber: red base guard';
/** The pre-push hook: a worktree whose branch predates the script, or a PC without Node, pushes as before. */
export const HOOK = `#!/bin/sh
${MARK}
# Written by \`node scripts/landing/lanes.mjs\`. Refuses a push onto a red dev, or one that carries a number
# placeholder (docs/dev/workflow.md#red-base). \`FABER_PUSH_ON_RED=1 git push\` pushes the fix.
command -v node >/dev/null 2>&1 || exit 0
# The second place is where a branch cut before 2027 has it: every worktree shares this hook.
for guard in scripts/landing/base.mjs scripts/base.mjs; do [ -f "$guard" ] && exec node "$guard" pre-push "$@"; done
exit 0
`;
/** Whether the hook file should be written: it is missing, or it is an older copy of Faber's. */
export const shouldWrite = (existing) => existing === null || (existing !== HOOK && existing.split('\n')[1] === MARK);

const root = resolve(import.meta.dirname, '../..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 16 << 20 });

/** CI checks the commit itself and needs no hook; a folder that is not a clone has nowhere to put one. */
function install() {
  if (process.env.CI) return;
  attempt(() => {
    const hook = resolve(root, git('rev-parse', '--git-path', 'hooks').trim(), 'pre-push');
    if (!shouldWrite(attempt(() => readFileSync(hook, 'utf8')))) return;
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, HOOK);
    chmodSync(hook, 0o755);
  });
}

function main() {
  const changed = changedPaths(git('-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'));
  const found = check(root, git('worktree', 'list', '--porcelain'), changed);
  for (const problem of found) console.log(`FAIL  lane    ${problem}`);
  if (found.length) return 1;
  install();
  if (!process.env.CI) {
    spawnSync(process.execPath, [join(root, 'scripts', 'landing', 'base.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true });
  }
  console.log('Lane claims hold.');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  // `npm ci` runs `lanes.mjs hook` (package.json, prepare): the hook only, no claims.
  if (process.argv[2] === 'hook') install();
  else process.exitCode = main();
}
