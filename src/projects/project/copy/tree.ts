// Deleting a folder of Faber's own without ever going through a link in it: a link is removed, what it leads to stays. The
// addon holds each folder it is in by its handle: looking first and deleting by name after lost files outside, when a folder
// was changed for a link in between.
import { removeFolder, removeWithin } from '../../../store/removal.ts';

/** What deletes a folder for the caller: at once (`removeTree`), or quietly for the sweep, which nobody waits for. */
export type Erase = (path: string) => Promise<void>;
/** Removes a folder and all in it; one that is gone already is fine. Throws what the disk says about what would not go: who
 * asks tries again, or a later sweep does. */
export const removeTree: Erase = (path) => removeFolder(path, 0);

/** The same for `inside` (with `/`) of a copy a program may still write in: no link on the way is followed, also one put there
 * after the last look. */
export type EraseWithin = (root: string, inside: string) => Promise<void>;
export const removeTreeWithin: EraseWithin = (root, inside) => removeWithin(root, inside, 0);
