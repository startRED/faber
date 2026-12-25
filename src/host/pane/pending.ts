// contract-request: what the pane needs from files of src/core that do not exist yet (browser.ts, browser/mask.ts,
// browser/live.ts, browser/tabs.ts, screens.ts). Delete each part and re-point its imports when its file lands.
import { asciiLower } from '../../lib/text.ts';

// ---- screens.rs ----

export type Screen = 'pc' | 'mac' | 'tablet' | 'phone';
/** One screen size: the page's width and height in CSS pixels and how many device pixels each has. */
export interface Viewport {
  readonly screen: Screen;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}
const size = (screen: Screen, width: number, height: number, scale: number): Viewport => ({ screen, width, height, scale });
/** The common sizes, a few per kind of screen, the most used first. */
export const SIZES: readonly Viewport[] = [
  size('pc', 1920, 1080, 1),
  size('pc', 1536, 864, 1.25),
  size('pc', 1366, 768, 1),
  size('pc', 1280, 720, 1),
  size('mac', 1440, 900, 2),
  size('mac', 1512, 982, 2),
  size('tablet', 820, 1180, 2),
  size('phone', 390, 844, 3),
  size('phone', 360, 800, 2),
];
export const viewportName = (v: Viewport): string => `${v.width}x${v.height}`;
/** Touch and a phone's layout rules: tablets and phones. */
export const isMobile = (v: Viewport): boolean => v.screen === 'tablet' || v.screen === 'phone';
/** A size by its `390x844` name, or a kind of screen for its first size. */
export function named(name: string): Viewport | null {
  const wanted = asciiLower(name.trim()).replace(/[× ]/g, 'x');
  return SIZES.find((v) => viewportName(v) === wanted) ?? SIZES.find((v) => v.screen === wanted) ?? null;
}

// ---- browser.rs ----

export const MAX_URL = 2_048;
/** The most of a page's text that crosses to Faber, and of its title, in characters; the most names of what a size cut off. */
export const MAX_TEXT = 24_000;
export const MAX_TITLE = 300;
export const MAX_CUT = 3;

/** What on a page is the person's alone, in the words the agent reads and the screen matches. */
export type Turn = 'a login' | 'a captcha' | 'a payment';
export const turnFrom = (words: unknown): Turn | null => (words === 'a login' || words === 'a captcha' || words === 'a payment' ? words : null);

/** What an action is aimed at: the words a person sees, or the number a read gave the control. */
export type Target = string | number;
export type Shot = { kind: 'labeled' } | { kind: 'element'; target: Target } | { kind: 'region'; x: number; y: number; width: number; height: number };

/** An open, click, type, scroll or back: what a step of a flow may be. */
export type Act =
  | { kind: 'open'; url: string }
  | { kind: 'click'; target: Target }
  | { kind: 'type'; target: Target; text: string; submit: boolean }
  | { kind: 'scroll'; down: boolean }
  | { kind: 'back' };
export type Step = Act | { kind: 'wait'; text: string | null; seconds: number } | { kind: 'assert'; text: string; absent: boolean };
/** One thing the agent asks the browser to do. Every one ends by reading the page as it is then. */
export type Request =
  | Act
  | { kind: 'read' }
  | { kind: 'controls' }
  | { kind: 'watch'; seconds: number }
  | { kind: 'app'; input: Record<string, unknown> }
  | { kind: 'size'; size: Viewport | null }
  | { kind: 'sizes'; sizes: Viewport[] }
  | { kind: 'steps'; steps: Step[] }
  | { kind: 'shot'; shot: Shot }
  | { kind: 'at'; x: number; y: number; to: [number, number] | null };

/** Whether it starts by opening a page, so it needs none of the agent's open before it. */
export const opens = (request: Request): boolean => request.kind === 'open' || (request.kind === 'steps' && request.steps[0]?.kind === 'open');

/** What the flow's log says of a step: where it went or what it did, never what was typed. */
export function stepLabel(step: Step): string {
  const quoted = (text: string) => `"${Array.from(text.replace(/\p{Cc}/gu, '')).slice(0, 40).join('')}"`;
  const aim = (target: Target) => (typeof target === 'number' ? `[${target}]` : quoted(target));
  switch (step.kind) {
    case 'open':
      return `open ${(step.url.split('://')[1] ?? step.url).split(/[/?#]/)[0]}`;
    case 'click':
      return `click ${aim(step.target)}`;
    case 'type':
      return `type into ${aim(step.target)}${step.submit ? ' and press Enter' : ''}`;
    case 'scroll':
      return `scroll ${step.down ? 'down' : 'up'}`;
    case 'back':
      return 'go back';
    case 'wait':
      return step.text === null ? `wait ${step.seconds}s` : `wait up to ${step.seconds}s for ${quoted(step.text)}`;
    case 'assert':
      return `check ${quoted(step.text)} is ${step.absent ? 'gone' : 'on the page'}`;
  }
}

/** The page at one screen size: its picture, and whether it fits the screen's width. */
export interface Look {
  size: Viewport;
  picture: Uint8Array | null;
  wider: number;
  cut: string[];
  turn: Turn | null;
}
/** A page the browser opened, as the engine gets it. */
export interface Page {
  url: string;
  title: string;
  text: string;
  picture: Uint8Array | null;
  turn: Turn | null;
  changesOnly: boolean;
  person: boolean;
  visited: string[];
  size: Viewport | null;
  looks: Look[];
  seen: string[];
  steps: string[];
  shot: Uint8Array | null;
}

/** What does what the agent asks. A page belongs to the conversation that opened it. */
export interface Browser {
  /** `tab` is the agent's own tab of that conversation. Rejects with the reason the agent reads. `stop` gives the call up: one
   * that was changing the page closes the pane, so nothing still running there meets the person's hands. */
  act(conversation: string, tab: string, request: Request, stop?: AbortSignal): Promise<Page>;
  /** A successful edit in a project copy: only the visible local tab of that conversation follows it. */
  projectEdited(conversation: string): void;
  clearLiveReload(conversation: string): void;
  /** One picture of a local app in a view of its own; null when there is none to take. */
  captureLocal(url: string, stop?: AbortSignal): Promise<Uint8Array | null>;
}

/** A known local app address. */
export function localAppUrl(input: string): URL | null {
  const rest = /^https?:\/\/(.*)$/is.exec(input)?.[1];
  if (rest === undefined || /^[/\\]/.test(rest) || /\p{Cc}/u.test(input) || !URL.canParse(input)) return null;
  const url = new URL(input);
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.username === '' && url.password === '' ? url : null;
}

/** Checks a navigation against already canonical hosts, subdomains included. Answers the error key, or null to go. */
export function checkBlockedUrl(address: string, blocked: readonly string[]): string | null {
  if (!URL.canParse(address)) return 'error.browser.invalidHost';
  const host = new URL(address).hostname.replace(/\.+$/, '');
  if (host === '') return 'error.browser.invalidHost';
  return blocked.some((entry) => host === entry || host.endsWith(`.${entry}`)) ? 'error.browser.blockedHost' : null;
}

// ---- browser/tabs.rs ----

export interface Tab {
  id: string;
  url: string;
  title?: string;
}
/** The tabs of a conversation's browser, as the engine keeps and answers them. */
export interface Tabs {
  tabs: Tab[];
  front?: string | null;
  agent?: string | null;
}
export const tabOf = (tabs: Tabs, id: string): Tab | undefined => tabs.tabs.find((tab) => tab.id === id);
export const frontTab = (tabs: Tabs): Tab | undefined => (tabs.front ? tabOf(tabs, tabs.front) : undefined);
export type TabStep =
  | { kind: 'new' }
  | { kind: 'reopen' }
  | { kind: 'bring' | 'close' | 'closeOthers'; tab: string }
  | { kind: 'show'; url: string }
  | { kind: 'clear' };

// ---- browser/live.rs ----

const DEBOUNCE = 1_500;
const RELOAD_INTERVAL = 3_000;
const CAPTURE_INTERVAL = 10_000;
export const liveLocal = (url: string): boolean => ['localhost', '127.0.0.1'].includes(localAppUrl(url)?.hostname ?? '');

/** When a conversation's page reloads after an edit and when it is pictured again. Times are steady milliseconds. */
export class ReloadClock {
  private pending: number | null = null;
  private waiting = false;
  private last: number | null = null;
  private pictured: number | null = null;

  edited(now: number): void {
    this.pending = now + DEBOUNCE;
  }
  start(live: boolean): boolean {
    if (!live || this.waiting || this.pending === null) return false;
    this.waiting = true;
    return true;
  }
  deadline(): number | null {
    if (this.pending === null) return null;
    return this.last === null ? this.pending : Math.max(this.pending, this.last + RELOAD_INTERVAL);
  }
  pause(): void {
    this.waiting = false;
  }
  takeReady(now: number): boolean {
    const deadline = this.deadline();
    if (deadline === null || now < deadline) return false;
    this.waiting = false;
    this.pending = null;
    return true;
  }
  newerEdit(): boolean {
    return this.pending !== null;
  }
  reloaded(now: number): void {
    this.last = now;
  }
  captureAt(settled: number): number {
    return this.pictured === null ? settled : Math.max(settled, this.pictured + CAPTURE_INTERVAL);
  }
  captured(now: number): void {
    this.pictured = now;
  }
}

// ---- browser/mask.rs ----

const CARD = '[card number hidden]';
const SECRET = '[secret hidden]';
const KEY_BLOCK = '[private key hidden]';
/** The prefixes services give their tokens, with the fewest characters a whole token has. */
const PREFIXES: readonly [string, number][] = [
  ['sk-', 20], ['sk_live_', 20], ['sk_test_', 20], ['pk_live_', 20], ['rk_live_', 20], ['ghp_', 20], ['gho_', 20], ['ghu_', 20],
  ['ghs_', 20], ['ghr_', 20], ['github_pat_', 30], ['glpat-', 20], ['xox', 20], ['xapp-', 20], ['npm_', 30], ['hf_', 30],
  ['shpat_', 30], ['SG.', 30], ['whsec_', 20], ['rk_test_', 20], ['ya29.', 20], ['dop_v1_', 30], ['pypi-', 30], ['ntn_', 30],
  ['lin_api_', 30],
];

/** `text` with every card number, private key and token in it replaced by a short note saying what was there. */
export function mask(text: string): string {
  // Invisible characters would split a number or a token into harmless pieces; odd spaces would split a card number.
  const plain = text
    .replace(/[\u200b-\u200f\u00ad\u2060\ufeff\u202a-\u202e\u{e0000}-\u{e007f}]/gu, '')
    .replace(/[\u00a0\u2009\u202f]/g, ' ');
  return tokens(cards(keyBlocks(plain)));
}

function keyBlocks(text: string): string {
  const BEGIN = '-----BEGIN ';
  let out = '';
  let at = 0;
  for (;;) {
    const start = text.indexOf(BEGIN, at);
    const label = start < 0 ? -1 : text.indexOf('-----', start + BEGIN.length);
    if (label < 0) return out + text.slice(at);
    if (!text.slice(start + BEGIN.length, label).includes('PRIVATE KEY')) {
      out += text.slice(at, start + BEGIN.length);
      at = start + BEGIN.length;
      continue;
    }
    out += text.slice(at, start) + KEY_BLOCK;
    // To the end line of the block, or to the end of the text when it was cut before it.
    const end = text.indexOf('-----END ', label);
    const close = end < 0 ? -1 : text.indexOf('-----', end + '-----END '.length);
    if (close < 0) return out;
    at = close + 5;
  }
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = digits.charCodeAt(digits.length - 1 - i) - 48;
    sum += i % 2 === 1 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d;
  }
  return sum % 10 === 0;
}

function cards(text: string): string {
  let out = '';
  let copied = 0;
  // A run of digit groups joined by one or two spaces, dashes, dots or line breaks, not the tail of a longer word. A card is
  // some whole groups of the run: a quantity or a security code beside it must not hide it.
  for (const run of text.matchAll(/(?<![A-Za-z0-9_])[0-9]+(?:[ \-.\n]{1,2}[0-9]+)*/g)) {
    const end = run.index + run[0].length;
    const glued = /[A-Za-z0-9]/.test(text[end] ?? '');
    const groups = Array.from(run[0].matchAll(/[0-9]+/g), (g) => ({ from: run.index + g.index, digits: g[0] }));
    for (let a = 0; a < groups.length; ) {
      let digits = '';
      let hit = -1;
      for (let b = a; b < groups.length; b++) {
        digits += groups[b]!.digits;
        if (digits.length > 19) break;
        // Keep the longest matching prefix for the first start that has one.
        if (digits.length >= 13 && !(glued && b + 1 === groups.length) && luhn(digits)) hit = b;
      }
      if (hit < 0) {
        a++;
        continue;
      }
      out += text.slice(copied, groups[a]!.from) + CARD;
      copied = groups[hit]!.from + groups[hit]!.digits.length;
      a = hit + 1;
    }
  }
  return out + text.slice(copied);
}

/** A word with the shape a service gives its tokens. */
function shaped(word: string): boolean {
  if (word.length >= 20 && word.startsWith('eyJ') && word.split('.').length === 3) return true;
  if (/^(?:AKIA|ASIA)[A-Z0-9]{16}$/.test(word)) return true;
  if (word.startsWith('AIza') && word.length === 39) return true;
  return PREFIXES.some(([prefix, least]) => word.length >= least && word.startsWith(prefix));
}
/** Shaped, or long and mixing upper case, lower case and digits. */
const secret = (word: string): boolean => shaped(word) || (word.length >= 40 && /[a-z]/.test(word) && /[A-Z]/.test(word) && /[0-9]/.test(word));

function tokens(text: string): string {
  return text.replace(/[A-Za-z0-9_\-.+/]+/g, (word) => {
    // A sentence's full stop is not part of the token.
    let length = word.length;
    while (length > 0 && (word[length - 1] === '.' || word[length - 1] === '/')) length--;
    const trimmed = word.slice(0, length);
    // The token may follow a path, a key name or a joiner inside the word (`/reset/ghp_...`, `key_sk-...`).
    const starts = trimmed.length > 2000 ? [] : [0, ...Array.from(trimmed.matchAll(/[/_\-.]/g), (m) => m.index + 1)];
    const from = starts.find((k) => shaped(trimmed.slice(k))) ?? (secret(trimmed) ? 0 : null);
    return from === null ? word : trimmed.slice(0, from) + SECRET + word.slice(trimmed.length);
  });
}
