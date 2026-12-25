// Deleting a folder of Faber's own without ever going through a link in it: a link is removed, what it leads to stays. The
// addon holds each folder it is in by its handle: looking first and deleting by name after lost files outside, when a folder
// was changed for a link in between.
import { missing } from '../../../lib/files.ts';
import { removeTree as removeHeld } from '../../../native/index.ts';

/** Removes a folder and all in it; one that is gone already is fine. Throws what the disk says about what would not go. */
export const removeTree = (path: string): Promise<void> => removeHeld(path).catch((e: unknown) => { if (!missing(e)) throw e; });
