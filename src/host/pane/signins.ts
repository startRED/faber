// The sign-ins the person brings over from their own browser: only from sites they pick, only into one conversation's pages,
// only in this process's memory. A cookie's value is never logged and never put in an error.
import { randomUUID } from 'node:crypto';
import { Fail } from '../../shared/failure.ts';
import type { CookieProfile, CookieSite } from '../../shared/screen.ts';
import { signInsAllowed } from './extensions.ts';
import { field } from './fields.ts';
import type { FirefoxCookie, Profile } from './firefox.ts';
import { call, close } from './lifecycle.ts';
import { CLEARING, cookieParam, LISTING, MAX_HELD, SETTING } from './rules.ts';
import { isDeveloper, type Pane } from './state.ts';
import { LATE, within } from './wait.ts';

const unixNow = (pane: Pane): number => Math.floor(pane.home.clock.now() / 1000);
/** Never into the developer profile, where the person's extensions could read them (R577). */
const allowed = (pane: Pane): void => signInsAllowed(pane.home.settings().extensionDevMode, isDeveloper(pane));

/** Puts the sign-ins `conversation` holds into the pane, once per view and only while its page is that conversation's.
 * Answers how many cookies the pane took. */
export async function bringIn(pane: Pane, conversation: string): Promise<number> {
  if (pane.home.settings().extensionDevMode || isDeveloper(pane) || pane.brought || !pane.open || pane.owner !== conversation) return 0;
  const held = pane.held.find((h) => h.conversation === conversation);
  if (!held) return 0;
  pane.brought = true;
  return setCookies(pane, held.cookies);
}

/** Sets `cookies` in the view, a batch at a time, for at most `SETTING` in all: a call still running then is given up, and the
 * view keeps what it took. Answers how many it took. */
export async function setCookies(pane: Pane, cookies: readonly FirefoxCookie[]): Promise<number> {
  const { clock, shell } = pane.home;
  const deadline = clock.steady() + SETTING;
  const { made } = pane;
  const send = async (method: string, params: object): Promise<{ answer: unknown } | null> => {
    const left = deadline - clock.steady();
    if (left <= 0 || !pane.open || pane.made !== made) return null;
    const answer = await within(clock, left, shell('paneCall', { view: pane.view, method, params })).catch(() => LATE);
    return answer === LATE ? null : { answer };
  };
  const params = cookies.map(cookieParam).filter((param) => param !== null);
  let set = 0;
  for (let at = 0; at < params.length; at += 200) {
    const batch = params.slice(at, at + 200);
    if (await send('Network.setCookies', { cookies: batch })) {
      set += batch.length;
      continue;
    }
    // The browser refuses a whole batch for one cookie it does not like: the rest go one by one.
    for (const one of batch) {
      const done = await send('Network.setCookie', one);
      if (done && field(done.answer, 'success') !== false) set += 1;
    }
  }
  return set;
}

export const cookieProfiles = async (pane: Pane): Promise<CookieProfile[]> => (await pane.home.firefox.profiles()).map(({ id, name, lastUsed }) => ({ id, name, lastUsed }));

async function profileOf(pane: Pane, id: string): Promise<Profile> {
  const found = (await pane.home.firefox.profiles()).find((profile) => profile.id === id);
  if (!found) throw new Fail('error.cookies.missing');
  return found;
}

/** The sites of a Firefox profile that hold cookies, for the person to pick from: names, counts and kinds, never a cookie.
 * Kept under a new ticket, which the import has to name, for `LISTING`. */
export async function cookieSites(pane: Pane, id: string): Promise<{ ticket: string; sites: CookieSite[] }> {
  allowed(pane);
  const profile = await profileOf(pane, id);
  const sites = await pane.home.firefox.sites(profile, unixNow(pane));
  const ticket = randomUUID();
  pane.listing = { ticket, profile: profile.id, sites, at: pane.home.clock.steady() };
  return { ticket, sites: sites.map(({ name, cookies, kind }) => ({ name, cookies, kind })) };
}

/** Brings the person's sign-ins on the `picked` sites of listing `ticket` into `conversation`'s pages: the page on view loads
 * again with them, and every page the conversation opens later gets them, until Faber quits or the person forgets them.
 * Answers how many sites came over. */
export async function importCookies(pane: Pane, conversation: string, ticket: string, picked: readonly string[]): Promise<number> {
  allowed(pane);
  // The list stays until an import from it is done, so one that failed (Firefox still open) can be tried again.
  const { listing } = pane;
  if (listing?.ticket !== ticket || pane.home.clock.steady() - listing.at >= LISTING) throw new Fail('error.cookies.stale');
  const chosen = listing.sites.filter((site) => picked.includes(site.name));
  if (chosen.length === 0) throw new Fail('error.cookies.stale');
  const names = chosen.map((site) => site.name);
  const cookies = await pane.home.firefox.cookies(await profileOf(pane, listing.profile), chosen.flatMap((site) => site.hosts), unixNow(pane));
  if (cookies.length === 0) throw new Fail('error.cookies.none');
  // After the agent's call in flight, so its page never changes under it.
  return pane.opening.run(async () => {
    const old = pane.held.find((h) => h.conversation === conversation);
    const same = (a: FirefoxCookie, b: FirefoxCookie) => a.host === b.host && a.name === b.name && a.path === b.path;
    const held = {
      conversation,
      sites: [...(old?.sites ?? []).filter((site) => !names.includes(site)), ...names],
      cookies: [...(old?.cookies ?? []).filter((was) => !cookies.some((now) => same(was, now))), ...cookies],
    };
    pane.held = [...pane.held.filter((h) => h !== old), held].slice(-MAX_HELD);
    // Another conversation's live page keeps what it has; this one's takes the new ones.
    if (pane.owner === conversation) pane.brought = false;
    if (pane.listing?.ticket === ticket) pane.listing = null;
    if ((await bringIn(pane, conversation)) > 0) await call(pane, 'Page.reload', {}).catch(() => {});
    return names.length;
  });
}

/** The sites whose sign-ins `conversation` holds, for the screen to name. */
export const heldSites = (pane: Pane, conversation: string): string[] => pane.held.find((h) => h.conversation === conversation)?.sites ?? [];

export const dropHeld = (pane: Pane, conversation: string): void => {
  pane.held = pane.held.filter((h) => h.conversation !== conversation);
};

/** Forgets the sign-ins brought over in `conversation`. Its page on view is signed out of everything, not only of the cookies
 * that came over: sites renew their sessions with new cookies and keep more in their storage. */
export const forgetCookies = (pane: Pane, conversation: string): Promise<void> =>
  pane.opening.run(async () => {
    dropHeld(pane, conversation);
    if (!pane.open || pane.owner !== conversation) return;
    // The agent's page behind is on the same profile and still runs signed in: it opens again from its tab.
    if (pane.behind) close(pane.behind);
    // Never a page still signed in after the person said to forget: it closes when its data did not go.
    if (!(await clearData(pane))) return close(pane);
    await call(pane, 'Page.reload', {}).catch(() => {});
  });

/** Clears every cookie, storage and cache of the view's profile; false when the view did not say it went. */
export const clearData = (pane: Pane): Promise<boolean> =>
  within(pane.home.clock, CLEARING, pane.home.shell('paneClear', { view: pane.view })).then((answer) => answer !== LATE, () => false);
