// The branches of copies that keep nobody else's work: those being deleted, still there for a moment (a folder with
// node_modules takes seconds), and those being made, which go again when no conversation comes of them.
const going = new Set<string>();
let begun = 0;

/** Said in the same step as the decision to delete. True when it was not leaving already. */
export function leaving(branch: string): boolean {
  const ref = `refs/heads/${branch}`;
  if (going.has(ref)) return false;
  going.add(ref);
  begun++;
  return true;
}
/** A copy is being made on it, and no conversation has it yet. */
export const notYet = (branch: string): void => void going.add(`refs/heads/${branch}`);
/** A conversation has a copy on it. That a deletion ended is not told here: git's list may be from the moment before. */
export const inUse = (branch: string): void => void going.delete(`refs/heads/${branch}`);
export const isLeaving = (ref: string): boolean => going.has(ref);
/** Goes up with each deletion: a look at what a copy holds is only good while this stays the same. */
export const deletionsBegun = (): number => begun;
