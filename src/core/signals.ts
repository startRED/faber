// What a CLI says about the account besides window readings, reduced to the few facts the router needs. Everything else in
// those messages is dropped unread.
import { at } from './at.ts';
import { vendorWide, type Billing, type Reach } from './budget.ts';
import { asText, field } from '../lib/json.ts';

/** A field is present only when the message says something about it; the engine merges them into what it knows. */
export interface Signals {
  reach?: Reach;
  overageActive?: boolean;
  paidFallback?: boolean;
  plan?: string;
  billing?: Billing;
  creditBalance?: number;
}

/** True when the message said nothing about the account, so there is nothing to pass on. */
export const isEmpty = (s: Signals): boolean => Object.values(s).every((v) => v === undefined);

/** `known` with the absent fields left out. */
function signals(known: { [K in keyof Signals]: Signals[K] | null | undefined }): Signals {
  return Object.fromEntries(Object.entries(known).filter(([, v]) => v !== null && v !== undefined)) as Signals;
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const flag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const lower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Claude Code's `rate_limit_event`. A status other than `allowed` counts only when it is about a vendor-wide window; the
 * extra-usage switch is "possible" unless the CLI says it is rejected or off.
 */
export function claudeSignals(msg: unknown): Signals {
  const info = field(msg, 'rate_limit_info');
  const type = asText(field(info, 'rateLimitType'));
  const status = asText(field(info, 'status')) ?? '';
  const overage = asText(field(info, 'overageStatus'));
  const counts = (type === null || vendorWide(type)) && status !== '';
  return signals({
    reach: counts ? (status.startsWith('allowed') ? 'clear' : { out: num(field(info, 'resetsAt')) }) : null,
    overageActive: flag(field(info, 'isUsingOverage')),
    paidFallback: overage === null ? null : !['rejected', 'disabled', 'off', 'none'].includes(overage),
  });
}

/** Rust's `str::parse::<f64>` for a finite number. */
function parseNumber(text: string): number | null {
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Plan names that bill by use rather than by subscription (Codex lists some as `..._usage_based`). */
const usagePlan = (plan: string): boolean => lower(plan).includes('usage_based');

/** Codex's `account/rateLimits/updated`: the plan, credits, and whether a limit was reached. */
export function codexSignals(msg: unknown): Signals {
  const r = field(field(msg, 'params'), 'rateLimits');
  const reachedType = field(r, 'rateLimitReachedType');
  const spent = field(r, 'spendControlReached');
  const resets = ['primary', 'secondary'].flatMap((name) => {
    const w = field(r, name);
    const full = asText(reachedType) === name || (num(field(w, 'usedPercent')) ?? 0) >= 100;
    return full ? (num(field(w, 'resetsAt')) ?? []) : [];
  });
  let reach: Reach | null = null;
  if ((reachedType ?? null) !== null || spent === true) reach = { out: resets.length ? Math.max(...resets) : null };
  else if (reachedType !== undefined && spent !== undefined) reach = 'clear';
  const credits = field(r, 'credits');
  const has = flag(field(credits, 'hasCredits'));
  const unlimited = flag(field(credits, 'unlimited'));
  const balance = field(credits, 'balance');
  const plan = asText(field(r, 'planType'));
  return signals({
    reach,
    paidFallback: has === true || unlimited === true ? true : has === false && unlimited === false ? false : null,
    creditBalance: num(balance) ?? (typeof balance === 'string' ? parseNumber(balance) : null),
    plan,
    billing: plan !== null && usagePlan(plan) ? 'usageBilled' : null,
  });
}

/**
 * Codex's `account/updated`: how the account signs in and its plan. Only a ChatGPT sign-in on a plan that is not billed by
 * use counts as a subscription.
 */
export function codexAccount(msg: unknown): Signals {
  const p = field(msg, 'params');
  const plan = asText(field(p, 'planType'));
  const mode = lower(asText(field(p, 'authMode')) ?? '');
  let billing: Billing = 'unknown';
  if (plan !== null && usagePlan(plan)) billing = 'usageBilled';
  else if (mode === 'chatgpt' || mode === 'chatgptauthtokens') billing = 'subscription';
  else if (['apikey', 'api_key', 'amazonbedrock', 'googlevertexai'].includes(mode)) billing = 'usageBilled';
  return signals({ plan, billing });
}

/** Antigravity tiers known to be a paid subscription. Any other id leaves the billing unconfirmed. */
const AGY_SUBSCRIPTIONS = ['g1-pro-tier', 'g1-ultra-tier'];

/** Antigravity's answer to `session/new`: its `_meta.antigravity.tier` names the plan. Only the tier is read. */
export function antigravityPlan(session: unknown): Signals {
  const tier = field(field(field(session, '_meta'), 'antigravity'), 'tier');
  const name = asText(field(tier, 'name'))?.trim();
  const id = asText(field(tier, 'id'));
  return signals({
    plan: name ? Array.from(name).slice(0, 40).join('') : null,
    billing: id !== null && AGY_SUBSCRIPTIONS.includes(id) ? 'subscription' : 'unknown',
  });
}

/** What `claude auth status` printed, reduced to the plan and the billing: everything else is dropped unread. */
export function claudePlan(output: string): Signals {
  let v: unknown;
  try {
    v = JSON.parse(output);
  } catch {
    return {};
  }
  const out = field(v, 'loggedIn') === false;
  const type = asText(field(v, 'subscriptionType'));
  const plan = type && !out ? type : null;
  const method = lower(asText(['authMethod', 'authMode', 'loginMethod'].map((k) => field(v, k)).find((x) => typeof x === 'string')) ?? '');
  const key = asText(field(v, 'apiKeySource'));
  const provider = asText(field(v, 'apiProvider'));
  let billing: Billing = 'unknown';
  if (!out) {
    const byUse =
      method.includes('api') ||
      method.includes('console') ||
      (key !== null && !['none', ''].includes(key)) ||
      (provider !== null && !['firstParty', 'firstparty', 'anthropic', ''].includes(provider));
    billing = byUse ? 'usageBilled' : plan !== null ? 'subscription' : 'unknown';
  }
  return signals({ plan, billing });
}

const OVERRIDES = ['anthropic_api_key', 'anthropic_auth_token', 'claude_code_use_bedrock', 'claude_code_use_vertex', 'claude_code_use_foundry'];

/** `https://api.anthropic.com`, with or without a trailing slash: the address Claude Code uses when none is set. */
const defaultEndpoint = (url: string): boolean => lower(url.trim().replace(/(?<!\/)\/+$/, '')) === 'https://api.anthropic.com';

/**
 * Whether the environment sends Claude Code's requests somewhere billed per use. Presence alone is enough for a key, a token
 * or a provider switch, and their values are never inspected or kept.
 */
export function claudeEnvBilled(vars: Iterable<[string, string | undefined]>): boolean {
  for (const [key, value] of vars) {
    const name = lower(key);
    if (OVERRIDES.includes(name)) return true;
    if (name === 'anthropic_base_url' && !defaultEndpoint(value ?? '')) return true;
  }
  return false;
}

/** What a Claude Code session sets for the programs it starts, naming that session. A CLI Faber starts never gets these. */
export const CLAUDE_SESSION_VARS: readonly string[] = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_HOST_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Days since 1970-01-01 of a civil date; a day past the month's end runs into the next (`Date.UTC` does the same). */
function days(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getTime() / 86_400_000;
}

/**
 * "Oct 20, 4:59am" or "11:29pm" (today, or tomorrow when that has passed) in local time, as Unix seconds. The text comes
 * from a program Faber does not control, so every number is range-checked.
 */
function printedTime(text: string, now: number, offset: number): number | null {
  const comma = text.lastIndexOf(', ');
  const date = comma < 0 ? null : text.slice(0, comma);
  const clock = lower((comma < 0 ? text : text.slice(comma + 2)).trim());
  const suffix = clock.slice(-2);
  if (suffix !== 'am' && suffix !== 'pm') return null;
  const hm = clock.slice(0, -2).trim();
  const colon = hm.indexOf(':');
  const [hours, minutes] = colon < 0 ? [hm, '0'] : [hm.slice(0, colon), hm.slice(colon + 1)];
  if (!/^\+?\d+$/.test(hours) || !/^[+-]?\d+$/.test(minutes)) return null;
  const h = Number(hours);
  const m = Number(minutes);
  if (!(h >= 1 && h <= 12 && m >= 0 && m <= 59)) return null;
  const seconds = (h % 12) * 3600 + (suffix === 'pm' ? 12 * 3600 : 0) + m * 60;
  const local = new Date((Math.trunc(now) + offset) * 1000);
  if (Number.isNaN(local.getTime())) return null;
  const year = local.getUTCFullYear();
  const at = (y: number, mo: number, d: number): number => days(y, mo, d) * 86_400 + seconds - offset;
  if (date === null) {
    const today = at(year, local.getUTCMonth() + 1, local.getUTCDate());
    return today < now ? today + 86_400 : today;
  }
  const space = date.indexOf(' ');
  if (space < 0) return null;
  const month = MONTHS.findIndex((n) => lower(date.slice(0, space)).startsWith(n)) + 1;
  const day = date.slice(space + 1).trim();
  if (month === 0 || !/^\+?\d+$/.test(day) || !(Number(day) >= 1 && Number(day) <= 31)) return null;
  const then = at(year, month, Number(day));
  return then < now - 86_400 ? at(year + 1, month, Number(day)) : then;
}

/**
 * What `claude -p /usage` printed, one line per window; only the two vendor-wide windows are read, as
 * [window, used 0 to 1, reset in Unix seconds]. A line without a percentage or a reset time is skipped.
 */
export function claudeUsageWindows(text: string, now: number, offset: number): [string, number, number][] {
  return text.split('\n').flatMap((raw): [string, number, number][] => {
    const line = raw.replace(/\r$/, '');
    const colon = line.indexOf(': ');
    if (colon < 0) return [];
    const name = line.slice(0, colon).trim();
    const window = name === 'Current session' ? 'five_hour' : name === 'Current week (all models)' ? 'seven_day' : null;
    if (window === null) return [];
    const rest = line.slice(colon + 2);
    const percent = parseNumber(at(rest.split('%'), 0).trim());
    const when = rest.indexOf('resets ');
    if (percent === null || percent < 0 || when < 0) return [];
    const resets = printedTime(at(rest.slice(when + 'resets '.length).split(' ('), 0).trim(), now, offset);
    return resets === null ? [] : [[window, percent / 100, resets]];
  });
}
