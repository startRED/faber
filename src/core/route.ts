// Auto: a small model that is already running reads the request and says what kind of task it is and how hard; a fixed
// table then picks the cheapest model that clears the bar for it, priced by the quota left on each subscription.
//
// The router never sees a model or company name, not even as anonymous candidates: each vendor's models tend to prefer
// that vendor's models. It judges requests well; weighing price against quality is the table's job.
import { at } from './at.ts';
import { LOW_M } from './budget.ts';
import type { ClarifyDecision, Effort, PaceNote, Pick, Vendor, WorkRisk, WorkSize } from '../shared/model.ts';
import { RUNNABLE } from './model.ts';
import { apiPriceForPrompt } from './usage.ts';
import { PROFILES, type Profile } from './route/profiles.ts';
import { simple } from './route/simple.ts';
import { clauses, type Asked } from './route/words.ts';

export { INSTRUCTIONS, ONE_READ_INSTRUCTIONS, ONE_READ_NO_CLARIFY_INSTRUCTIONS, PROFILES, type Profile } from './route/profiles.ts';
export { simple, type Asked };

/**
 * The only way the engine asks for Faber's own reading of an unjudged request (commit 8cfa0a8f2): a small one starts on a
 * lighter model. Turning that rule off is replacing the one line below with `return null;`.
 */
export function lighterRead(text: string, attached: number): Asked | null {
  return simple(text, attached);
}

/** The router itself: the fastest cheap model of each vendor. */
export const ROUTER: readonly (readonly [Vendor, string, Effort])[] = [
  ['codex', 'gpt-6-luna', 'medium'],
  ['claude', 'claude-haiku-5-5', 'medium'],
];

export const KINDS = ['chat', 'writing', 'code', 'visual', 'math', 'research', 'image', 'other'] as const;
export const LEVELS = ['easy', 'medium', 'hard'] as const;
export const SCOPES = ['tight', 'open'] as const;
export const CHECKS = ['machine', 'glance', 'blind'] as const;
/** The scopes of a request whose person asked outright for the best quality: one more effort, never a stronger model. */
export const BEST_SCOPES = ['tight best', 'open best'] as const;

/** The router's scope without the ask for the best. */
const plain = (scope: string): string => (scope.endsWith(' best') ? scope.slice(0, -5) : scope);

/** Whether the person asked outright for the best quality. */
export const asksBest = (scope: string): boolean => scope.endsWith(' best');

export type { ClarifyDecision, WorkRisk, WorkSize };

/** Complete structured verdict from Faber's single cheap read per request (R602). */
export interface OneRead {
  asked: Asked;
  size: WorkSize;
  risk: WorkRisk;
  newSubject: boolean;
  clarify: ClarifyDecision;
  title: string | null;
}

const inferredSize = (difficulty: string, scope: string): WorkSize => {
  if (difficulty === 'hard') return plain(scope) === 'open' ? 'large' : 'medium';
  return difficulty === 'medium' && plain(scope) === 'open' ? 'medium' : 'small';
};

const inferredRisk = (difficulty: string, check: string): WorkRisk => {
  if (difficulty === 'hard') return check === 'blind' ? 'high' : 'medium';
  return difficulty === 'medium' && check === 'blind' ? 'medium' : 'low';
};

/** Wrap a plain `Asked` (e.g. a lead-delegated brief) with inferred defaults. */
export const oneReadFromAsked = (asked: Asked): OneRead => ({
  asked,
  size: inferredSize(asked.difficulty, asked.scope),
  risk: inferredRisk(asked.difficulty, asked.check),
  newSubject: false,
  clarify: 'clear',
  title: null,
});

/** The profiles this user can run: a runnable, connected CLI and, for Codex, a model the account lists. */
export function candidates(available: readonly Vendor[], codexModels: readonly string[]): Profile[] {
  return PROFILES.filter(
    (p) => RUNNABLE.includes(p.vendor) && available.includes(p.vendor) && (p.vendor !== 'codex' || codexModels.includes(p.model)),
  );
}

// Requests longer than this are cut for routing only; the answer gets the whole text.
const REQUEST_CHARS = 4000;

const first = (text: string, count: number): string => Array.from(text).slice(0, count).join('');

/** What the router reads: the request alone. */
export function question(request: string, attached: number): string {
  const text = first(request, REQUEST_CHARS);
  return attached > 0 ? `${text}\n[${attached} attached file(s) or image(s)]` : text;
}

/** The router's verdict and the model the table picked for it. */
export interface Routed {
  profile: Profile;
  kind: string;
  difficulty: string;
  /** The verdict's `check`, kept so a quota recovery re-picks with the same quality floor. */
  check: string;
  scope: string;
  project: boolean;
  confidence: number;
  /** What the table compared for the pick: cost x weight x quota factor. Kept for tests and logs. */
  price: number;
  /** Set only when the quota changed the pick (`choosePaced`), or when what the person redid did (`lifted`). */
  pace: PaceNote | null;
  /** Per-message target before restart hysteresis; null for a model selection. */
  wantedEffort: Effort | null;
}

export const clearsBar = (r: Routed): boolean =>
  clears(r.profile, bar(r.kind, levelOf(r.kind, r.difficulty, r.check, r.scope, r.confidence), r.project));

export const pick = (r: Routed): Pick => ({
  vendor: r.profile.vendor,
  model: r.profile.model,
  effort: r.profile.effort,
  reason: `reason.route.${r.kind}.${r.difficulty}`,
  pace: r.pace && { ...r.pace },
});

/** True when the picked model is weaker than the one a conversation already has. */
export function weakerThan(r: Routed, current: Pick): boolean {
  const p = PROFILES.find((x) => x.vendor === current.vendor && x.model === current.model && x.effort === current.effort);
  return p !== undefined && byStrength(p, r.profile) > 0;
}

// Characters that never show: controls, zero-width marks and bidirectional overrides.
const UNSEEN = /[\p{Cc}\u{AD}\u{34F}\u{61C}\u{180E}\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{206F}\u{FEFF}\u{FFF9}-\u{FFFB}]/gu;

const words = (text: string): string[] => text.split(/\p{White_Space}+/u).filter(Boolean);

const cleanOneLine = (text: string, max: number): string =>
  first(words(text.replace(UNSEEN, '').replace(/["'`“”‘’«»]/g, '')).join(' '), max);

/** serde's reading of the router's object: the typed fields must have their type when present. */
/** The fields of the router's answer: serde refuses one of them written twice. */
const FIELDS = ['kind', 'difficulty', 'check', 'scope', 'confidence', 'best', 'size', 'risk', 'new_subject', 'clarify', 'question', 'title'];

/** Whether a field is written twice in the outermost object of valid JSON `text`. */
function repeats(text: string): boolean {
  const seen = new Set<string>();
  let depth = 0;
  // Each string (with the colon that makes it a key) or bracket.
  for (const [token, quoted, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
    if (quoted === undefined) depth += token === '{' || token === '[' ? 1 : -1;
    else if (depth === 1 && colon !== undefined) {
      const name = String(JSON.parse(quoted));
      if (FIELDS.includes(name) && seen.has(name)) return true;
      seen.add(name);
    }
  }
  return false;
}

function answerOf(text: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const a = value as Record<string, unknown>;
  const is = (key: string, type: string) => !Object.hasOwn(a, key) || typeof a[key] === type;
  const typed = typeof a.difficulty === 'string' && is('kind', 'string') && is('check', 'string') && is('confidence', 'number') && is('best', 'boolean');
  return typed && !repeats(text) ? a : null;
}

/** Reads the unified one-read JSON line (compatible with legacy router JSON and null optional fields). */
export function oneRead(answer: string): OneRead | null {
  const open = answer.indexOf('{');
  const close = answer.lastIndexOf('}');
  if (open < 0 || close < open) return null;
  const a = answerOf(answer.slice(open, close + 1));
  if (!a) return null;
  const difficulty = LEVELS.find((l) => l === a.difficulty);
  if (!difficulty) return null;
  const kind = KINDS.find((k) => k === a.kind) ?? 'other';
  const check = CHECKS.find((c) => c === a.check) ?? 'glance';
  const scopeAt = Math.max(0, SCOPES.findIndex((s) => s === a.scope));
  const scope = at<string>(a.best === true ? BEST_SCOPES : SCOPES, scopeAt);
  const confidence = Math.min(1, Math.max(0, typeof a.confidence === 'number' ? a.confidence : 0));
  const asked: Asked = { kind, difficulty, check, scope, confidence };
  const size = (['small', 'medium', 'large'] as const).find((s) => s === a.size) ?? inferredSize(difficulty, scope);
  const risk = (['low', 'medium', 'high'] as const).find((s) => s === a.risk) ?? inferredRisk(difficulty, check);
  let clarify: ClarifyDecision = 'clear';
  if (a.clarify === 'directions') clarify = 'directions';
  else if (a.clarify === 'ask') {
    const joined = words(typeof a.question === 'string' ? a.question : '').join(' ');
    const kept = Array.from(joined.replace(UNSEEN, '')).filter((c) => /[\p{Alphabetic}\p{N} ?!,.:;\-']/u.test(c));
    if (Math.min(kept.length, 300) >= 3) clarify = { ask: kept.slice(0, 300).join('') };
  }
  const title = words(cleanOneLine(typeof a.title === 'string' ? a.title : '', 120)).slice(0, 6).join(' ');
  return { asked, size, risk, newSubject: a.new_subject === true, clarify, title: title || null };
}

/** Reads the router's JSON line; null when it is not one. */
export const asked = (answer: string): Asked | null => oneRead(answer)?.asked ?? null;

/** The router's line and the table's pick with no quota information. */
export function read(answer: string, rows: readonly Profile[]): Routed | null {
  const a = asked(answer);
  return a && chooseScoped(a.kind, a.difficulty, a.check, a.scope, a.confidence, false, rows);
}

/** Visual work is built like code and judged by eye: it has code's bars and time caps, and its own level rule. */
const barsOf = (kind: string): string => (kind === 'visual' ? 'code' : kind);

/** The bar a task must clear: [general intelligence, agentic work]. Projects always have an agent bar. */
export function bar(kind: string, level: string, project: boolean): [number, number] {
  const code = barsOf(kind) === 'code';
  let found: [number, number];
  if (level === 'easy') found = [22, code ? 15 : 0];
  // A wrong number reads as right: math gets the hard bar a level early.
  else if (level === 'medium') found = code ? [22, 32] : [kind === 'math' ? 50 : kind === 'chat' ? 31 : 34, 0];
  else if (level === 'hard') found = code ? [50, 48] : [50, 0];
  else if (level === 'frontier') found = code ? [58, 55] : [58, 0];
  else if (level === 'expert') found = code ? [53, 48] : [53, 0];
  else if (level === 'summit') found = [61, 60];
  else found = [50, 0];
  const [iq, agent] = found;
  const floor = level === 'easy' ? 15 : level === 'medium' ? 32 : level === 'hard' || level === 'expert' ? 48 : level === 'summit' ? 60 : 55;
  return [iq, project ? Math.max(agent, floor) : agent];
}

const LADDER = ['easy', 'medium', 'hard', 'expert', 'frontier', 'summit'];

const rungName = (index: number): string => at(LADDER, index);

const rung = (level: string): number => {
  const found = LADDER.indexOf(level);
  return found < 0 ? 2 : found;
};

/** The bar of the nearest higher level whose bar is different; a task already at the top keeps its own. */
export function nextBar(kind: string, level: string, project: boolean): [number, number] {
  const own = bar(kind, level, project);
  const higher = LADDER.slice(rung(level) + 1).map((l) => bar(kind, l, project));
  return higher.find((b) => b[0] !== own[0] || b[1] !== own[1]) ?? own;
}

const HIGH_LEVELS = ['expert', 'frontier', 'summit'];

/** Seconds per task a step up may take: deep quality work gets room for the strongest measured effort. */
export function capSecs(kind: string, level: string): number {
  const bars = barsOf(kind);
  const deep =
    (bars === 'code' && (level === 'hard' || HIGH_LEVELS.includes(level))) ||
    (bars === 'math' && level !== 'easy') ||
    (matters(bars, level) && HIGH_LEVELS.includes(level));
  return deep ? 1200 : 600;
}

/** Spare quota only buys quality where quality matters and the scores measure it: not visual work. */
const matters = (kind: string, level: string): boolean =>
  ['code', 'math', 'research'].includes(kind) && (level === 'medium' || level === 'hard' || HIGH_LEVELS.includes(level));

/**
 * The level a task's scope gives it: open medium work gets the hard bar and open hard work the expert one. Easy work stays
 * easy, and chat keeps its level. Visual work stops at hard (`levelOf`).
 */
export function scoped(kind: string, difficulty: string, scope: string): string {
  if (plain(scope) !== 'open') return difficulty;
  if (difficulty === 'hard' && kind !== 'visual') return 'expert';
  return difficulty === 'medium' && kind !== 'chat' ? 'hard' : difficulty;
}

/**
 * An unsure verdict gets the next level's bar, and so does a `blind` one where quality matters; the two are one step, never
 * two, and a `machine` check lowers nothing. Visual work never passes hard.
 */
export function levelOf(kind: string, difficulty: string, check: string, scope: string, confidence: number): string {
  const level = scoped(kind, difficulty, scope);
  const step = confidence < 0.5 || (check === 'blind' && matters(kind, level));
  const top = step ? Math.min(rung(level) + 1, LADDER.length - 1) : rung(level);
  return rungName(kind === 'visual' ? Math.min(top, 2) : top);
}

const byStrength = (a: Profile, b: Profile): number => a.iq - b.iq || a.agent - b.agent;

const same = (a: Profile, b: Profile): boolean =>
  a.vendor === b.vendor && a.model === b.model && a.effort === b.effort && a.iq === b.iq && a.agent === b.agent && a.secs === b.secs && a.cost === b.cost;

/** Rust's f32 cost and seconds, widened to a double as the table's arithmetic does. */
const costOf = (p: Profile): number => Math.fround(p.cost);

/** Rust's `min_by`: the first of the equal smallest. */
function least<T>(items: readonly T[], compare: (a: T, b: T) => number): T | undefined {
  let best: T | undefined;
  for (const item of items) if (best === undefined || compare(item, best) < 0) best = item;
  return best;
}

/** An ask for the best quality buys one more effort inside the model the work fits, never a stronger model. */
function raised(profile: Profile, scope: string, rows: readonly Profile[]): Profile {
  if (!asksBest(scope)) return profile;
  const above = rows.filter((p) => p.vendor === profile.vendor && p.model === profile.model && byStrength(p, profile) > 0);
  return least(above, byStrength) ?? profile;
}

/** What the quota says about one profile's price. */
export interface Factor {
  /** The price multiplier of the profile's windows (budget.ts). */
  m: number;
  /** The learned weight of the model in its vendor's quota, 0.5 to 2. */
  w: number;
  /** False when any vendor-wide window is above 0.90: such a vendor gets no step up. */
  stepOk: boolean;
  /** What reading the request costs on this profile before it can think, in `Profile.cost` units (`readCost`). */
  read: number;
}

export const NEUTRAL: Factor = Object.freeze({ m: 1, w: 1, stepOk: true, read: 0 });
export type FactorOf = (p: Profile) => Factor;

/** What an answer must read before it can think. */
export interface Reading {
  /** Tokens no model has cached yet. */
  fresh: number;
  /** Tokens of the conversation so far: cached on `on`, the model answering it, and read fresh by any other. */
  held: number;
  on: string | null;
}

// ponytail: estimates, not counts: four characters or bytes a token, and a typical picture.
const CHARS_PER_TOKEN = 4;
const IMAGE_TOKENS = 1600;

/** `chars` of request text, `images`, `fileBytes` of attached files, and the `held` context of the model `on`. */
export function readingOf(chars: number, images: number, fileBytes: number, held: number, on: string | null): Reading {
  const fresh = Math.floor((chars + fileBytes) / CHARS_PER_TOKEN) + images * IMAGE_TOKENS;
  const model = PROFILES.find((p) => p.model === on)?.model ?? null;
  return { fresh, held: model === null ? 0 : held, on: model };
}

/** What `reading` costs on a profile, in US$, at its API price per token. A model with no known price reads for free. */
export function readCost(p: Profile, reading: Reading): number {
  const [fresh, cached] = reading.on === p.model ? [reading.fresh, reading.held] : [reading.fresh + reading.held, 0];
  const prompt = fresh + cached;
  // Claude Code writes its cache for an hour; Codex prices a write as plain input.
  const hour = p.vendor === 'claude' ? fresh : 0;
  return apiPriceForPrompt(p.model, prompt, 0, cached, fresh, hour, prompt) ?? 0;
}

const clears = (p: Profile, need: [number, number]): boolean => p.iq >= need[0] && p.agent >= need[1];

export const QUALITY_PRICE_PREMIUM = 1.15;
/** Easy and medium chat prefers rows this fast. */
export const CHAT_SECS = 450;

interface Priced {
  profile: Profile;
  price: number;
  step: boolean;
}

/** The cheapest sufficient row, or a dominating row within 15% of its factored price and the task's time cap. */
export function cheapest(
  kind: string,
  level: string,
  rows: readonly Profile[],
  factor: FactorOf,
  steps: boolean,
  project: boolean,
): Priced | null {
  const own = bar(kind, level, project);
  const next = nextBar(kind, level, project);
  const cap = capSecs(kind, level);
  const counts = matters(kind, level);
  const raises = next[0] !== own[0] || next[1] !== own[1];
  const fastChat = kind === 'chat' && (level === 'easy' || level === 'medium') && rows.some((p) => clears(p, own) && p.secs <= CHAT_SECS);
  const priced = rows
    .filter((p) => clears(p, own) && (!fastChat || p.secs <= CHAT_SECS))
    .map((p): Priced => {
      const f = factor(p);
      const fm = counts ? f.m : Math.max(f.m, 1);
      const step = steps && counts && raises && clears(p, next) && p.secs <= cap && f.stepOk;
      return { profile: p, price: (costOf(p) + f.read) * f.w * fm * (step ? Math.min(fm, 1) : 1), step };
    });
  const low = least(priced, (a, b) => a.price - b.price || a.profile.secs - b.profile.secs);
  if (!low) return null;
  const better = priced.filter(
    ({ profile: p, price }) =>
      byStrength(p, low.profile) !== 0 &&
      p.iq >= low.profile.iq &&
      p.agent >= low.profile.agent &&
      p.secs <= cap &&
      price <= low.price * QUALITY_PRICE_PREMIUM,
  );
  return least(better, (a, b) => byStrength(b.profile, a.profile) || a.price - b.price || a.profile.secs - b.profile.secs) ?? low;
}

/** Rust's `max_by_key`: the last of the equal strongest. */
export function strongest(rows: readonly Profile[]): Profile | null {
  let best: Profile | null = null;
  for (const p of rows) if (!best || byStrength(p, best) >= 0) best = p;
  return best;
}

/**
 * Work judged by eye is led by Claude where the account has a Claude row that clears the bar (R569). Null when there is
 * nothing to narrow: no Claude row clears the bar, or every row is Claude's.
 */
function visualLead(kind: string, level: string, project: boolean, rows: readonly Profile[]): Profile[] | null {
  if (kind !== 'visual' || rows.every((p) => p.vendor === 'claude')) return null;
  const own = bar(kind, level, project);
  const lead = rows.filter((p) => p.vendor === 'claude');
  return lead.some((p) => clears(p, own)) ? lead : null;
}

/** The table with no quota information: the cheapest that clears the bar, or the strongest when none does. */
export const choose = (kind: string, difficulty: string, check: string, confidence: number, rows: readonly Profile[]): Routed | null =>
  chooseScoped(kind, difficulty, check, 'tight', confidence, false, rows);

export const chooseScoped = (
  kind: string,
  difficulty: string,
  check: string,
  scope: string,
  confidence: number,
  project: boolean,
  rows: readonly Profile[],
): Routed | null => chooseReading(kind, difficulty, check, scope, confidence, project, rows, () => 0);

/**
 * Choose an effort within the current model, keeping uncertain or blind reductions at the previous effort. A smaller model
 * already held does open medium work at high at most.
 */
export function chooseEffort(verdict: Asked, project: boolean, current: Profile): Routed | null {
  const profiles = PROFILES.filter((p) => p.vendor === current.vendor && p.model === current.model);
  const at = (scope: string, rows: readonly Profile[]) =>
    chooseScoped(verdict.kind, verdict.difficulty, verdict.check, scope, verdict.confidence, project, rows);
  const chosen = at(verdict.scope, profiles);
  if (!chosen) return null;
  if (chosen.profile.effort === 'xhigh' && scoped(verdict.kind, verdict.difficulty, verdict.scope) === 'hard' && verdict.difficulty === 'medium') {
    const tight = at('tight', profiles);
    if (tight && tight.profile.effort !== 'xhigh') {
      const capped = at(verdict.scope, profiles.filter((p) => p.effort !== 'xhigh'));
      if (capped) [chosen.profile, chosen.price] = [capped.profile, capped.price];
    }
  }
  if (chosen.profile.cost < current.cost && (verdict.confidence < 0.7 || verdict.check === 'blind')) {
    chosen.profile = current;
    chosen.price = costOf(current);
  }
  return chosen;
}

/** `choose` with what reading the request costs on each profile, and no quota. */
function chooseReading(
  kind: string,
  difficulty: string,
  check: string,
  scope: string,
  confidence: number,
  project: boolean,
  all: readonly Profile[],
  read: (p: Profile) => number,
): Routed | null {
  const level = levelOf(kind, difficulty, check, scope, confidence);
  const rows = visualLead(kind, level, project, all) ?? all;
  const found = cheapest(kind, level, rows, (p) => ({ ...NEUTRAL, read: read(p) }), false, project);
  let profile: Profile;
  let price: number;
  if (found) {
    ({ profile, price } = found);
  } else {
    const best = strongest(rows);
    if (!best) return null;
    [profile, price] = [best, costOf(best) + read(best)];
  }
  const up = raised(profile, scope, rows);
  if (!same(up, profile)) [profile, price] = [up, costOf(up) + read(up)];
  return { profile, kind, difficulty, check, scope, project, confidence, price, pace: null, wantedEffort: null };
}

/**
 * The table with the quota in it. Every candidate that clears the task's own bar is in the pool at `cost x w x f`. With
 * every factor neutral the pick is exactly `choose`'s. `pace` says why the pick differs, if the quota is the reason.
 */
export const choosePaced = (
  kind: string,
  difficulty: string,
  check: string,
  confidence: number,
  rows: readonly Profile[],
  factor: FactorOf,
): Routed | null => choosePacedScoped(kind, difficulty, check, 'tight', confidence, false, rows, factor);

export function choosePacedScoped(
  kind: string,
  difficulty: string,
  check: string,
  scope: string,
  confidence: number,
  project: boolean,
  rows: readonly Profile[],
  factor: FactorOf,
): Routed | null {
  const level = levelOf(kind, difficulty, check, scope, confidence);
  const lead = visualLead(kind, level, project, rows);
  if (lead) {
    // Claude leads while its quota has room; near its limit or running fast, the other vendor answers and the note says why.
    const led = choosePacedScoped(kind, difficulty, check, scope, confidence, project, lead, factor);
    if (!led) return null;
    const f = factor(led.profile);
    if (f.stepOk && f.m < LOW_M) return led;
    const rest = rows.filter((p) => p.vendor !== 'claude');
    const own = bar(kind, level, project);
    if (!rest.some((p) => clears(p, own))) return led;
    const other = choosePacedScoped(kind, difficulty, check, scope, confidence, project, rest, factor);
    if (other) other.pace ??= { kind: f.stepOk ? 'fast' : 'low', vendor: 'claude' };
    return other;
  }
  const usualPick = chooseReading(kind, difficulty, check, scope, confidence, project, rows, (p) => factor(p).read);
  if (!usualPick) return null;
  const found = cheapest(kind, level, rows, factor, true, project);
  if (!found) return usualPick;
  let { profile, price } = found;
  const up = raised(profile, scope, rows);
  if (!same(up, profile)) [profile, price] = [up, price * Math.fround(costOf(up) / costOf(profile))];
  const before = usualPick.profile;
  let pace: PaceNote | null = null;
  if (same(profile, before)) pace = null;
  else if (found.step && byStrength(profile, before) > 0) pace = { kind: 'step', vendor: profile.vendor };
  else if (factor(before).m >= LOW_M && profile.vendor !== before.vendor) {
    // "Running low" is said only when the vendor is really near its limit (R88); ahead of the daily line it is "fast".
    pace = { kind: factor(before).stepOk ? 'fast' : 'low', vendor: before.vendor };
  }
  return { profile, kind, difficulty, check, scope, project, confidence, price, pace, wantedEffort: null };
}

/**
 * What the person's own redoing adds to the table's pick: one rung up, only where a plan limit, a vendor's pace and the
 * time cap already allow it. When the quota already spoke, the table's pick stands.
 */
export function lifted(base: Routed, rows: readonly Profile[], factor: FactorOf): Routed {
  if (base.pace || base.kind === 'visual') return base;
  const level = levelOf(base.kind, base.difficulty, base.check, base.scope, base.confidence);
  const here = LADDER.indexOf(level);
  const up = here < 0 ? undefined : LADDER[here + 1];
  if (up === undefined) return base;
  const cap = capSecs(base.kind, level);
  const room = rows.filter((p) => {
    const f = factor(p);
    return byStrength(p, base.profile) > 0 && p.secs <= cap && f.stepOk && f.m < LOW_M;
  });
  const found = cheapest(base.kind, up, room, factor, false, base.project);
  if (!found) return base;
  return { ...base, profile: found.profile, price: found.price, pace: { kind: 'learned', vendor: found.profile.vendor } };
}

/**
 * Quota is a brake, never a silent downgrade: when the quota gate left out every model this account has that clears the
 * task's bar, the answer says which subscription is near its limit. `account` is what the account can run before the gate.
 */
export function limitNote(routed: Routed, account: readonly Profile[]): PaceNote | null {
  if (routed.pace) return null;
  const need = bar(routed.kind, levelOf(routed.kind, routed.difficulty, routed.check, routed.scope, routed.confidence), routed.project);
  // The quota gate kept Claude out of visual work it would have led: the other vendor answering says so.
  if (routed.kind === 'visual' && routed.profile.vendor !== 'claude' && account.some((p) => p.vendor === 'claude' && clears(p, need))) {
    return { kind: 'low', vendor: 'claude' };
  }
  if (clearsBar(routed)) return null;
  const held = least(account.filter((p) => clears(p, need)), (a, b) => costOf(a) - costOf(b));
  return held ? { kind: 'limit', vendor: held.vendor } : null;
}

/** The usual work of an area, for a turn nobody judged: hard well-defined code in a project, medium chat elsewhere. */
export function usual(project: boolean): Asked {
  const [kind, difficulty] = project ? ['code', 'hard'] : ['chat', 'medium'];
  return { kind, difficulty, check: 'glance', scope: 'tight', confidence: 1 };
}

/** Planning or a hard design in a project: open hard work the person cannot check at a glance, the top tier. */
export const PLANNING: Asked = Object.freeze({ kind: 'code', difficulty: 'hard', check: 'blind', scope: 'open', confidence: 1 });

/** What a later Auto turn does, read from facts Faber already holds, with no model call (`turnRole`). */
export type TurnRole = { named: Profile } | 'planning' | 'conducting';

/** The facts a later turn is judged on: the person's words, who sent it, and where the conversation stands. */
export interface Turn {
  text: string;
  /** Faber sent it (keep going, a helper's report, a wake), not the person. */
  byFaber: boolean;
  project: boolean;
  /** A plan step has started and not every step is done, or helpers are at work: the turn conducts. */
  underWay: boolean;
  /** The router read this message, while it was typed, as open hard work. */
  openHard: boolean;
}

// shortcut: word lists in the five screen languages; move them into the router's read if people phrase it otherwise.
/** A model counts as named only right after one of these, with at most one article between. No "with". */
const ASK_ONE = ['use', 'usa', 'usar', 'model', 'modelo', 'modèle', 'modell', 'utilise', 'verwende', 'nimm', 'nutze'];
const ASK_TWO = ['mude para', 'muda para', 'troca para', 'troque para', 'switch to', 'change to', 'cambia a', 'cambia al', 'passe à', 'passe a', 'wechsle zu', 'wechsel zu'];
const ARTICLES = ['o', 'a', 'the', 'el', 'la', 'le', 'den', 'das', 'der', 'die', 'um', 'uma', 'un', 'una', 'une'];
/** "no" negates only right before an asking word: in Portuguese it also means "in the". */
const NEGATIONS = ['não', 'nao', 'nunca', 'not', "don't", 'dont', 'never', 'pas', 'nicht', 'kein', 'keine', 'keinen'];
const EFFORTS: [string, Effort][] = [
  ['xhigh', 'xhigh'], ['high', 'high'], ['alto', 'high'], ['alta', 'high'], ['hoch', 'high'], ['élevé', 'high'],
  ['low', 'low'], ['baixo', 'low'], ['bajo', 'low'], ['niedrig', 'low'],
  ['medium', 'medium'], ['médio', 'medium'], ['medio', 'medium'], ['mittel', 'medium'],
];
/** Model names that are everyday words in a screen language never count as naming a model. */
const COMMON = ['sol', 'luna', 'terra', 'flash'];

const negated = (before: string[]): boolean =>
  before.some((w, i) => {
    const next = before[i + 1];
    return (
      NEGATIONS.includes(w) ||
      w.startsWith("n'") ||
      (w === 'no' && next !== undefined && (ASK_ONE.includes(next) || ASK_TWO.some((pair) => pair.split(' ')[0] === next)))
    );
  });

function asks(before: string[]): boolean {
  const ends = (b: string[]) => (b.length >= 1 && ASK_ONE.includes(at(b, b.length - 1))) || (b.length >= 2 && ASK_TWO.includes(`${b[b.length - 2]} ${b[b.length - 1]}`));
  return ends(before) || (before.length > 0 && ARTICLES.includes(at(before, before.length - 1)) && ends(before.slice(0, -1)));
}

/**
 * The model the person explicitly asks for on `vendor`, and maybe an effort after it in the same clause: never after a
 * negation in that clause, never a word that is part of a file name or path.
 */
export function named(text: string, vendor: Vendor): Profile | null {
  const family = (p: Profile) => (vendor === 'claude' ? p.model.split('-')[1] : p.model.split('-').at(-1));
  const theirs = PROFILES.filter((p) => p.vendor === vendor);
  for (const clause of clauses(text)) {
    for (const [k, w] of clause.entries()) {
      if (/[./\\_-]/.test(w) || COMMON.includes(w) || !asks(clause.slice(0, k)) || negated(clause.slice(0, k))) continue;
      const rows = theirs.filter((p) => family(p) === w);
      if (rows.length === 0) continue;
      const after = clause.slice(k + 1);
      const effort = EFFORTS.find(([e]) => after.includes(e))?.[1] ?? 'medium';
      return rows.find((p) => p.effort === effort) ?? rows.find((p) => p.effort === 'medium') ?? rows[0] ?? null;
    }
  }
  return null;
}

/**
 * The role of a later turn of a conversation on `vendor`, or null when nothing says the model should change. The person's
 * own words about the model win; the rest is read only in a project.
 */
export function turnRole(turn: Turn, vendor: Vendor): TurnRole | null {
  if (!turn.byFaber) {
    const profile = named(turn.text, vendor);
    if (profile) return { named: profile };
  }
  if (!turn.project) return null;
  // Adaptive coordination effort (R615): an open hard user turn steps up to Planning even while a plan is under way.
  if (!turn.byFaber && turn.openHard) return 'planning';
  return turn.underWay && (turn.byFaber || Array.from(turn.text).length <= 280) ? 'conducting' : null;
}
