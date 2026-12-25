// The cost of one turn, from the figures a CLI reports.
//
// Claude Code's total is cumulative for the conversation, even across a resume, while its token counts are for the turn. The
// engine keeps the last total it trusted and a turn costs the difference.
import type { EngineEvent } from '../contract/driver.ts';
import type { CostBase, UsagePart, UsagePartTotals } from '../shared/model.ts';

export const RATE_DATE = '2026-10-12';

export interface Settled {
  readonly cost: number | null;
  readonly base: CostBase | null;
}
const isCost = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v >= 0;

/** What a turn cost, and the total the next one is measured from. `fresh`: the session began with this turn. */
export function settle(base: CostBase | null, session: string, fresh: boolean, total: number | null | undefined): Settled {
  if (!isCost(total)) return { cost: null, base: null };
  let cost: number | null;
  if (base?.session === session) cost = total >= base.total ? total - base.total : null;
  // A session of its own starts again from zero. One this engine has no base for (saved before the base existed) went on
  // from an earlier total: it says nothing of this turn, and is the base from now on.
  else cost = base || fresh ? total : null;
  return { cost, base: { session, total } };
}

export const cacheShare = (input: number, read: number): number | null => (input > 0 ? read / input : null);
const CACHE_HEALTHY = 0.8;
const CACHE_MIN_INPUT = 2048;
/** Whether a turn read too little of a big prompt from the cache. A cold one, first of its process, has no cache to read. */
export const worthLogging = (input: number, read: number, cold: boolean): boolean => !cold && input >= CACHE_MIN_INPUT && read / input < CACHE_HEALTHY;

/**
 * Published standard prices, checked on 2026-10-12 (GPT-6.2 on 2026-11-17, Gemini 4 on 2026-11-30, its cache reads on
 * 2026-12-21): https://developers.openai.com/api/docs/pricing and https://platform.claude.com/docs/en/about-claude/pricing.
 * [model prefix, input, cache read, cache write, one-hour write, output] in US$ per million tokens.
 */
const PRICES: [string, number, number, number, number, number][] = [
  ['gpt-6-astra', 10, 1, 12.5, 12.5, 50],
  ['gpt-6.3-astra', 8, 0.4, 10, 10, 40],
  ['gpt-6.2-astra', 8, 0.4, 10, 10, 40],
  ['gpt-6.2-sol', 2, 0.1, 2.5, 2.5, 10],
  ['gpt-6.1-sol', 2, 0.1, 2.5, 2.5, 10],
  ['gpt-6.1-terra', 1, 0.05, 1.25, 1.25, 5],
  ['gpt-6-luna', 0.1, 0.01, 0.125, 0.125, 0.5],
  ['claude-fable-5-2', 8, 0.2, 10, 16, 40],
  ['claude-opus-5-6', 4, 0.2, 5, 8, 20],
  ['claude-sonnet-5-6', 2, 0.1, 2.5, 4, 10],
  ['claude-opus-5-5', 4, 0.2, 5, 8, 20],
  ['claude-sonnet-5-5', 2, 0.1, 2.5, 4, 10],
  ['claude-haiku-5-5', 0.1, 0.01, 0.125, 0.2, 0.5],
  ['gemini-4-carbon', 4, 0.2, 4, 4, 20],
  ['gemini-4-neon', 3, 0.15, 3, 3, 15],
  ['gemini-helium', 1.5, 0.075, 1.5, 1.5, 7.5],
  ['gemini-4-hydrogen', 1.5, 0.075, 1.5, 1.5, 7.5],
];

/** The API's price for these tokens, at the context tier of a request of `prompt` tokens. `input` includes both cache kinds. */
export function apiPriceForPrompt(model: string, input: number, output: number, read: number, write: number, write1h: number, prompt: number): number | null {
  const found = PRICES.find(([prefix]) => model.startsWith(prefix));
  if (!found) return null;
  let [, base, hit, creation, hour, answer] = found;
  if (model.startsWith('claude-haiku-5-5') && prompt > 100_000) [base, hit, creation, hour, answer] = [0.5, 0.05, 0.625, 1, 2.5];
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

export const apiPrice = (model: string, input: number, output: number, read: number, write: number, write1h: number): number | null =>
  apiPriceForPrompt(model, input, output, read, write, write1h, input);

/**
 * What a session apart, of one request, cost, and whether the figure is incomplete. Claude Code's own total is that request's
 * cost, sub-models included; Codex is priced from its token counts.
 */
export function freshPrice(event: EngineEvent, model: string): { cost: number | null; incomplete: boolean } {
  if (event.type !== 'done') return { cost: null, incomplete: true };
  const native = isCost(event.costTotalUsd) ? event.costTotalUsd : null;
  const tokensOnly = model.startsWith('gpt-');
  const cost = native ?? apiPriceForPrompt(model, event.inputTokens, event.outputTokens, event.cacheReadTokens, event.cacheWriteTokens, event.cacheWrite1hTokens, tokensOnly ? 0 : event.inputTokens);
  return { cost, incomplete: cost === null || ((native === null || tokensOnly) && event.incomplete) };
}

/** What a call was for, in the order Rust declares them. Every one but `main` is work Faber added on top of the person's turn. */
export const USAGE_PARTS: readonly UsagePart[] = [
  'main', 'router', 'clarify', 'title', 'plan', 'compact', 'review', 'helper', 'secondOpinion', 'aside', 'creativeJudge', 'recovery', 'lesson', 'watcher',
];
export const isOverhead = (part: UsagePart): boolean => part !== 'main';

export const newPartTotals = (): UsagePartTotals => ({ calls: 0, apiValueUsd: 0, unmetered: 0 });
const more = (sum: number, cost: number): number => Math.min(sum + cost, Number.MAX_VALUE);
/** One more call. A cost nobody knows counts as unmetered. */
export function addCall(to: UsagePartTotals, cost: number | null, incomplete: boolean): void {
  to.calls += 1;
  settleLateCost(to, cost);
  if (incomplete || cost === null) to.unmetered += 1;
}
/** The cost of a call already counted. */
export function settleLateCost(to: UsagePartTotals, cost: number | null): void {
  if (isCost(cost)) to.apiValueUsd = more(to.apiValueUsd, cost);
}
export function mergeTotals(to: UsagePartTotals, other: UsagePartTotals): void {
  to.calls += other.calls;
  settleLateCost(to, other.apiValueUsd);
  to.unmetered += other.unmetered;
}
/** The part a saved key names; nothing for one a newer Faber wrote. */
export const usagePartFromKey = (key: string): UsagePart | null => USAGE_PARTS.find((part) => part === key) ?? null;
