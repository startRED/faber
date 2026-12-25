// Which files a waiting patch writes. Codex's request to apply one (seen on 0.180.0) names its item alone: the files came
// just before, with the item's start, and the guards, the plan and the card must read them.
import { at, isObject, text } from '../json.ts';

export const FILE_CHANGE = 'item/fileChange/requestApproval';
/** The changes of the patches under way, by thread, then by item. A subagent's own thread counts like any other. */
export type Changes = Map<string, Map<string, unknown>>;

/** Read before a request that names the item. A patch that ended, and every one of a turn that ended, is forgotten. */
export const noteChange = (all: Changes, method: string, params: unknown): void => {
  const thread = text(at(params, 'threadId'));
  if (method === 'turn/completed' || method === 'thread/closed') all.delete(thread);
  const item = at(params, 'item');
  // The list may still change while the patch is under way: the last one said is the one that would be applied.
  const updated = method === 'item/fileChange/patchUpdated';
  if (!updated && at(item, 'type') !== 'fileChange') return;
  const id = text(updated ? at(params, 'itemId') : at(item, 'id'));
  const changes = at(updated ? params : item, 'changes');
  if (method === 'item/completed') all.get(thread)?.delete(id);
  if ((!updated && method !== 'item/started') || changes === null) return;
  const patches = all.get(thread) ?? new Map<string, unknown>();
  all.set(thread, patches.set(id, changes));
};

/** The request with the files it writes, unless it lists them itself. One nobody told of stays bare, and only the person answers it. */
export const withChanges = (all: Changes, method: string, params: unknown): unknown => {
  if (method !== FILE_CHANGE || !isObject(params) || at(params, 'changes') !== null) return params;
  const changes = all.get(text(at(params, 'threadId')))?.get(text(at(params, 'itemId')));
  return changes === undefined ? params : { ...params, changes };
};
