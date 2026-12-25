// The pane's rules that need no view: what loads, how long things wait, how a screen size is drawn, what the agent hears.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withoutLast } from '../../lib/text.ts';
import type { FirefoxCookie } from './firefox.ts';
import { mobile as isMobile, type Viewport } from '../../core/screens.ts';

/** Unused this long, the agent's pane behind closes: a second page lives only while the agent works out of view. */
export const BEHIND_IDLE = 60_000;
/** How long a page has to finish loading before its text is read anyway. */
export const LOAD = 30_000;
/** The longest one DevTools call may take; a page that holds it longer is closed with the pane. */
export const CALL = 10_000;
/** Unused this long and not on screen, the pane closes and gives its memory back. */
export const IDLE = 5 * 60_000;
/** How long the agent's call waits for the person to hand the browser back. */
export const WAIT_PERSON = 30_000;
/** After a click, typing or going back, how long a new page has to start loading before the same page is read again. */
export const NAVIGATES = 1_500;
/** How long a call for the page's corners may take before the corners wait for the next placing. */
export const LOOK_CALL = 3_000;
/** The roundest corner a page takes, in logical pixels: a look's card is never rounder. */
export const MAX_RADIUS = 32;
/** The picture in the reply is this share of the page's size. */
export const PICTURE_SCALE = 0.375;
/** The longest side of a picture at a screen size of the agent's, in the picture's pixels, whatever the screen's density. */
export const LOOK_SIDE = 640;
/** How long a page has to lay itself out again at a new screen size before it is looked at. */
export const RESIZED = 400;
/** The least time between two writes of where the pane's page is: a page that changes its title in a loop writes the
 * conversation's file at most this often. */
export const KEEP_EVERY = 2_000;
/** How long the person has to pick sites from a list before it must be read again. */
export const LISTING = 5 * 60_000;
/** The longest the pane spends setting brought-over sign-ins, so a page someone waits for is never held up. */
export const SETTING = 8_000;
/** The longest a pane waits for its private data to be cleared before it gives up. */
export const CLEARING = 10_000;
/** At most this many conversations hold sign-ins at once; the oldest import goes first. */
export const MAX_HELD = 8;
/** The most sites the agent hears the person went to: the latest of them. */
export const MAX_VISITED = 5;
/** The agent's call found the pane it was sent to holding something else once its turn came: it is sent again. */
export const MOVED = "the person moved Faber's browser to another tab meanwhile; try again";
/** The person took the pane while the agent worked in it. */
export const TAKEN = "the person took over Faber's browser; ask them, or try again once they go back";
/** How many times the agent's call is sent before it gives up. */
export const SENDS = 3;
/** The most the agent's read of one tab keeps between calls, in bytes of JSON; a bigger one keeps only its counter. */
export const MAX_MEMO = 200_000;
/** The most tabs whose reads are kept at once. */
export const MAX_MEMOS = 24;
/** The lines of what the page did that the pane keeps for the agent's next answer, and the longest of them. */
export const MAX_SEEN = 30;
export const MAX_SEEN_LINE = 240;
/** A click waits for its control to hold still: how long between the two looks at its box, and how many tries. */
export const STILL = 120;
export const CLICK_TRIES = 4;
/** A drag moves in this many steps; a picture of one control has this much around it, and no side longer than `SHOT_MAX`. */
export const DRAG_STEPS = 8;
export const SHOT_PAD = 8;
export const SHOT_MAX = 4_000;
/** A flow of steps stops here, whatever step it is at. */
export const FLOW_TIME = 120_000;

/** Scripts that run inside a page, read once and only when a page needs them. */
const script = (name: string): (() => string) => {
  let text: string | undefined;
  return () => (text ??= readFileSync(join(import.meta.dirname, name), 'utf8'));
};
const act = script('act.js');
/** The page's rounded corners and thin scrollbars, drawn in a world of Faber's own on every document. */
export const roundSource = script('round.js');
/** The function `act.js` exports, as text to run inside a page. */
export const actFunction = (): string => withoutLast((act().split('export default ')[1] ?? act()).trimEnd(), ';');

/** The share of a page at `size` its picture takes: the capture counts device pixels, so a dense phone screen is scaled down
 * further than a PC's, and every picture's longest side is `LOOK_SIDE`. */
export const lookScale = (size: Viewport): number => Math.min(LOOK_SIDE / (Math.max(size.width, size.height) * size.scale), 1);

/** The DevTools parameters that draw the page at `size`, as that screen would: its width, height and density, and a phone's
 * or tablet's layout rules and touch. */
export function metrics(size: Viewport): { screen: { width: number; height: number; deviceScaleFactor: number; mobile: boolean }; touch: { enabled: boolean; maxTouchPoints: number } } {
  const mobile = isMobile(size);
  return {
    screen: { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile },
    touch: { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 },
  };
}

/** How much a page drawn at `size` shrinks so all of it fits a box of logical pixels; never past its real size. */
export const fitScale = (size: Viewport, width: number, height: number): number =>
  Math.min(Math.max(Math.min(width / size.width, height / size.height), 0.05), 1);

const parsed = (url: string): URL | null => (URL.canParse(url) ? new URL(url) : null);

/** Whether the pane may load `url`: a web page, never a `*.localhost` name. What a view asks before any navigation too. */
export function allowedUrl(address: string): boolean {
  const url = parsed(address);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return false;
  const host = withoutLast(url.hostname, '.').toLowerCase();
  return host !== '' && !host.endsWith('.localhost');
}

/** The address as the pane loads it. Throws why it never does. */
export function checked(address: string): string {
  const url = parsed(address);
  if (!url) throw new Error('the address is not valid');
  if (!allowedUrl(address)) throw new Error("only web pages open in Faber's browser");
  return url.href;
}

/** The full address the owner last read. Throws the sentence that sends the agent to read first. */
export function bound(reported: string | null): string {
  if (reported === null) throw new Error('read the page first; click and type only run on a page you have read');
  return reported;
}

/** A cookie as the DevTools call sets it: one stored for a domain keeps it (its subdomains get it too), one stored for its
 * host alone is set by address, so it stays that host's. Null for a host or path that is not one: the address is built from
 * both, and a path like `@other.example/` would move the cookie to another site. */
export function cookieParam(cookie: FirefoxCookie): Record<string, unknown> | null {
  const host = cookie.host.startsWith('.') ? cookie.host.slice(1) : cookie.host;
  if (!/^[a-z0-9.-]+$/.test(host) || !/^\/[\x21-\x7e]*$/.test(cookie.path) || /[?#\\]/.test(cookie.path)) return null;
  const { name, value, path, secure, httpOnly, expires, sameSite } = cookie;
  const param = { name, value, path, secure, httpOnly, expires, ...(sameSite === null ? {} : { sameSite }) };
  if (cookie.host.startsWith('.')) return { ...param, domain: cookie.host };
  const url = parsed(`${secure ? 'https' : 'http'}://${host}${path}`);
  return url?.hostname === host ? { ...param, url: url.href } : null;
}

/**
 * The screen's boxes the pane is placed over, named by numbers that only grow while the screen lives. A box that let the pane
 * go places it no more, and a box older than the one that has it cannot move or take it away. Each load of the screen has an
 * id of its own, chosen at random: a request of any other load (a screen that went away, its late calls) is ignored.
 */
export class Boxes {
  private load: number | null = null;
  /** Loads that were the current one before: a late start of one of them never takes the pane back. */
  private retired: number[] = [];
  private parked = 0;
  private placed = 0;

  visible(): string {
    return `${this.load} ${this.placed}`;
  }

  /** Whether the last box that placed the pane did not let it go. */
  held(): boolean {
    return this.placed > this.parked;
  }

  /** Whether box `id` of screen load `load` may place the pane. */
  place(load: number, id: number): boolean {
    const fresh = this.load === load && id > this.parked && id >= this.placed;
    if (fresh) this.placed = id;
    return fresh;
  }

  /** Whether box `id` letting go takes the pane off the screen. Box 0 is a screen just loaded: it makes `load` the one that
   * counts and forgets every box. */
  park(load: number, id: number): boolean {
    if (id === 0) {
      if (this.retired.includes(load)) return false;
      if (this.load !== null && this.load !== load) this.retired = [...this.retired, this.load].slice(-16);
      this.load = load;
      this.parked = 0;
      this.placed = 0;
      return true;
    }
    if (this.load !== load) return false;
    this.parked = Math.max(this.parked, id);
    return id >= this.placed;
  }
}

/** Names that only mean something inside a network (RFC 6762, 6761, and the usual intranet ones) are never told. */
const INNER = new Set(['local', 'localhost', 'internal', 'intranet', 'corp', 'home', 'lan', 'localdomain', 'test', 'invalid', 'arpa', 'private']);

/** Notes a site the person went to, for the agent and so for its vendor: only the site's own name (`docs.github.com` is
 * `github.com`, since a subdomain can be a token or a tenant), only for web pages with a plain name, never a local address or
 * an intranet name, once for pages in a row on the same site, the latest few kept. A page that finishes after the person left
 * the pane is not counted: the list can fall short, never say more. */
export function wentTo(visited: string[], address: string): void {
  const url = parsed(address);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return;
  const host = withoutLast(url.hostname, '.').toLowerCase();
  const labels = host.split('.');
  const tld = labels.at(-1) ?? '';
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || /^[0-9.]+$/.test(host) || labels.length < 2 || labels.some((l) => l === '' || l.length > 63) || INNER.has(tld)) return;
  // The last two labels, always: under a country's second level that is only `co.uk`, which says little, but any rule that
  // keeps a third label lets a subdomain through somewhere (`token.org.de`).
  const site = labels.slice(-2).join('.');
  if (visited.at(-1) !== site) visited.push(site);
  if (visited.length > MAX_VISITED) visited.shift();
}

/** Which pane's pages are kept, and for which conversation. */
export type KeepsFor = { made: number; conversation: string } | null;
/** The conversation pane `made`'s pages are kept for, while that pane is still the one open: a late title or load of a pane
 * that closed, or of the pane before a new one, keeps nothing. */
export const keepsNow = (keeps: KeepsFor, made: number, open: boolean): string | null => (keeps && open && keeps.made === made && made !== 0 ? keeps.conversation : null);

/** What a pane holds, as the two questions below ask it. */
export type Holding = { open: boolean; owner: string | null; tab: string | null };
/** Whether a pane holds another tab of `conversation` than `tab`: the person's, which the agent's call never loads over.
 * Another conversation's page is not: the pane passes to the agent's conversation. */
export const holdsAnother = ({ open, owner, tab: held }: Holding, conversation: string, tab: string): boolean => open && owner === conversation && held !== null && held !== tab;
/** Whether the agent's call on `tab` goes to the pane behind: the first pane holds another tab of its conversation, the
 * person's, and the agent's tab is not the one in front (a blank tab in front that became the agent's shows its page). */
export const goesBehind = (holding: Holding, conversation: string, tab: string, front: string | null): boolean => holdsAnother(holding, conversation, tab) && front !== tab;
