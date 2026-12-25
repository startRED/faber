// Deleting a folder of Faber's own without ever going through a link in it: a link is removed, what it leads to stays. The
// addon holds each folder it is in by its handle: looking first and deleting by name after lost files outside, when a folder
// was changed for a link in between.
import { removeFolder } from '../../../store/removal.ts';

/** What deletes a folder for the caller: at once (`removeTree`), or with rests for the sweep, which nobody waits for. */
export type Erase = (path: string) => Promise<void>;
/** Removes a folder and all in it; one that is gone already is fine. Throws what the disk says about what would not go: who
 * asks tries again, or a later sweep does. */
export const removeTree: Erase = (path) => removeFolder(path, 0);
