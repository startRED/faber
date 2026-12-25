// The branches of copies that are being deleted. They are still there for a moment (a folder with node_modules takes
// seconds), and what only they hold is about to go: they keep nobody else's work.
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
/** A copy was made on it again. Its deletion ending is not told here: git's list may be from the moment before. */
export const inUse = (branch: string): void => void going.delete(`refs/heads/${branch}`);
export const isLeaving = (ref: string): boolean => going.has(ref);
/** Goes up with each deletion: a look at what a copy holds is only good while this stays the same. */
export const deletionsBegun = (): number => begun;
