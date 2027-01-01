// What kind of failure ended a turn, from the CLI's own report: Codex names it (`codexErrorInfo`), Claude Code only writes
// it, so its words are matched against a fixed list. Each kind has one plain sentence with a next step; what neither tells
// apart keeps the generic `reason.failed` or `reason.other` (rule 6 of docs/product/models.md).
import { familyOf } from './budget.ts';
import { field, isRecord } from '../lib/json.ts';
import { byCodePoint } from '../lib/text.ts';

export type Failure =
  | 'limit' // the plan's usage is spent
  | 'rateLimit' // too many requests in a short time
  | 'overloaded' // the vendor's service is busy or failed on its side
  | 'connection'
  | 'signIn'
  | 'rejected' // the service refused the request as it was
  | 'cliTooOld' // only updating the CLI helps
  | 'contextFull'
  | 'refilled' // the context filled again right after each summary
  | 'memory'; // this PC has no memory left for the model that runs on it

export const key = (kind: Failure): string => `reason.fail.${kind}`;

/**
 * Milliseconds before a turn cut by a busy service or a lost connection goes on, by the number of retries already made.
 * A connection needs longer: a Wi-Fi that drops, or a PC that wakes from sleep, takes minutes to be back.
 */
export function overloadRetryDelay(kind: Failure, retries: number): number | null {
  const seconds = kind === 'overloaded' ? [2, 4, 8, 16, 30] : kind === 'connection' ? [5, 15, 60, 120, 300] : null;
  const found = seconds?.[retries];
  return found === undefined ? null : found * 1000;
}

const CODEX_CONNECTION = ['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected', 'responseTooManyFailedAttempts'];
const CODEX: Record<string, Failure> = {
  usageLimitExceeded: 'limit',
  rateLimitExceeded: 'rateLimit',
  serverOverloaded: 'overloaded',
  flexUnavailable: 'overloaded',
  internalServerError: 'overloaded',
  unauthorized: 'signIn',
  badRequest: 'rejected',
  modelNotFound: 'rejected',
  cyberPolicy: 'rejected',
  misalignmentPolicyViolation: 'rejected',
  contextWindowExceeded: 'contextFull',
};

/**
 * The kind Codex names in `error.codexErrorInfo`: a camelCase word, or an object whose one key is the word and may carry the
 * upstream `httpStatusCode`.
 */
export function fromCodex(info: unknown): Failure | null {
  let word: string | undefined;
  let status: unknown;
  if (typeof info === 'string') {
    word = info;
  } else if (isRecord(info)) {
    word = Object.keys(info).sort(byCodePoint)[0];
    if (word !== undefined) status = field(info[word], 'httpStatusCode');
  }
  if (word === undefined) return null;
  if (!CODEX_CONNECTION.includes(word)) return (Object.hasOwn(CODEX, word) ? CODEX[word] : null) ?? null;
  if (status === 401) return 'signIn';
  if (status === 429) return 'rateLimit';
  if (status === 400 || status === 403 || status === 404) return 'rejected';
  return typeof status === 'number' && Number.isInteger(status) && status >= 500 && status <= 599 ? 'overloaded' : 'connection';
}

type List = readonly (readonly [Failure, readonly string[]])[];

/** Decided before the plan's limit is looked for: the context's own limit, a short throttle, and what comes as a plain 500 from
 * the engine of a model on this PC. */
const NOT_THE_PLAN: List = [
  ['memory', ['ram critical (', 'ram low (', 'ram ran out', 'mib ram free', 'the kv pool had no room', 'the kv pool has room for']],
  ['refilled', ['autocompact is thrashing']],
  ['contextFull', ['prompt is too long', 'context_length_exceeded', 'input is too long', 'context limit reached']],
  ['rateLimit', ['not your usage limit', 'temporarily limiting requests', 'request rejected (429)', 'rate limit reached']],
];

const find = (list: List, text: string): Failure | null => list.find(([, phrases]) => phrases.some((p) => text.includes(p)))?.[0] ?? null;

const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

const SPENT = [
  'usage limit', 'usage_limit_reached', 'quota exceeded', 'quota exhausted', 'weekly limit', 'subscription limit', 'plan limit',
  'limit reached', 'out of credits', 'out of usage credits',
];

/** The words of a spent plan, in lower case. Any name between "You've hit your" and "limit" counts but a few. */
function spent(text: string): boolean {
  if (SPENT.some((p) => text.includes(p))) return true;
  const at = text.indexOf('hit your ');
  if (at < 0) return false;
  const rest = text.slice(at + 'hit your '.length);
  let end = rest.indexOf('limit');
  if (end < 0) end = rest.indexOf('shared budget');
  if (end < 0) return false;
  const name = rest.slice(0, end).trim();
  return Buffer.byteLength(name) <= 40 && !['rate', 'fast', 'context'].includes(name);
}

/** Whether an error text says the plan's usage is spent: the one recogniser of the drivers, the recovery and `fromText`. */
export function planLimit(text: string): boolean {
  const low = asciiLower(text);
  return find(NOT_THE_PLAN, low) === null && spent(low);
}

/** The model family a plan limit is about; null for a limit of the whole account. */
export function limitedFamily(text: string): string | null {
  const low = asciiLower(text);
  const at = low.indexOf('limit');
  if (at < 0) return null;
  const last = low.slice(0, at).split(/\p{White_Space}+/u).filter(Boolean).slice(-2).reverse();
  return last.map(familyOf).find((f) => f !== null) ?? null;
}

// What only the API writes: a status, an error type, a message of its own.
const NAMED: List = [
  ['limit', ['credit balance']],
  ['signIn', ['authentication_error', 'api error: 401', 'invalid api key', '/login', 'oauth token', 'oauth session expired', 'failed to authenticate']],
  ['rateLimit', ['rate_limit_error', 'api error: 429']],
  ['overloaded', ['overloaded_error', 'api error: 529', 'api error: 503', 'api error: 502', 'api error: 500', '"api_error"']],
  // A refused request like the ones below, but no other message would pass: the model wants a newer Claude Code.
  ['cliTooOld', ['claude_code_version_too_old', 'does not support this model; version']],
  // A refusal for want of permission (403) is no sign-in matter: signing in again would not change it.
  ['rejected', ['invalid_request_error', 'permission_error', 'not_found_error', 'api error: 400', 'api error: 403', 'api error: 404']],
];
// What a person or a library may write too, only when the API named nothing.
const LOOSE: List = [
  ['contextFull', ['context window']],
  ['signIn', ['not logged in', 'unauthorized']],
  ['rateLimit', ['rate limit', 'too many requests']],
  ['overloaded', ['overloaded', 'internal server error', 'service unavailable', 'server error mid-response']],
  [
    'connection',
    [
      'connection error', 'connection closed', 'connection reset', 'disconnected', 'timed out', 'econnreset', 'enotfound',
      'fetch failed', 'socket hang up', 'connection lost', 'connection dropped', 'connection refused', 'computer went to sleep',
      'response stopped arriving', 'response stalled', 'response never arrived', 'unable to connect to api', 'stream idle timeout',
    ],
  ],
  ['rejected', ['bad request']],
];

/**
 * The kind a CLI's error text names. The API's own status and error type come first, so a loose word in a refused request
 * never decides; within a list the first kind with a phrase in the text wins.
 */
export function fromText(text: string): Failure | null {
  const low = asciiLower(text);
  return find(NOT_THE_PLAN, low) ?? (spent(low) ? 'limit' : null) ?? find(NAMED, low) ?? find(LOOSE, low);
}

/** The key of a turn that did not end well: the CLI's own ending word when it says why, else the failure's, else generic. */
export const reason = (generic: string, kind: Failure | null): string =>
  (generic === 'reason.failed' || generic === 'reason.other') && kind ? key(kind) : generic;
