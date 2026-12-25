// Which files a waiting patch writes. Codex's request to apply one (seen on 0.180.0) names its item alone: the files came
// just before, with the item's start, and the guards, the plan and the card must read them.
import { at, isObject, text } from '../json.ts';

export const FILE_CHANGE = 'item/fileChange/requestApproval';
const UPDATED = 'item/fileChange/patchUpdated';
/** What Codex waits for an answer to: its request, and how often it was put to the person. */
export interface AskedPatch {
  readonly id: unknown;
  readonly params: unknown;
  readonly times: number;
}
interface Patch {
  changes?: unknown;
  /** Every request made for it, each as it was last put to the person. */
  asked: readonly AskedPatch[];
}
/** The patches under way, by thread, then by item. A subagent's own thread counts like any other. */
export type Patches = Map<string, Map<string, Patch>>;

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const entry = (all: Patches, thread: string, item: string): Patch => {
  const patches = all.get(thread) ?? new Map<string, Patch>();
  const patch = patches.get(item) ?? { asked: [] };
  all.set(thread, patches.set(item, patch));
  return patch;
};

/**
 * Read before a request that names the item. The files of a patch that ended, and all of a turn that ended, are forgotten.
 * Gives back the requests already made for a patch whose files are others now: a yes to what the card showed is no yes to them.
 */
export const noteChange = (all: Patches, method: string, params: unknown): readonly AskedPatch[] => {
  const thread = text(at(params, 'threadId'));
  if (method === 'turn/completed' || method === 'thread/closed') all.delete(thread);
  const item = at(params, 'item');
  const updated = method === UPDATED;
  if (!updated && at(item, 'type') !== 'fileChange') return [];
  const id = text(updated ? at(params, 'itemId') : at(item, 'id'));
  // Its requests stay known until the turn ends: the item may start again under a card that still waits.
  if (method === 'item/completed') {
    const ended = all.get(thread)?.get(id);
    if (ended?.asked.length) delete ended.changes;
    else all.get(thread)?.delete(id);
  }
  // Before the start, an update is the draft the model still writes.
  if (id === '' || (updated ? !all.get(thread)?.has(id) : method !== 'item/started')) return [];
  const patch = entry(all, thread, id);
  const changes = at(updated ? params : item, 'changes') ?? undefined;
  if (same(patch.changes, changes)) return [];
  patch.changes = changes;
  return patch.asked;
};

/** The request with the files it writes, unless it lists them itself. One nobody told of stays bare, and only the person answers it. */
export const withChanges = (all: Patches, method: string, asked: AskedPatch): unknown => {
  const { params } = asked;
  const id = text(at(params, 'itemId'));
  if (method !== FILE_CHANGE || !isObject(params) || at(params, 'changes') !== null || id === '') return params;
  const patch = entry(all, text(at(params, 'threadId')), id);
  patch.asked = [...patch.asked.filter((one) => one.id !== asked.id), asked];
  return patch.changes === undefined ? params : { ...params, changes: patch.changes };
};
