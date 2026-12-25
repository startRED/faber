// Codex's patch as the guards read it: the places it writes, never the text it writes there.
import { field, isRecord } from '../lib/json.ts';

/** What a patch writes into a file, in the shapes Codex has listed its changes. */
const TEXTS = new Set(['diff', 'unified_diff', 'content']);
/** A change without its text: a line that mentions `~/.npmrc` opens nothing. */
const withoutText = (change: unknown): unknown => {
  if (Array.isArray(change)) return change.map(withoutText);
  return isRecord(change) ? Object.fromEntries(Object.entries(change).flatMap(([key, value]) => (TEXTS.has(key) ? [] : [[key, withoutText(value)]]))) : change;
};
/** The places alone, as a list. An older Codex keyed its changes by path: each key is a file like any other. */
const placesOnly = (changes: unknown): unknown =>
  isRecord(changes) ? Object.entries(changes).map(([path, change]) => ({ change: withoutText(change), path })) : withoutText(changes);
/** What a request to apply a patch acts on: its changes, and the folder it asks to write in. Undefined when it lists none. */
export const patchAction = (input: unknown): unknown => {
  const [changes, grantRoot] = [field(input, 'changes') ?? null, field(input, 'grantRoot') ?? null];
  if (changes === null) return undefined;
  return grantRoot === null ? placesOnly(changes) : { changes: placesOnly(changes), grantRoot };
};
