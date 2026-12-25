// Paths that lead through no link: a path is refused when any part of it is one, so nothing is made, read or deleted
// somewhere other than where its name says. The copies and the changes use it.
import { lstatSync, statSync, type Stats } from 'node:fs';
import { lstat, stat } from 'node:fs/promises';
import { missing } from '../../lib/files.ts';
import { Fail } from '../../shared/failure.ts';
import { isAbsolute, parts, spelled } from '../../store/permissions/path.ts';

/** `path`: a link, a file where a folder should be, `..` or a relative path. `read`: the disk did not answer. */
export class LeaseError extends Fail {
  readonly why: 'path' | 'read';
  constructor(why: 'path' | 'read') {
    super(why === 'path' ? 'reason.git.unknown' : 'error.store.read');
    this.why = why;
  }
}

/** Every name on the way to `path`, from below the volume's root (never a link, and Node cannot ask about `\\\\?\\C:\\`); the
 * path itself comes last. */
function steps(path: string): string[] {
  const list = parts(path);
  if (!isAbsolute(path) || list.some((part) => part.kind === 'up')) throw new LeaseError('path');
  const first = list.findIndex((part) => part.kind === 'root');
  return list.slice(first + 1).map((_, i) => spelled(list.slice(0, first + i + 2)));
}

/** Whether `own` (what the name itself is) leads elsewhere. Node takes a mounted volume for a plain folder: what is reached
 * through it is then another folder. */
export const leadsAway = (own: Stats, there: Stats | null): boolean =>
  own.isSymbolicLink() || (there !== null && (own.ino !== there.ino || own.dev !== there.dev));

const judge = (own: Stats, there: Stats | null, last: boolean): void => {
  if (leadsAway(own, there) || (!last && !own.isDirectory())) throw new LeaseError('path');
};
/** A name that is not there yet is fine: it resolves through its real parent. */
const unread = (error: unknown): void => {
  if (error instanceof LeaseError) throw error;
  if (!missing(error)) throw new LeaseError('read');
};

/** Refuses a link in any existing part, Windows junctions included. Answers the path it was given. Throws `LeaseError`. */
export async function realPath(path: string): Promise<string> {
  const all = steps(path);
  for (const [i, step] of all.entries()) {
    try {
      const own = await lstat(step);
      judge(own, own.isDirectory() ? await stat(step) : null, i === all.length - 1);
    } catch (e) {
      unread(e);
    }
  }
  return path;
}
/** The same in one go, for a decision that must not let anything else run between the check and the act. Only for paths in
 * Faber's own data folder: a network folder could hold the main loop. */
export function realPathNow(path: string): string {
  const all = steps(path);
  for (const [i, step] of all.entries()) {
    try {
      const own = lstatSync(step);
      judge(own, own.isDirectory() ? statSync(step) : null, i === all.length - 1);
    } catch (e) {
      unread(e);
    }
  }
  return path;
}
/** Whether `realPath` accepts it. */
export const isReal = async (path: string): Promise<boolean> => realPath(path).then(() => true, () => false);
