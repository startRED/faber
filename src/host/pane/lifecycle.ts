// Making, loading, keeping and closing the pane's view, and what the view tells back.
import { join } from 'node:path';
import type { PaneNews, PaneProfile } from '../../contract/pane.ts';
import { checkBlockedUrl } from '../../core/browser.ts';
import { getTab } from '../../core/browser/tabs.ts';
import { Fail } from '../../shared/failure.ts';
import { startExtensions } from './developer.ts';
import { PROFILE_DIR } from './extensions.ts';
import { listAt, numberAt, textAt } from './fields.ts';
import { ERROR_DOMAINS, errorLine } from './page_errors.ts';
import { forgetCookies, showSize } from './person.ts';
import { allowedUrl, CALL, checked, KEEP_EVERY, keepsNow, LOOK_CALL, MAX_SEEN, MAX_SEEN_LINE, MOVED, wentTo } from './rules.ts';
import { setCookies } from './signins.ts';
import { isDeveloper, newProfile, type Pane } from './state.ts';
import { LATE, sleep, within } from './wait.ts';

/** The screen hears that the page's errors changed at most this often, however fast the page fails. */
const TELL_ERRORS = 500;

/** Refuses a destination by the latest saved list, before a tab or a view changes. */
export function checkNavigation(pane: Pane, url: string): void {
  const why = checkBlockedUrl(url, pane.home.settings().blockedHosts);
  if (why !== null) throw new Fail(why);
}

const CRASHED = 'the page crashed; open it again with its address';
/** The page of this tab died, and none was opened since. */
export function stillAlive({ crashed }: Pane, conversation: string, tab: string): void {
  if (crashed?.conversation === conversation && crashed.tab === tab) throw new Error(CRASHED);
}
/** What a call hears of a pane that closed under it. */
const closed = (pane: Pane): Error => new Error(pane.crashed ? CRASHED : 'the browser closed');

/** One DevTools call, with a deadline: a page that holds it longer closes with the pane, which opens fresh next time. */
export async function call(pane: Pane, method: string, params: object, stop?: AbortSignal): Promise<unknown> {
  if (!pane.open) throw closed(pane);
  const made = pane.made;
  const answer = await within(pane.home.clock, CALL, pane.home.shell('paneCall', { view: pane.view, method, params }), stop).catch((error: unknown) => {
    throw pane.crashed ? closed(pane) : error;
  });
  if (answer !== LATE) return answer;
  if (pane.made === made) close(pane);
  throw new Error('the page stopped answering');
}

/** A DevTools call for a look only, on opening `made`: a later one never gets it, and a page that holds it keeps its pane. */
export async function lookCall(pane: Pane, made: number, method: string, params: object): Promise<unknown> {
  if (!pane.open || pane.made !== made) throw new Error('the browser closed');
  const answer = await within(pane.home.clock, LOOK_CALL, pane.home.shell('paneCall', { view: pane.view, method, params }));
  if (answer === LATE) throw new Error('the page is busy');
  return answer;
}

/** A world of Faber's own inside the page: it shares the page's document but none of its scripts, so a page cannot change what
 * Faber's code calls or what it answers. */
export async function world(pane: Pane, stop?: AbortSignal): Promise<number> {
  const frameId = textAt(await call(pane, 'Page.getFrameTree', {}, stop), 'frameTree', 'frame', 'id');
  if (frameId === null) throw new Error('the page has no frame');
  const context = numberAt(await call(pane, 'Page.createIsolatedWorld', { frameId, worldName: 'faber' }, stop), 'executionContextId');
  if (context === null) throw new Error('the page has no world for Faber');
  return context;
}

/** Whether this pane may hold a page now: always for the first pane; for the pane behind, only in the era of the first pane it
 * was bound to, and beside its conversation's own page unless it works alone. */
export function stillBehind(pane: Pane): boolean {
  const { front, bound } = pane;
  if (!front) return true;
  if (!bound || front.era !== bound.era) return false;
  return pane.alone || (front.open && front.owner === bound.conversation);
}

/** The profile a view made now opens on. The pane behind lives on the first pane's, which holds this same conversation's
 * pages, unless it works alone. */
function profileFor(pane: Pane): PaneProfile {
  if (pane.view === 'main' && pane.home.settings().extensionDevMode) return { kind: 'developer', folder: join(pane.home.dataDir, PROFILE_DIR), extensions: [] };
  if (!pane.front || pane.alone) return newProfile();
  const shared = pane.front.profile;
  if (!shared) throw new Error(MOVED);
  return shared;
}

/** The page about to load is `conversation`'s: what the view reports from here on is kept in that tab. */
function expect(pane: Pane, conversation: string, tab: string | null, url: string): void {
  pane.keepsFor = { made: pane.made, conversation };
  pane.keepWaits = true;
  pane.tab = tab;
  pane.url = url;
}

/** Loads `url` in the pane for `conversation`, making the pane first if it is closed. Answers the count of started pages to
 * wait past. A pane is made blank, on a private profile no earlier pane had (so one conversation's sign-ins never reach the
 * next one's, R308), and takes the sign-ins `conversation` holds before its first page. */
export async function load(pane: Pane, url: string, conversation: string, tab: string | null, stop?: AbortSignal): Promise<number> {
  const address = checked(url);
  checkNavigation(pane, address);
  const { shell } = pane.home;
  const before = pane.loads.value.started;
  // A page Faber loads is the agent's or a card's, never one the person went to.
  pane.skipFinish += 1;
  pane.crashed = null;
  touch(pane);
  if (pane.open) {
    if (pane.tab !== tab) pane.newHistory ??= { previousTab: pane.tab };
    expect(pane, conversation, tab, address);
    const loading = await shell('paneLoad', { view: pane.view, url: address }).then(() => true, () => false);
    if (loading) return before;
    // A pane left from a window that closed and came back: it is made again.
    close(pane);
  }
  const profile = profileFor(pane);
  const made = (pane.openings.last += 1);
  await shell('paneBlockedHosts', { hosts: [...pane.home.settings().blockedHosts] });
  const opened = shell('paneOpen', { view: pane.view, opening: made, profile });
  const answer = await within(pane.home.clock, CALL, opened, stop).catch((error: unknown) => {
    void shell('paneClose', { view: pane.view }).catch(() => {});
    throw error;
  });
  if (answer === LATE) {
    void shell('paneClose', { view: pane.view }).catch(() => {});
    throw new Error("Faber's browser did not open");
  }
  pane.open = true;
  pane.made = made;
  pane.profile = profile;
  expect(pane, conversation, tab, address);
  // Until its first page, a pane whose making stops closes, unless a newer one took its place.
  try {
    // Stored first, then checked: a first pane that closes after this closes this view too, and one that closed before is
    // seen here.
    if (!stillBehind(pane)) throw new Error(MOVED);
    for (const [method, params] of ERROR_DOMAINS) void shell('paneCall', { view: pane.view, method, params }).catch(() => {});
    pane.brought = true;
    const held = pane.held.find((h) => h.conversation === conversation);
    // Sign-ins brought over never go into the developer profile (R577).
    if (held && !isDeveloper(pane)) await setCookies(pane, held.cookies);
    if (isDeveloper(pane)) await startExtensions(pane);
    stop?.throwIfAborted();
    if (pane.made !== made || !pane.open || !stillBehind(pane)) throw new Error('the browser closed');
    const started = pane.loads.value.started;
    await shell('paneLoad', { view: pane.view, url: address });
    return started;
  } catch (error) {
    if (pane.made === made) close(pane);
    throw error;
  }
}

/** Closes the view and forgets whose page it held; the pane behind closes with it. */
export function close(pane: Pane): void {
  const wasOpen = pane.open;
  pane.open = false;
  pane.shown = false;
  pane.reported = null;
  pane.size = null;
  forgetPage(pane);
  pane.looking.value = false;
  if (wasOpen) void pane.home.shell('paneClose', { view: pane.view }).catch(() => {});
  if (pane.behind) close(pane.behind);
}

/** What belongs to the page and the view that just closed. The next pane is a new page: it gets its corners again, and its
 * screen size drawn again. */
function forgetPage(pane: Pane): void {
  pane.visited = [];
  pane.seen = [];
  pane.rounded = null;
  pane.roundScript = null;
  pane.emulated = false;
  pane.fitted = null;
  pane.brought = false;
  pane.keepsFor = null;
  pane.newHistory = null;
  pane.tab = null;
  pane.era += 1;
  pane.bound = null;
  pane.profile = null;
  pane.url = null;
  pane.extensions.ids.clear();
  pane.extensions.reloaded.clear();
  const had = pane.errors.list().length > 0;
  pane.errors.clear();
  // The page went with its errors: the screen hears it at once, as a closed pane has no later word to wait for.
  if (had && pane.view === 'main') pane.home.tell('faber:site-errors', null);
}

/** The pane was used: it closes once it sat unused and out of sight for its time. */
export function touch(pane: Pane): void {
  const { clock } = pane.home;
  pane.usedAt = clock.steady();
  if (pane.idleWatch) return;
  pane.idleWatch = true;
  const look = (): void => {
    const left = pane.idle - (clock.steady() - pane.usedAt);
    if (left > 0 || pane.shown) return void clock.after(Math.max(left, 1_000), look);
    pane.idleWatch = false;
    const wasOpen = pane.open;
    pane.open = false;
    // Its screen size and what the agent last read stay: only the page is gone.
    forgetPage(pane);
    if (wasOpen) void pane.home.shell('paneClose', { view: pane.view }).catch(() => {});
    if (pane.behind) close(pane.behind);
  };
  clock.after(pane.idle, look);
}

/** What a view says. A report from a view that closed is dropped, so a main process that is a moment late changes nothing. */
export function heard(main: Pane, { view, opening, what }: PaneNews): void {
  const pane = view === 'main' ? main : view === 'behind' ? main.behind : null;
  if (!pane?.open || pane.made !== opening) return;
  const { home } = pane;
  const front = pane.view === 'main';
  switch (what.kind) {
    case 'checkingLeave':
      pane.checkingLeave = true;
      return;
    case 'started':
      pane.loads.value = { ...pane.loads.value, started: pane.loads.value.started + 1 };
      pane.url = what.url;
      // The errors listed were the page before's.
      if (pane.errors.list().length > 0) {
        pane.errors.clear();
        tellErrors(pane);
      }
      // The thin line under the address field, while the page the person sees loads.
      if (front) home.tell('faber:site-loading', true);
      return;
    case 'finished':
      return finished(pane, what.url);
    case 'reopen':
      if (front && pane.owner) void forgetCookies(pane, pane.owner, { opening, url: what.url }).catch(() => home.log('the page could not reopen'));
      return;
    case 'failed':
    case 'stayed': {
      if (what.kind === 'failed') pane.loads.value = { ...pane.loads.value, failed: pane.loads.value.failed + 1 };
      const { owner, newHistory, tab, made } = pane;
      const previousTab = newHistory?.previousTab;
      if (newHistory) pane.tab = newHistory.previousTab;
      pane.newHistory = null;
      pane.keepWaits = false;
      pane.skipFinish = 0;
      pane.url = what.url;
      if (!newHistory) keepSoon(pane, made);
      if (front) {
        home.tell('faber:site-loading', false);
        home.tell('faber:site', what.url);
        if (owner && previousTab) {
          void home.tabs(owner).then(async (tabs) => {
            if (!pane.open || pane.made !== made || pane.tab !== previousTab || !tabs || tabs.front !== tab || !getTab(tabs, previousTab)) return;
            await home.tab(owner, { kind: 'bring', tab: previousTab });
            home.tell('faber:site-tabs', owner);
          }).catch(() => home.log('the previous browser tab was not restored'));
        }
      }
      return;
    }
    case 'moved':
      pane.url = what.url;
      if (pane.shown) wentTo(pane.visited, what.url);
      keepSoon(pane, pane.made);
      if (front) home.tell('faber:site', what.url);
      return;
    case 'titled':
      return keepSoon(pane, pane.made);
    case 'saw':
      // What happens while the person has the pane is theirs: the agent hears none of it.
      if (!pane.looking.value) saw(pane, what.line);
      return;
    case 'devtools': {
      const error = pane.errors.heard(what.method, what.params);
      if (!error) return;
      if (!pane.looking.value) saw(pane, errorLine(error));
      return tellErrors(pane);
    }
    case 'key':
      // The page is a view of its own, so a key pressed there never reaches the screen by itself.
      if (front) home.tell('faber:site-key', what.key);
      return;
    case 'gone':
      if (what.crashed) pane.crashed = { conversation: pane.owner, tab: pane.tab };
      close(pane);
      // The agent's next call says it, and a `watch` that waits wakes to say it.
      if (what.crashed) return void (pane.noted.value += 1);
      return saw(pane, "the page's view closed or crashed");
  }
}

function finished(pane: Pane, url: string): void {
  const { made, home } = pane;
  pane.loads.value = { ...pane.loads.value, finished: pane.loads.value.started };
  pane.keepWaits = false;
  if (pane.newHistory) void lookCall(pane, made, 'Page.resetNavigationHistory', {}).catch(() => {});
  pane.newHistory = null;
  // A page that finished while the person had the pane is one they went to: the agent hears its site.
  if (pane.skipFinish > 0) pane.skipFinish -= 1;
  else if (pane.shown) wentTo(pane.visited, url);
  // A new page may have left the screen size behind (another process draws it): the person's view is drawn at it again.
  pane.fitted = null;
  pane.url = url;
  keepSoon(pane, made);
  if (pane.size && pane.looking.value) void showSize(pane);
  // The screen names the page it shows by where it is now, never by the card it was opened from.
  if (pane.view === 'main') {
    home.tell('faber:site-loading', false);
    home.tell('faber:site', url);
  }
}

/** Keeps one line of what the page did, for the agent's next answer: the last `MAX_SEEN`, a repeat of the line before it not
 * again, and a `watch` waiting for news wakes. */
function saw(pane: Pane, said: string): void {
  const plain = said.replace(/\p{Cc}/gu, ' ').replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff\u{e0000}-\u{e007f}]/gu, '');
  const line = Array.from(plain).slice(0, MAX_SEEN_LINE * 2).join('');
  if (pane.seen.at(-1) !== line) pane.seen = [...pane.seen, line].slice(-MAX_SEEN);
  pane.noted.value += 1;
}

/** Tells the screen the errors of the page it shows changed, at most once per `TELL_ERRORS`: the last change is always told. */
function tellErrors(pane: Pane): void {
  if (pane.view !== 'main' || pane.errorsWaiting) return;
  const { clock } = pane.home;
  const tell = () => {
    pane.errorsWaiting = false;
    pane.errorsToldAt = clock.steady();
    pane.home.tell('faber:site-errors', null);
  };
  const wait = pane.errorsToldAt === null ? 0 : pane.errorsToldAt + TELL_ERRORS - clock.steady();
  if (wait <= 0) return tell();
  pane.errorsWaiting = true;
  clock.after(wait, tell);
}

/** Keeps where the page of opening `made` is now, with its title, in the tabs of the conversation it loads for, so the pane
 * opens it again after it closed, another conversation or a restart. One write at a time, in order, at most once per
 * `KEEP_EVERY`; the last change always gets its write. */
function keepSoon(pane: Pane, made: number): void {
  if (pane.keepWaits || keepsNow(pane.keepsFor, made, pane.open) === null) return;
  if (pane.keeping) {
    pane.keepAgain = made;
    return;
  }
  pane.keeping = true;
  void (async () => {
    for (let next: number | null = made; next !== null; ) {
      await keepNow(pane, next).catch(() => pane.home.log("the browser pane's page was not kept"));
      await sleep(pane.home.clock, KEEP_EVERY);
      next = pane.keepAgain;
      pane.keepAgain = null;
    }
    pane.keeping = false;
  })();
}

/** One write: the address and title are read together from the page's history, so they always belong to the same page, and
 * written only while the same view still keeps for the same conversation. */
const keepNow = (pane: Pane, made: number): Promise<void> =>
  pane.opening.run(async () => {
    // A page Faber loads has not started: the history still shows the page before, which is another tab's.
    const conversation = pane.keepWaits ? null : keepsNow(pane.keepsFor, made, pane.open);
    if (conversation === null) return;
    const { tab } = pane;
    const history = await lookCall(pane, made, 'Page.getNavigationHistory', {}).catch(() => null);
    const entry = listAt(history, 'entries')[numberAt(history, 'currentIndex') ?? -1];
    const at = textAt(entry, 'url') ?? '';
    if (!allowedUrl(at) || keepsNow(pane.keepsFor, made, pane.open) !== conversation || pane.tab !== tab) return;
    const url = new URL(at).href;
    // A page without a title shows its address as one; the tab then keeps none.
    const title = textAt(entry, 'title') ?? '';
    await keepPage(pane, conversation, tab, url, title === url ? '' : title);
  });

export async function keepPage(pane: Pane, conversation: string, tab: string | null, url: string, title: string | null): Promise<void> {
  // The strip shows the new title or address.
  if (await pane.home.seen(conversation, tab, url, title)) pane.home.tell('faber:site-tabs', conversation);
}
