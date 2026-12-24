// A range of local usage. Saved reply counters already include their helpers, so a reply contributes exactly once.
import type { ActKind, Actor, FaberAct } from './act.ts';
import { apiPrice, byCodePoint, cacheShare, USAGE_PARTS, VENDOR_ORDER, type PartTotals, type Role, type UsagePart, type Vendor } from './pending_a.ts';

const HOUR = 3_600_000;
const HOURS = { '24h': 24, '7d': 7 * 24, '30d': 30 * 24, '90d': 90 * 24 } as const;

export type Window = keyof typeof HOURS;

export const start = (window: Window, now: number): number => Math.max(0, now - HOURS[window] * HOUR);

/** The counters of a saved conversation, without prompts, replies or tool output. */
export interface SavedUsage {
  id: string;
  projectId?: string | null;
  messages: ReplyUsage[];
}

export interface ReplyUsage {
  role: Role;
  at?: number;
  vendor?: Vendor | null;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  cacheWrite1hTokens?: number | null;
  costUsd?: number | null;
  incomplete?: boolean | null;
  acts?: { kind: ActKind; actor: Actor }[];
}

/** The same counters off a message held in memory: only the helpers' acts are kept. */
export function fromMessage(message: Omit<ReplyUsage, 'acts'> & { acts?: FaberAct[] }): ReplyUsage {
  const { role, at, vendor, model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, costUsd, incomplete } = message;
  const acts = (message.acts ?? []).filter((a) => a.kind === 'helper').map(({ kind, actor }) => ({ kind, actor }));
  return { role, at, vendor, model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, costUsd, incomplete, acts };
}

export interface Totals {
  replies: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  apiValueUsd: number;
  unpricedReplies: number;
  partialReplies: number;
  mixedReplies: number;
  cacheHitShare: number | null;
}

export interface UsageRow {
  /** null is unattributed usage, including older replies with blended providers. */
  vendor: Vendor | null;
  /** null is a conversation in Chat. */
  projectId: string | null;
  usage: Totals;
}

export interface PartRow {
  part: UsagePart;
  calls: number;
  apiValueUsd: number;
  unmetered: number;
  overhead: boolean;
}

export interface Report {
  start: number;
  end: number;
  total: Totals;
  rows: UsageRow[];
  unreadableConversations: number;
  /** Per-part cost ledger (R602), sorted costliest first; absent when empty. */
  parts?: PartRow[];
  /** API-equivalent USD added by Faber's own auxiliary parts (everything except `main`). */
  overheadUsd: number;
}

/** Totals with the sums behind the cache share, which are not written. */
interface Tally {
  totals: Totals;
  prompt: number;
  hits: number;
}

const tally = (): Tally => ({
  totals: {
    replies: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    apiValueUsd: 0,
    unpricedReplies: 0,
    partialReplies: 0,
    mixedReplies: 0,
    cacheHitShare: null,
  },
  prompt: 0,
  hits: 0,
});

/** Rust's u64 saturates; a JavaScript number stops being exact at 2^53, so it saturates there. */
const sum = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER);

const missing = (v: unknown): boolean => v === undefined || v === null;

function add(into: Tally, reply: ReplyUsage, mixed: boolean): void {
  const t = into.totals;
  const input = reply.inputTokens ?? 0;
  const output = reply.outputTokens ?? 0;
  const read = reply.cacheReadTokens ?? 0;
  const write = reply.cacheWriteTokens ?? 0;
  const given = reply.costUsd;
  let price: number | null = given != null && Number.isFinite(given) && given >= 0 ? given : null;
  if (price === null && !mixed && !missing(reply.inputTokens) && !missing(reply.outputTokens) && reply.model != null) {
    price = apiPrice(reply.model, input, output, read, write, reply.cacheWrite1hTokens ?? 0);
  }
  t.replies += 1;
  t.inputTokens = sum(t.inputTokens, input);
  t.outputTokens = sum(t.outputTokens, output);
  t.cacheReadTokens = sum(t.cacheReadTokens, read);
  t.cacheWriteTokens = sum(t.cacheWriteTokens, write);
  t.apiValueUsd = Math.min(t.apiValueUsd + (price ?? 0), Number.MAX_VALUE);
  if (price === null) t.unpricedReplies += 1;
  if (reply.incomplete === true || missing(reply.inputTokens) || missing(reply.outputTokens) || missing(reply.cacheReadTokens)) t.partialReplies += 1;
  if (mixed) t.mixedReplies += 1;
  if (!missing(reply.cacheReadTokens) && read <= input) {
    into.prompt = sum(into.prompt, input);
    into.hits = sum(into.hits, read);
  }
  t.cacheHitShare = cacheShare(into.prompt, into.hits);
}

/** A helper of another vendor answered inside this reply, so its counters belong to no one vendor. */
const isMixed = (reply: ReplyUsage): boolean =>
  (reply.acts ?? []).some((a) => a.kind === 'helper' && a.actor.who === 'ai' && a.actor.role === 'helper' && a.actor.vendor !== (reply.vendor ?? null));

export class Meter {
  private start: number;
  private end: number;
  private vendor: Vendor | null;
  unreadableConversations = 0;
  private total = tally();
  private rows = new Map<string, { vendor: Vendor | null; projectId: string | null; tally: Tally }>();

  constructor(window: Window, now: number, vendor: Vendor | null) {
    this.start = start(window, now);
    this.end = now;
    this.vendor = vendor;
  }

  add(saved: SavedUsage): void {
    const projectId = saved.projectId ?? null;
    for (const reply of saved.messages) {
      const at = reply.at ?? 0;
      if (reply.role !== 'assistant' || at === 0 || at < this.start || at > this.end) continue;
      const mixed = isMixed(reply);
      const vendor = mixed ? null : (reply.vendor ?? null);
      if (this.vendor !== null && vendor !== this.vendor) continue;
      add(this.total, reply, mixed);
      const key = JSON.stringify([vendor, projectId]);
      let row = this.rows.get(key);
      if (!row) this.rows.set(key, (row = { vendor, projectId, tally: tally() }));
      add(row.tally, reply, mixed);
    }
  }

  finish(): Report {
    // Rust's BTreeMap order: no vendor first, then as declared; no project first, then by bytes.
    const rank = (v: Vendor | null) => (v === null ? -1 : VENDOR_ORDER.indexOf(v));
    const rows = [...this.rows.values()].sort((a, b) => {
      const by = rank(a.vendor) - rank(b.vendor);
      if (by !== 0 || a.projectId === b.projectId) return by;
      if (a.projectId === null || b.projectId === null) return a.projectId === null ? -1 : 1;
      return byCodePoint(a.projectId, b.projectId);
    });
    return {
      start: this.start,
      end: this.end,
      total: this.total.totals,
      rows: rows.map((r) => ({ vendor: r.vendor, projectId: r.projectId, usage: r.tally.totals })),
      unreadableConversations: this.unreadableConversations,
      overheadUsd: 0,
    };
  }
}

/** The sorted `PartRow`s and the total Faber overhead in USD from per-part totals. */
export function partRows(totals: Partial<Record<UsagePart, PartTotals>>): [PartRow[], number] {
  let overheadUsd = 0;
  const rows: PartRow[] = [];
  for (const part of USAGE_PARTS) {
    const t = totals[part];
    if (!t || t.calls <= 0) continue;
    const overhead = part !== 'main';
    if (overhead && Number.isFinite(t.apiValueUsd) && t.apiValueUsd >= 0) overheadUsd = Math.min(overheadUsd + t.apiValueUsd, Number.MAX_VALUE);
    rows.push({ part, calls: t.calls, apiValueUsd: t.apiValueUsd, unmetered: t.unmetered, overhead });
  }
  rows.sort((a, b) => b.apiValueUsd - a.apiValueUsd || b.calls - a.calls);
  return [rows, overheadUsd];
}
