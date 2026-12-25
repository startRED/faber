// Pick mode: the person points at something on the page in front of them and asks about it. `act.js` lays a clear layer over
// the page that outlines what is under the pointer and keeps every click from the page; here the screen waits for the
// person's pick a few seconds at a time and gets it as words (role, name, visible text, a selector), each masked, with a
// small picture of it when nothing secret is in it.
//
// Nothing runs while the mode is off, and nothing is kept: the layer lives in the page only while the screen waits on it,
// and goes by itself a few seconds after the screen stops asking.
import { mask } from '../../core/browser/mask.ts';
import { takeChars } from '../../lib/text.ts';
import type { SitePick } from '../../shared/screen.ts';
import { isObject, listAt, numberAt, textAt } from './fields.ts';
import { actFunction } from './rules.ts';

/** How long one wait for the person's pick lasts in the page: well under the pane's own deadline for a call. */
const PICK_WAIT_MS = 5_000;
/** The most of the page's words a pick brings, in characters. */
const MAX_PICK_TEXT = 200;
const MAX_PICK_NAME = 80;
const MAX_PICK_SELECTOR = 300;
const MAX_PICK_PAGE = 300;
/** The largest side of a pick's picture, in page pixels: a picked section never becomes a whole-page picture. */
const MAX_PICK_SIDE = 1_200;

/** The part of a page a picture covers, as the DevTools capture takes it. */
export type Clip = { x: number; y: number; width: number; height: number; scale: number };

/** What pick mode runs in Faber's world of the page: `act.js` waiting for a pick (`on`), or ending the mode. */
export const pickExpression = (on: boolean, mark: string): string =>
  `(${actFunction()})(${JSON.stringify({ kind: on ? 'pick' : 'unpick', wait: PICK_WAIT_MS, mark })})`;

/** What the page answered to a pick. */
export type Picked =
  /** Esc, the page went, or the mode is off. */
  | 'ended'
  /** Nothing picked yet: ask again. */
  | 'waiting'
  /** The words the screen gets (masked, then cut), the document's own address, to check the view still shows it, and the page
   * area of its picture, null when a key or a secret field could show in it. */
  | { words: NonNullable<SitePick['picked']>; href: string; clip: Clip | null };

/** Reads the page's answer to `pickExpression`. */
export function picked(on: boolean, value: unknown): Picked {
  if (!on || !isObject(value) || value.ended === true) return 'ended';
  if (value.waiting === true) return 'waiting';
  const pick = value.picked;
  if (!isObject(pick)) return 'ended';
  let hid = false;
  const full = (key: string) => (textAt(pick, key) ?? '').replace(/\p{Cc}/gu, '');
  // Masked whole, then cut: a key that starts before the cut is hidden whole, never left half readable.
  const words = (key: string, max: number): string => {
    const raw = full(key);
    const masked = mask(raw);
    if (key !== 'role') hid ||= masked !== raw;
    return takeChars(masked, max);
  };
  const said = { role: words('role', 40), name: words('name', MAX_PICK_NAME), text: words('text', MAX_PICK_TEXT), selector: words('selector', MAX_PICK_SELECTOR) };
  // A key in the page's words, or in a text field the picture would reach, would show in the picture: none then.
  const near = listAt(pick, 'near').some((words) => typeof words === 'string' && mask(words) !== words);
  const quiet = pick.secret !== false || value.turn === 'a payment' || hid || near;
  const href = full('href');
  return { words: { ...said, page: pageWords(href) }, href, clip: quiet ? null : pickClip(pick) };
}

/** The page area a pick's picture covers: the part of the element's box on screen, in page coordinates. */
export function pickClip(pick: unknown): Clip | null {
  const [left = 0, top = 0, wide = 0, high = 0] = [0, 1, 2, 3].map((i) => numberAt(pick, 'rect', i) ?? 0);
  if (wide < 1 || high < 1) return null;
  const scroll = (key: string) => Math.min(Math.max(numberAt(pick, key) ?? 0, 0), 1e7);
  const view = (key: string) => Math.max(numberAt(pick, key) ?? 0, 0);
  // Only the part of the box on screen: a box starting off screen is cut, never shifted onto its neighbours.
  const [x, y] = [Math.max(left, 0), Math.max(top, 0)];
  const width = Math.min(Math.min(left + wide, view('vw')) - x, MAX_PICK_SIDE);
  const height = Math.min(Math.min(top + high, view('vh')) - y, MAX_PICK_SIDE);
  if (width < 1 || height < 1) return null;
  return { x: scroll('x') + x, y: scroll('y') + y, width, height, scale: Math.max(width, height) <= 400 ? 2 : 1 };
}

/** Whether the address the view reported and the document's own are the same page (a fragment aside). */
export const sameDocument = (reported: string | null, href: string): boolean => reported !== null && reported.split('#')[0] === href.split('#')[0];

/** The page's address as a pick names it: its origin and path only (a query or a fragment can hold a token), masked and cut. */
export function pageWords(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return '';
  // A path that hides a token behind percent escapes is judged as decoded; one that holds a secret is left out whole.
  const path = decoded(url.pathname);
  return takeChars(mask(mask(path) === path ? url.origin + url.pathname : url.origin), MAX_PICK_PAGE);
}

/** A path with its `%XX` escapes turned back into the characters they stand for. */
const decoded = (path: string): string =>
  Buffer.from(path.replace(/%([0-9a-f]{2})|[^%]+|%/gi, (piece, hex?: string) => (hex ? String.fromCharCode(Number.parseInt(hex, 16)) : Buffer.from(piece, 'utf8').toString('latin1'))), 'latin1').toString('utf8');

