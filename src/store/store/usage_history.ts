// Usage accounting on demand: one saved conversation at a time, and only its counters leave the worker thread.
import { join } from 'node:path';
import type { Meter, ReplyUsage, SavedUsage } from '../../core/usage_history.ts';
import { missing } from '../../lib/files.ts';
import { type Codec, bool, def, f64, list, opt, req, str, struct, u64 } from '../../shared/codec/codec.ts';
import { decode } from '../../shared/codec/json.ts';
import { actKind, actor, role, vendor } from '../../shared/codec/model.ts';
import type { Summary } from '../../shared/model.ts';
import { fault, plainId, utf8 } from '../fault.ts';
import { recordBytes } from '../records.ts';
import { CONVERSATIONS_DIR } from '../archive.ts';

type Act = NonNullable<ReplyUsage['acts']>[number];
const act: Codec<Act> = struct<Act>({ kind: req(actKind), actor: req(actor) });
/** A message's counters; its words and its tools' output are dropped as it is read. */
const reply = struct<ReplyUsage>({
  role: req(role),
  at: def(u64, () => 0),
  vendor: opt(vendor),
  model: opt(str),
  inputTokens: opt(u64),
  outputTokens: opt(u64),
  cacheReadTokens: opt(u64),
  cacheWriteTokens: opt(u64),
  cacheWrite1hTokens: opt(u64),
  costUsd: opt(f64),
  incomplete: opt(bool),
  acts: def(list(act), () => []),
});
type Main = { id: string; projectId?: string; newestMessages?: ReplyUsage[]; messages?: ReplyUsage[] };
const main = struct<Main>({ id: req(str), projectId: opt(str), newestMessages: opt(list(reply)), messages: opt(list(reply)) });

/** The counters of one saved conversation, its earlier parts included. Throws when any of its files cannot be read. */
export const savedUsage = async (root: string, id: string): Promise<SavedUsage> => {
  for (let left = 3; ; left--) {
    try {
      return await readOnce(join(root, CONVERSATIONS_DIR), id);
    } catch (e) {
      // A save may replace the main file and remove an old part meanwhile: then the new one is read.
      if (!missing(e) || left === 0) throw e;
    }
  }
};
const readOnce = async (directory: string, id: string): Promise<SavedUsage> => {
  let head: Main | undefined;
  const earlier: ReplyUsage[] = [];
  for await (const bytes of recordBytes(directory, id)) {
    if (head) for (const m of decode(list(reply), utf8(bytes))) earlier.push(m);
    else head = decode(main, utf8(bytes));
  }
  const newest = head?.newestMessages ?? head?.messages;
  // A file without its messages is damaged, never an empty conversation.
  if (!head || !newest) throw fault('corrupt');
  return { id: head.id, ...(head.projectId === undefined ? {} : { projectId: head.projectId }), messages: [...earlier, ...newest] };
};

export interface UsageInput {
  ids: readonly string[];
  project: string | undefined;
}
/** The conversations that may hold usage since `since`, from the list's rows. */
export const usageInput = (rows: readonly Summary[], since: number, project?: string): UsageInput => ({
  ids: rows.filter((r) => r.updatedAt >= since && (project === undefined || r.projectId === project)).map((r) => r.id),
  project,
});

/**
 * Adds the conversations in memory (`live`), then every saved one that is not among them. `read` is `savedUsage` on the
 * worker thread (the job `savedUsage`): a history of hundreds of megabytes is never parsed on the engine's loop.
 */
export const collect = async ({ ids, project }: UsageInput, meter: Meter, live: readonly SavedUsage[], read: (id: string) => Promise<SavedUsage>): Promise<void> => {
  const inMemory = new Set(live.map((c) => c.id));
  for (const c of live) meter.add(c);
  for (const id of ids) {
    if (inMemory.has(id)) continue;
    const found = plainId(id) ? await read(id).catch(() => undefined) : undefined;
    if (found?.id !== id) {
      meter.unreadableConversations++;
      continue;
    }
    if (project === undefined || found.projectId === project) meter.add(found);
  }
};
