// contract-request: `engine-store/src/storage.rs`'s shape and marker of a chosen drive's folder belong in src/store; they
// stand here until the storage lane has them.
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { isRemoteDrive } from '../../../native/index.ts';
import { WINDOWS, fileName, isAbsolute, join, parts } from '../../../store/permissions/path.ts';

/** Whether this is where Faber keeps things on a drive the person chose: `Faber-storage` on a disk of this PC. */
export function externalRootName(root: string): boolean {
  const list = parts(root);
  if (!isAbsolute(root) || fileName(root) !== 'Faber-storage' || list.some((part) => part.kind === 'up')) return false;
  if (!WINDOWS) return true;
  const letter = /^(?:\\\\\?\\)?([A-Za-z]):$/.exec(list[0]?.text ?? '')?.[1];
  return letter !== undefined && !isRemoteDrive(letter);
}

/** The folder belongs to this data folder only when its marker says so. At once: leave to change a copy hangs on the answer. */
export function ownsExternalRoot(data: string, root: string): boolean {
  const marker = join(root, '.faber-owner');
  const expected = Buffer.from(data);
  try {
    const meta = lstatSync(marker);
    if (!meta.isFile() || meta.size !== expected.length) return false;
    const file = openSync(marker, 'r');
    try {
      const said = Buffer.alloc(expected.length + 1);
      return said.subarray(0, readSync(file, said, 0, said.length, 0)).equals(expected);
    } finally {
      closeSync(file);
    }
  } catch {
    return false;
  }
}
