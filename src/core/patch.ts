// Codex's patch as the guards read it: the places it writes, never the text it writes there.
import { field, isRecord } from '../lib/json.ts';

/** What a patch writes into a file, in the shapes Codex has listed its changes. */
const TEXTS = new Set(['diff', 'unified_diff', 'content']);
/** The same changes without their text: a line that mentions `~/.npmrc` opens nothing. */
export const placesOnly = (changes: unknown): unknown => {
  if (Array.isArray(changes)) return changes.map(placesOnly);
  return isRecord(changes) ? Object.fromEntries(Object.entries(changes).flatMap(([key, value]) => (TEXTS.has(key) ? [] : [[key, placesOnly(value)]]))) : changes;
};
/** What a request to apply a patch acts on: its changes, and the folder it asks to write in. Undefined when it lists none. */
export const patchAction = (input: unknown): unknown => {
  const [changes, grantRoot] = [field(input, 'changes') ?? null, field(input, 'grantRoot') ?? null];
  if (changes === null) return undefined;
  return grantRoot === null ? placesOnly(changes) : { changes: placesOnly(changes), grantRoot };
};
