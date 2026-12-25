// A conversation's tabs in Faber's browser (R431): where each one is, its title, which one is in front and which one the
// agent drives. They live in the conversation's file, so closing the pane, its idle close, another conversation and a restart
// all leave them there; the pane loads the front one again. Never browser storage, never an export, never a picture of a page
// (R236), and nothing of a site's own data: cookies and sign-ins stay in the pane and end at quit (R308, R370).
import type { SiteTab, SiteTabs } from '../../shared/model.ts';
import { checkedUrl, MAX_TITLE, MAX_URL } from '../browser.ts';
import { charCount as count, takeChars as take, words } from '../../lib/text.ts';

/** The most tabs a conversation keeps; the oldest one that is neither in front nor the agent's goes first. */
export const MAX_TABS = 16;
/** The most closed tabs kept for "Reopen closed tab", the latest first out. */
export const MAX_CLOSED = 8;

/**
 * The address as a tab keeps it: a web page the pane may load, at most `MAX_URL` long, without its fragment (where sign-ins
 * put one-time tokens, `#access_token=`). Null for anything else.
 */
export function keptUrl(url: string): string | null {
  const checked = checkedUrl({ url });
  if (!checked.ok) return null;
  const hash = checked.url.indexOf('#');
  const page = hash < 0 ? checked.url : checked.url.slice(0, hash);
  return count(page) <= MAX_URL ? page : null;
}

/**
 * Characters that change how text around them shows without showing themselves: bidirectional overrides and isolates,
 * zero-width spaces and joiners, the byte order mark. A page's title never carries them into Faber's head.
 */
const HIDDEN = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** The title as a tab keeps it: one line of at most `MAX_TITLE` characters. */
export function keptTitle(title: string): string {
  // A huge title is cut before it is cleaned, so a page cannot make Faber copy megabytes.
  const line = take(title.slice(0, MAX_TITLE * 8), MAX_TITLE * 4)
    .replace(HIDDEN, '')
    .replace(/\p{Cc}/gu, ' ');
  return take(words(line).join(' '), MAX_TITLE);
}

export const getTab = (tabs: SiteTabs, id: string): SiteTab | null => tabs.tabs.find((t) => t.id === id) ?? null;

/** The tab in front, when there is one. */
export const frontTab = (tabs: SiteTabs): SiteTab | null => (tabs.front === undefined ? null : getTab(tabs, tabs.front));

const tab = (id: string, url: string, title: string): SiteTab => ({ id, url, ...(title === '' ? {} : { title }) });

/** A new tab's id: one more than any this conversation gave (a file from before the counter counts its tabs). */
function nextId(tabs: SiteTabs): string {
  const top = tabs.tabs.reduce((most, t) => Math.max(most, /^t\+?[0-9]+$/.test(t.id) ? Number(t.id.slice(1)) : 0), 0);
  tabs.next = Math.max(tabs.next ?? 0, top) + 1;
  return `t${tabs.next}`;
}

/**
 * Adds a tab at the end of the strip and answers its id. Past `MAX_TABS` the oldest that is neither in front nor the agent's
 * goes.
 */
export function add(tabs: SiteTabs, url: string, title: string): string {
  const id = nextId(tabs);
  tabs.tabs.push(tab(id, url, title));
  while (tabs.tabs.length > MAX_TABS) {
    const at = tabs.tabs.findIndex((t) => t.id !== tabs.front && t.id !== tabs.agent);
    if (at < 0) break;
    tabs.tabs.splice(at, 1);
  }
  return id;
}

const blankFront = (tabs: SiteTabs): SiteTab | null => {
  const front = frontTab(tabs);
  return front?.url === '' ? front : null;
};

/** A new blank tab at the end of the strip, brought to the front. A blank tab already in front is kept instead. */
export function newTab(tabs: SiteTabs): string {
  const front = blankFront(tabs);
  if (front) return front.id;
  const id = add(tabs, '', '');
  tabs.front = id;
  return id;
}

/** Brings tab `id` to the front. False when there is no such tab. */
export function bring(tabs: SiteTabs, id: string): boolean {
  if (!getTab(tabs, id)) return false;
  tabs.front = id;
  return true;
}

/**
 * Closes tab `id`; the one after it comes to the front (the one before it when it was the last), and a tab that had a page is
 * kept for "Reopen closed tab". Closing the agent's tab leaves the agent none: its next page opens a new one. False when
 * there is no such tab.
 */
export function close(tabs: SiteTabs, id: string): boolean {
  const at = tabs.tabs.findIndex((t) => t.id === id);
  if (at < 0) return false;
  const [gone] = tabs.tabs.splice(at, 1) as [SiteTab];
  if (tabs.front === id) {
    const next = tabs.tabs[at] ?? tabs.tabs.at(-1);
    if (next) tabs.front = next.id;
    else delete tabs.front;
  }
  if (tabs.agent === id) delete tabs.agent;
  if (gone.url !== '') {
    const closed = (tabs.closed ?? []).filter((c) => c.url !== gone.url);
    closed.push(gone);
    if (closed.length > MAX_CLOSED) closed.shift();
    tabs.closed = closed;
  }
  return true;
}

/** Closes every tab but `id`, which comes to the front. */
export function closeOthers(tabs: SiteTabs, id: string): boolean {
  if (!getTab(tabs, id)) return false;
  for (const other of tabs.tabs.filter((t) => t.id !== id)) close(tabs, other.id);
  tabs.front = id;
  return true;
}

/** Opens the latest closed tab again, in front, under a new id. Null when nothing was closed. */
export function reopen(tabs: SiteTabs): string | null {
  const last = tabs.closed?.pop();
  if (!last) return null;
  if (tabs.closed?.length === 0) delete tabs.closed;
  const id = add(tabs, last.url, last.title ?? '');
  tabs.front = id;
  return id;
}

/**
 * The tab a page the person asked for from a reply's card shows in: one already there brought to the front, else the blank
 * tab in front, else a new tab in front. Its page loads with `record`.
 */
export function show(tabs: SiteTabs, url: string): string {
  const id = tabs.tabs.find((t) => t.url === url)?.id ?? blankFront(tabs)?.id ?? add(tabs, '', '');
  tabs.front = id;
  return id;
}

/**
 * The tab the agent's next page opens in: its own while it has one, else the tab in front when that is blank (or there is
 * none), else a new tab at the end, which stays behind the one the person is on. Never the person's page.
 */
export function agentTab(tabs: SiteTabs): string {
  if (tabs.agent !== undefined && getTab(tabs, tabs.agent)) return tabs.agent;
  let id = blankFront(tabs)?.id;
  if (id === undefined) {
    id = add(tabs, '', '');
    tabs.front ??= id;
  }
  tabs.agent = id;
  return id;
}

/**
 * A page finished loading in tab `wanted` (null: the one in front, made if there is none), with its title when it is known.
 * A new address forgets the old title. Answers whether anything changed, so an unchanged load writes nothing.
 */
export function record(tabs: SiteTabs, wanted: string | null, address: string, title: string | null): boolean {
  const url = keptUrl(address);
  if (url === null) return false;
  const kept = title === null ? null : keptTitle(title);
  const id = wanted ?? tabs.front;
  const found = id === undefined ? null : getTab(tabs, id);
  if (!found) {
    if (wanted !== null) return false;
    tabs.front = add(tabs, url, kept ?? '');
    return true;
  }
  const before = [found.url, found.title ?? ''];
  if (found.url !== url) {
    found.url = url;
    delete found.title;
  }
  if (kept === '') delete found.title;
  else if (kept !== null) found.title = kept;
  return found.url !== before[0] || (found.title ?? '') !== before[1];
}
