// Git's own housekeeping, shared by every copy of a project: small steps, offline, in idle time. No history and no working
// file is removed.
import { stat } from 'node:fs/promises';
import { isUtf8 } from 'node:buffer';
import { withoutLineEnd } from '../../lib/text.ts';
import { canonicalizeLater } from '../../store/permissions/disk.ts';
import { isAbsolute, join } from '../../store/permissions/path.ts';
import { GitError, invocation, type Executor, type Invocation } from './git.ts';
import { isReal } from './lease.ts';

const HOUR = 3_600_000;
/** At most one sweep an hour, the failed ones included, and never two at once. Times are from a clock that only goes on. */
export class Sweeps {
  #last: number | null = null;
  #running = false;
  begin(now: number): boolean {
    if (this.#running || (this.#last !== null && now - this.#last < HOUR)) return false;
    this.#last = now;
    this.#running = true;
    return true;
  }
  finish(): void {
    this.#running = false;
  }
  get running(): boolean {
    return this.#running;
  }
}

export const maintenanceCall = (root: string): Invocation =>
  invocation(root, [
    '-c', 'core.alternateRefsCommand=',
    '-c', 'pack.threads=1',
    '-c', 'pack.windowMemory=16m',
    '-c', 'maintenance.loose-objects.auto=1000',
    '-c', 'maintenance.loose-objects.batchSize=5000',
    'maintenance', 'run', '--auto', '--quiet', '--task=loose-objects', '--task=incremental-repack', '--task=commit-graph',
  ]);

const LONGEST = 32 * 1024;
/** Where the repository of `root` keeps its objects, when every folder on the way is a plain one. */
async function objectsOf(git: Executor, root: string): Promise<string | null> {
  const call = invocation(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'], performance.now() + 10_000);
  const out = await git.executeWindow(call, 0, LONGEST);
  if (!out.success || out.stdout.length > LONGEST || !isUtf8(out.stdout)) return null;
  const common = withoutLineEnd(out.stdout.toString());
  if (!isAbsolute(common)) return null;
  for (const inside of ['', 'objects', 'objects/pack', 'objects/info', 'objects/info/commit-graphs']) {
    if (!(await isReal(inside ? join(common, inside) : common))) return null;
  }
  const real = await canonicalizeLater(common);
  if (!real.ok) return null;
  const objects = await stat(join(real.value, 'objects')).catch(() => null);
  return objects?.isDirectory() ? real.value : null;
}

/** Asks git once per repository, while `idle` says so. Missing git, unsafe paths and tasks it does not have are harmless.
 * Answers how many repositories were done. */
export async function tidy(git: Executor, roots: readonly string[], idle: () => boolean | Promise<boolean>): Promise<number> {
  const seen = new Set<string>();
  let done = 0;
  for (const written of roots) {
    if (!(await idle())) break;
    const root = await canonicalizeLater(written);
    if (!root.ok || !(await isReal(root.value))) continue;
    try {
      const common = await objectsOf(git, root.value);
      if (common === null || seen.has(common)) continue;
      seen.add(common);
      if (!(await idle())) break;
      await git.maintain(root.value);
      done++;
    } catch (e) {
      if (!(e instanceof GitError)) throw e;
    }
  }
  return done;
}
