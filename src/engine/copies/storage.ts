// Where a conversation's copy may live: Faber's data folder, or its folder on a drive the person chose.
import type { WorkCopy } from '../../shared/model.ts';
import { externalRootName, ownsExternalRoot } from '../../projects/project/copy/external.ts';
import { copyFolder, home } from '../../projects/project/copy.ts';
import { pathWithin, sameFolder } from '../../projects/project/git.ts';
import { realPathNow } from '../../projects/project/lease.ts';
import { join } from '../../store/permissions/path.ts';

const isPlain = (path: string): boolean => {
  try {
    return realPathNow(path) === path;
  } catch {
    return false;
  }
};

export interface Storage {
  /** The data folder, or a chosen one that is there and carries this data folder's mark. */
  available(root: string): boolean;
  /** The folder that holds the copy; null for one inside a chosen folder under another name. */
  of(id: string, copy: WorkCopy): string | null;
  /** Where the agent works in the copy, when that is truly inside it. */
  folder(id: string, copy: WorkCopy): string | null;
}
/** At once, since what may start or change in a copy hangs on the answers: a few names looked up on a disk of this PC. */
export function storageOf(data: string, chosen: () => readonly string[]): Storage {
  const available = (root: string): boolean => root === data || (externalRootName(root) && isPlain(home(root)) && ownsExternalRoot(data, root));
  const of = (id: string, copy: WorkCopy): string | null => {
    const root = [data, ...chosen()].find((one) => sameFolder(join(home(one), id), copy.path));
    if (root !== undefined) return root;
    // A copy recorded before storage could be chosen, or at a path no chosen folder holds, keeps the main data folder's
    // rules, as it always had. No link on the way: one could lead into a chosen folder's copy of another conversation.
    return !chosen().some((one) => pathWithin(copy.path, home(one))) && isPlain(copy.path) ? data : null;
  };
  return {
    available, of,
    folder: (id, copy) => {
      const [root, folder] = [of(id, copy), copyFolder(copy)];
      if (root === null || root === data) return root && folder;
      return available(root) && pathWithin(folder, copy.path) && isPlain(folder) ? folder : null;
    },
  };
}
