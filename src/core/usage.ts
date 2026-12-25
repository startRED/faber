// The cost of one turn, from the figures a CLI reports.
//
// Claude Code's `total_cost_usd` is cumulative for the conversation, even across a resume, while `usage` is for the turn. The
// engine keeps the last total it trusted and a turn costs the difference.
import type { DoneEvent, EngineEvent } from '../contract/driver.ts';
import type { CostBase, UsagePart, UsagePartTotals } from '../shared/model.ts';

/** Pinned by daily mission allocations; pricing continues to use the single table below. */
export const RATE_DATE = '2026-10-12';

export interface Settled {
  /** What this turn cost, when it can be known. */
  cost: number | null;
  /** The base to keep from now on; null leaves the old one alone. */
  base: CostBase | null;
}

/**
 * `total` is null when the result carried no counters (an aborted turn reports 0 and an empty usage): that is "no
 * information", never a reset. `fresh` is true when the CLI session started in this conversation without a resume.
 */
export function settle(base: CostBase | null, session: string, fresh: boolean, total: number | null): Settled {
  if (total === null || !Number.isFinite(total) || total < 0) return { cost: null, base: null };
  let cost: number | null;
  if (base?.session === session) cost = total >= base.total ? total - base.total : null;
  // A CLI session of its own starts again from zero. A resumed session this engine has no base for (a conversation saved
  // before the base existed): the total is not this turn's, but it is the base from now on.
  else cost = base || fresh ? total : null;
  return { cost, base: { session, total } };
}

/** The part of a turn's prompt that came from the CLI's cache; null when the turn had no prompt. */
export const cacheShare = (input: number, read: number): number | null => (input > 0 ? read / input : null);

/**
 * Below this share of the prompt read from cache, something is probably breaking the prefix (Anthropic's guidance: agent
 * loops read a median 84%; under about 80% a change of model, effort or tools mid-session is the usual suspect).
 */
const CACHE_HEALTHY = 0.8;
/** A smaller prompt is too small for the share to mean anything. */
const CACHE_MIN_INPUT = 2048;

/**
 * True when a turn's cache use is worth a line in the local cache-health log: not the first turn of a fresh process (its
 * cache is empty by definition), a prompt big enough to judge, and a share under the healthy mark.
 */
export function worthLogging(input: number, read: number, cold: boolean): boolean {
  const share = cacheShare(input, read);
  return !cold && input >= CACHE_MIN_INPUT && share !== null && share < CACHE_HEALTHY;
}

type Prices = readonly [input: number, hit: number, write: number, hourWrite: number, output: number];

// Antigravity ids carry the effort (`gemini-4-neon-high`). Standard API prices, cache reads as listed on 2026-12-21, and no
// separate cache-write price.
const PRICES: readonly (readonly [string, Prices])[] = [
  ['gpt-6-astra', [10, 1, 12.5, 12.5, 50]],
  ['gpt-6.3-astra', [8, 0.4, 10, 10, 40]],
  ['gpt-6.2-astra', [8, 0.4, 10, 10, 40]],
  ['gpt-6.2-sol', [2, 0.1, 2.5, 2.5, 10]],
  ['gpt-6.1-sol', [2, 0.1, 2.5, 2.5, 10]],
  ['gpt-6.1-terra', [1, 0.05, 1.25, 1.25, 5]],
  ['gpt-6-luna', [0.1, 0.01, 0.125, 0.125, 0.5]],
  ['claude-fable-5-2', [8, 0.2, 10, 16, 40]],
  ['claude-opus-5-6', [4, 0.2, 5, 8, 20]],
  ['claude-sonnet-5-6', [2, 0.1, 2.5, 4, 10]],
  ['claude-opus-5-5', [4, 0.2, 5, 8, 20]],
  ['claude-sonnet-5-5', [2, 0.1, 2.5, 4, 10]],
  ['claude-haiku-5-5', [0.1, 0.01, 0.125, 0.2, 0.5]],
  ['gemini-4-carbon', [4, 0.2, 4, 4, 20]],
  ['gemini-4-neon', [3, 0.15, 3, 3, 15]],
  ['gemini-helium', [1.5, 0.075, 1.5, 1.5, 7.5]],
  ['gemini-4-hydrogen', [1.5, 0.075, 1.5, 1.5, 7.5]],
];
/** Haiku's price above 100,000 tokens of prompt. */
const HAIKU_LONG: Prices = [0.5, 0.05, 0.625, 1, 2.5];

/**
 * API-equivalent USD from the reported token kinds, at published standard prices checked on 2026-10-12 (GPT-6.2 on
 * 2026-11-17, Gemini 4 on 2026-11-30). Sources: https://developers.openai.com/api/docs/pricing and
 * https://platform.claude.com/docs/en/about-claude/pricing. Input includes both cache categories.
 */
export const apiPrice = (model: string, input: number, output: number, read: number, write: number, write1h: number): number | null =>
  apiPriceForPrompt(model, input, output, read, write, write1h, input);

/** Price a counter delta at its request's context tier; a turn may contain many short requests. */
export function apiPriceForPrompt(
  model: string,
  input: number,
  output: number,
  read: number,
  write: number,
  write1h: number,
  prompt: number,
): number | null {
  const found = PRICES.find(([prefix]) => model.startsWith(prefix));
  if (!found) return null;
  let [base, hit, creation, hour, answer] = found[0] === 'claude-haiku-5-5' && prompt > 100_000 ? HAIKU_LONG : found[1];
  if (model.startsWith('gpt-6') && prompt > 272_000) {
    base *= 2;
    hit *= 2;
    creation *= 2;
    hour *= 2;
    answer *= 1.5;
  }
  const fresh = input - (read + write);
  const short = write - write1h;
  if (fresh < 0 || short < 0 || (input === 0 && output === 0)) return null;
  return (fresh * base + read * hit + short * creation + write1h * hour + output * answer) / 1e6;
}

/**
 * A fresh auxiliary session has only one request: its native API-rated total is that request's own cost. Claude's native
 * total includes sub-model work and its cache lifetimes; Codex is priced from its token deltas. Returns the cost and whether
 * the figure is incomplete.
 */
export function freshPrice(event: EngineEvent, model: string): [number | null, boolean] {
  if (event.type !== 'done') return [null, true];
  const done = event as DoneEvent;
  const total = done.costTotalUsd;
  const native = total !== undefined && Number.isFinite(total) && total >= 0 ? total : null;
  const gpt = model.startsWith('gpt-');
  const cost =
    native ??
    apiPriceForPrompt(
      model,
      done.inputTokens,
      done.outputTokens,
      done.cacheReadTokens,
      done.cacheWriteTokens,
      done.cacheWrite1hTokens,
      gpt ? 0 : done.inputTokens,
    );
  return [cost, cost === null || ((native === null || gpt) && done.incomplete)];
}

/**
 * Which part of Faber triggered an AI call (meta-harness cost ledger: "every part pays its way", R602). `main` is the
 * person's own turn; every other one is overhead Faber added on top. The words are the stable storage keys.
 */
export const USAGE_PARTS: readonly UsagePart[] = [
  'main', 'router', 'clarify', 'title', 'plan', 'compact', 'review', 'helper', 'secondOpinion', 'aside', 'creativeJudge',
  'recovery', 'lesson', 'watcher',
];

export const usagePartFromKey = (key: string): UsagePart | null => USAGE_PARTS.find((part) => part === key) ?? null;

/** True when Faber added this call on top of the person's own main turn. */
export const isOverhead = (part: UsagePart): boolean => part !== 'main';

// Aggregated calls and API-equivalent spend for one part.

const known = (cost: number | null): cost is number => cost !== null && Number.isFinite(cost) && cost >= 0;
const spend = (totals: UsagePartTotals, cost: number): void => {
  totals.apiValueUsd = Math.min(totals.apiValueUsd + cost, Number.MAX_VALUE);
};

export function addCall(totals: UsagePartTotals, cost: number | null, incomplete: boolean): void {
  totals.calls++;
  if (known(cost)) spend(totals, cost);
  if (incomplete || cost === null) totals.unmetered++;
}

/** Settle late cost for a call already counted as unmetered without counting the call a second time. */
export function settleLateCost(totals: UsagePartTotals, cost: number | null): void {
  if (known(cost)) spend(totals, cost);
}

export function mergeTotals(totals: UsagePartTotals, other: UsagePartTotals): void {
  totals.calls += other.calls;
  if (known(other.apiValueUsd)) spend(totals, other.apiValueUsd);
  totals.unmetered += other.unmetered;
}
