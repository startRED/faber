// A repository git would answer about, without git: whether the copy has changes, and which refs hold its branch's tip.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type Says, type Scripted, scripted } from './git_support.ts';

export const HEAD = '1'.repeat(40);
/** A commit the agent made on a detached HEAD in its copy: no branch holds it. */
export const LOOSE = '2'.repeat(40);

export interface Repo extends Scripted {
  root: string;
  dirty: boolean;
  /** Besides the copy's own branch: a ref of the person's that holds its commits (saved), or none (unsaved). */
  held: boolean;
  /** Every copy's branch holds the others' commits: they branched one from the other. */
  related: boolean;
  /** The person's branch has the copy's work. */
  merged: boolean;
  /** The agent left its branch: the copy's HEAD is a commit no branch has. */
  detached: boolean;
  tracked: string;
  /** What `ls-files -v` says: files git was told not to look at. */
  marked: string;
  ignored: boolean;
  /** Status lines git gives only when asked in full: new files the repository's settings hide, and files it ignores. */
  hidden: string;
  left: string;
  /** Git cannot read the copy. */
  unreadable: boolean;
  /** Each runs once, at that moment of git's work. */
  onAdd?: (() => unknown) | undefined;
  /** Git refuses to bring a copy forward: another git holds its lock. */
  locked: boolean;
  onStatus?: (() => unknown) | undefined;
  onIgnored?: (() => unknown) | undefined;
  beforeBranchDelete?: (() => unknown) | undefined;
  onBranchLookup?: (() => unknown) | undefined;
  /** What every copy's HEAD is, unless it is on no branch; false when git does not say. */
  head: string | false;
  /** What every branch of Faber's is at. */
  tip: string;
  /** The work trees git knows, there or not: path, then branch. */
  readonly trees: Map<string, string>;
  /** Every call's arguments joined by a space. */
  said(): string[];
}

export const repository = (root: string): Repo => {
  const once = async (name: 'onAdd' | 'onStatus' | 'onIgnored' | 'beforeBranchDelete' | 'onBranchLookup'): Promise<boolean> => {
    const hook = repo[name];
    repo[name] = undefined;
    await hook?.();
    return hook !== undefined;
  };
  const branchOf = (cwd: string): string => {
    try {
      return readFileSync(join(cwd, '.branch'), 'utf8');
    } catch {
      return '';
    }
  };
  const branches = new Set<string>();
  const trees = new Map<string, string>();
  const answer = async (args: readonly string[], cwd: string): Promise<Says> => {
    const line = args.join(' ');
    const last = args.at(-1) ?? '';
    if (line === 'rev-parse --show-toplevel --show-prefix') return `${repo.root}\n\n`;
    if (line === 'rev-parse --verify --quiet HEAD^{commit}') return `${HEAD}\n`;
    if (line === 'symbolic-ref --quiet HEAD') return cwd === repo.root ? 'refs/heads/main\n' : !repo.detached && `refs/heads/${branchOf(cwd)}\n`;
    if (line === 'symbolic-ref --quiet --short HEAD') return branchOf(cwd);
    if (line === 'rev-parse --absolute-git-dir') return `${join(repo.root, '.git/worktrees', basename(cwd))}\n`;
    if (line === 'rev-parse --path-format=absolute --git-common-dir') return `${join(repo.root, '.git')}\n`;
    if (line === 'rev-parse --verify --quiet HEAD') return repo.detached ? LOOSE : repo.head;
    if (line.startsWith('rev-parse --verify --quiet refs/heads/faber/')) {
      await once('onBranchLookup');
      return branches.has(last.slice('refs/heads/'.length)) && `${repo.tip}\n`;
    }
    if (line.startsWith('worktree add')) {
      const rest = args.slice(args[2] === '--lock' ? 3 : 2);
      const [path = '', branch = ''] = rest[0] === '-b' ? [rest[3], rest[1]] : [rest[1], rest[2]];
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, '.branch'), branch);
      const own = join(repo.root, '.git/worktrees', basename(path));
      mkdirSync(own, { recursive: true });
      writeFileSync(join(own, 'index'), '');
      writeFileSync(join(path, '.git'), `gitdir: ${own.replaceAll('\\', '/')}\n`);
      branches.add(branch);
      trees.set(path, branch);
      await once('onAdd');
      return '';
    }
    if (line.startsWith('status --porcelain -z')) {
      if (repo.unreadable) return false;
      if (await once('onStatus')) return '';
      return `${repo.dirty ? ' M src/lib.rs\0' : ''}${args.includes('--untracked-files=all') ? repo.hidden : ''}${args.includes('--ignored=matching') ? repo.left : ''}`;
    }
    if (line.startsWith('for-each-ref --contains')) return args[2] === LOOSE ? '' : `${[...branches].slice(0, repo.related ? undefined : 1).map((b) => `refs/heads/${b}\n`).join('')}${repo.held ? 'refs/heads/main\n' : ''}`;
    if (line.startsWith('for-each-ref --format=%(upstream)')) return '\n';
    if (line.startsWith('merge-base --is-ancestor')) return repo.merged && '';
    if (args[0] === 'merge-base' || args[0] === 'diff') return false;
    if (line === 'worktree list --porcelain -z') {
      return [[repo.root, 'main'], ...trees].map(([at, branch]) => `worktree ${at}\0HEAD ${repo.detached ? LOOSE : repo.tip}\0branch refs/heads/${branch}\0\0`).join('');
    }
    if (line.startsWith('worktree remove --force --force -- ')) return trees.delete(last) && '';
    if (line.startsWith('reset --keep ')) return !repo.locked && '';
    if (line.startsWith('branch -m ')) {
      const [, , from = '', to = ''] = args;
      if (branches.has(to) || !branches.delete(from)) return false;
      branches.add(to);
      trees.set(cwd, to);
      writeFileSync(join(cwd, '.branch'), to);
      return '';
    }
    if (line.startsWith('branch -D')) {
      await once('beforeBranchDelete');
      branches.delete(last);
      return '';
    }
    if (args[0] === 'maintenance') return '';
    if (line === 'ls-files -v -z') return repo.marked;
    if (args[0] === 'ls-files') return repo.tracked;
    if (line.startsWith('--no-literal-pathspecs check-ignore --quiet -- ./')) {
      await once('onIgnored');
      return repo.ignored && '';
    }
    throw new Error(`unexpected git command: ${line}`);
  };
  const repo: Repo = {
    ...scripted(answer), root, dirty: false, held: false, related: false, merged: false, detached: false, locked: false, tracked: '', marked: '', tip: HEAD, head: HEAD, ignored: false, hidden: '', left: '', unreadable: false, trees,
    said: () => repo.calls.map(({ args }) => args.join(' ')),
  };
  return repo;
};
