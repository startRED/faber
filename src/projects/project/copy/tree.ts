// Deleting a folder of Faber's own without ever going through a link in it: a link is removed, what it leads to stays. The
// addon holds each folder it is in by its handle: looking first and deleting by name after lost files outside, when a folder
// was changed for a link in between.
import { removeFolder } from '../../../store/removal.ts';

/** Removes a folder and all in it; one that is gone already is fine. Throws what the disk says about what would not go: who
 * asks tries again, or a later sweep does. */
export const removeTree = (path: string): Promise<void> => removeFolder(path, 0);
