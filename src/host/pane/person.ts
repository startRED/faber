// What the person does with the pane: placing it over the screen, its tabs and history, the screen size, the corners and
// picking something on the page.
import { MAX_URL } from '../../core/browser.ts';
import { frontTab, getTab } from '../../core/browser/tabs.ts';
import type { Viewport } from '../../core/screens.ts';
import type { SiteTabs } from '../../shared/model.ts';
import type { SitePick } from '../../shared/screen.ts';
import { field, listAt, numberAt, textAt } from './fields.ts';
import { call, checkNavigation, close, keepPage, load, lookCall, touch, world } from './lifecycle.ts';
import { resumeLiveReload } from './live_reload.ts';
import { type Clip, picked, pickExpression, sameDocument } from './pick.ts';
import { CALL, checked, fitScale, MAX_RADIUS, metrics, roundSource } from './rules.ts';
import { bringIn, clearData, dropHeld } from './signins.ts';
import { holds, type Pane, type TabStep } from './state.ts';
import { LATE, within } from './wait.ts';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Shows the pane over the screen's own rectangle for it, in the page's logical pixels. `id` names the screen's box, newer
 * ones larger; a box that already let the pane go places it no more. The person taking the pane waits for an action of the
 * agent in flight, so the page never changes under their hands and the call finds, when it goes on, that they took it. */
export async function place(pane: Pane, screen: number, id: number, { x, y, width, height }: Box): Promise<boolean> {
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) return false;
  const placed = await pane.acting.run(() => {
    // The check and the move are one step, so a park that comes between cannot be undone by this box.
    if (!pane.open || !pane.boxes.place(screen, id)) return false;
    pane.shown = true;
    pane.handedBack = true;
    pane.taken += 1;
    pane.placed = { x, y, width, height };
    pane.looking.value = true;
    return pane.home.shell('panePlace', { view: pane.view, place: pane.placed, round: pane.round.radius }).then(() => true, () => false);
  });
  if (placed) {
    // The person sees the page at the pane's screen size shrunk into the box, or at the box's own size when none is chosen;
    // the agent's next call draws it at the real size again.
    await showSize(pane);
    resumeLiveReload(pane);
    // The corners are a look: the page shows at once, and a page slow to take them never holds the placing up.
    void drawCorners(pane);
  }
  touch(pane);
  return placed;
}

/** Takes the pane off the screen, for the screen's box `id` and every older one, unless a newer box has it. Box 0 says the
 * screen was just loaded and no box is left. */
export function park(pane: Pane, screen: number, id: number): void {
  if (!pane.boxes.park(screen, id)) return;
  pane.shown = false;
  pane.looking.value = false;
  if (!pane.open) return;
  void pane.home.shell('panePlace', { view: pane.view, place: 'parked' }).catch(() => {});
  touch(pane);
}

/** The person picked the screen size the pane's pages are drawn at (null: the pane's own). The agent's next calls use it too. */
export async function setSize(pane: Pane, size: Viewport | null): Promise<void> {
  pane.size = size;
  if (pane.looking.value) await showSize(pane);
  touch(pane);
}

/** Draws the page for the person: at the pane's screen size, scaled down so all of it fits the box, or at the box's own size
 * when there is none. After any action of the agent, so a check at several sizes never changes the size under their hands. */
export const showSize = (pane: Pane): Promise<void> =>
  pane.acting
    .run(async () => {
      const { size, placed, fitted } = pane;
      if (size && placed) {
        const scale = fitScale(size, placed.width, placed.height);
        // Touch changes only with the size: a new scale of the same size (a drag of the column) sends one call.
        const sameSize = pane.emulated && fitted?.size === size;
        if (sameSize && fitted.scale === scale) return;
        const { screen, touch: fingers } = metrics(size);
        pane.emulated = true;
        pane.fitted = null;
        await call(pane, 'Emulation.setDeviceMetricsOverride', { ...screen, scale });
        if (!sameSize) await call(pane, 'Emulation.setTouchEmulationEnabled', fingers).catch(() => {});
        pane.fitted = { size, scale };
      } else if (pane.emulated) {
        await call(pane, 'Emulation.clearDeviceMetricsOverride', {});
        await call(pane, 'Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
        pane.emulated = false;
        pane.fitted = null;
      }
    })
    .catch(() => {});

/** The card around the pane changed its corners or colour: the page follows. */
export async function setRound(pane: Pane, radius: number, color: readonly [number, number, number]): Promise<void> {
  pane.round = { radius: Number.isFinite(radius) ? Math.min(Math.max(radius, 0), MAX_RADIUS) : 0, color };
  await drawCorners(pane);
}

/** Draws the corners the screen asked for over the page (`round.js`), on its document and every next one, once per change; the
 * old script goes first. A call that fails leaves the page as it was, and the next placing tries again. */
const drawCorners = (pane: Pane): Promise<void> =>
  pane.rounding
    .run(async () => {
      const { round, roundScript, made } = pane;
      const { rounded } = pane;
      if (!pane.open || (rounded?.radius === round.radius && rounded.color.join() === round.color.join())) return;
      if (roundScript !== null) {
        await lookCall(pane, made, 'Page.removeScriptToEvaluateOnNewDocument', { identifier: roundScript }).catch(() => {});
        if (pane.made !== made || !pane.open) return;
        pane.roundScript = null;
      }
      const source = roundSource()
        .replaceAll('__ID__', `faber-round-${pane.mark}`)
        .replaceAll('__R__', String(round.radius))
        .replaceAll('__C__', round.color.join(', '));
      const added = await lookCall(pane, made, 'Page.addScriptToEvaluateOnNewDocument', { source, worldName: 'faber-round', runImmediately: true });
      // A pane made since has none of this: it gets its own.
      if (pane.made !== made || !pane.open) return;
      pane.rounded = round;
      pane.roundScript = textAt(added, 'identifier');
    })
    .catch(() => {});

/** Does `step` to a conversation's tabs in the engine; the strip hears of it. */
async function tabStep(pane: Pane, conversation: string, step: TabStep): Promise<{ tabs: SiteTabs; tab: string | null } | null> {
  const answer = await pane.home.tab(conversation, step);
  pane.home.tell('faber:site-tabs', conversation);
  return answer;
}

/** Loads a page the person asked for from a conversation's reply. The page is that conversation's from then on. */
export async function showPage(pane: Pane, conversation: string, url: string): Promise<boolean> {
  // An address the pane never loads leaves another conversation's page and tabs as they were.
  if (!loadable(pane, url)) return false;
  const answer = await tabStep(pane, conversation, { kind: 'show', url });
  return showIn(pane, conversation, answer?.tab ?? null, url);
}

/** The person loads `url` in the tab in front (an address they typed): the tab keeps it. */
export async function go(pane: Pane, conversation: string, url: string): Promise<boolean> {
  // An address too long for its tab to keep would load and then reopen on the page before.
  if (!loadable(pane, url) || Array.from(url).length > MAX_URL) return false;
  const front = (await pane.home.tabs(conversation))?.front;
  return front ? showIn(pane, conversation, front, url) : showPage(pane, conversation, url);
}

function loadable(pane: Pane, url: string): boolean {
  try {
    checkNavigation(pane, checked(url));
    return true;
  } catch {
    return false;
  }
}

/** The person did `step` to the conversation's tabs: the tab in front then shows, its page loaded again from its record when
 * the pane holds another (a blank one shows only the address field). Answers the tabs and the tab the step concerns. */
export async function stepTabs(pane: Pane, conversation: string, step: TabStep): Promise<{ tabs: SiteTabs; tab: string | null } | null> {
  const answer = step.kind !== 'close' && step.kind !== 'closeOthers' ? await tabStep(pane, conversation, step) : await pane.opening.run(async () => {
    const { tab, made } = pane;
    if (tab && holds(pane, conversation, tab) && (step.kind === 'close' ? step.tab === tab : step.tab !== tab)) {
      if (step.kind === 'closeOthers' && !(await pane.home.tabs(conversation))?.tabs.some((t) => t.id === step.tab)) return null;
      delete pane.checkingLeave;
      const leaving = pane.home.shell('paneCall', { view: pane.view, method: 'Faber.leave', params: {} }).catch(() => false);
      let left = await within(pane.home.clock, CALL, leaving);
      // The desktop's renderer deadline pauses in the native question. The engine clock keeps running.
      if (left === LATE && pane.checkingLeave && pane.made === made) left = await within(pane.home.clock, 5 * 60_000, leaving);
      if ((left !== true && left !== 'timeout') || pane.made !== made || !holds(pane, conversation, tab)) return null;
      const changed = await tabStep(pane, conversation, step);
      if (!changed || pane.made !== made || !holds(pane, conversation, tab)) return changed;
      if (!frontTab(changed.tabs)?.url || left === 'timeout') close(pane);
      else if (!await call(pane, 'Faber.leave', { confirmed: true }).catch(() => false) && pane.made === made) close(pane);
      return changed;
    }
    return tabStep(pane, conversation, step);
  });
  if (!answer) return null;
  const { behind } = pane;
  if (behind && behind.tab !== null && holds(behind, conversation, behind.tab) && !getTab(answer.tabs, behind.tab)) close(behind);
  const front = frontTab(answer.tabs);
  if (front && front.url !== '' && !holds(pane, conversation, front.id)) {
    const shown = await showIn(pane, conversation, front.id, front.url);
    if (shown && !holds(pane, conversation, front.id)) return null;
  }
  return answer;
}

/** Loads `url` in tab `tab` for the person: the page is that conversation's from then on. */
async function showIn(pane: Pane, conversation: string, tab: string | null, url: string): Promise<boolean> {
  // The page the agent left is usually the one the card names: it shows at once, even while a call of the agent's runs,
  // which then finds the person looking and stops before it acts.
  if (pane.open && pane.url === new URL(url).href && pane.owner === conversation && (tab === null || pane.tab === tab)) return true;
  // The agent's pane behind held this tab: it comes to this one, which loads it.
  if (pane.behind && tab !== null && holds(pane.behind, conversation, tab)) close(pane.behind);
  return pane.opening.run(async () => {
    await freshFor(pane, conversation);
    // A pane already there takes the conversation's sign-ins before the page asks for anything.
    await bringIn(pane, conversation);
    try {
      await load(pane, url, conversation, tab);
    } catch {
      return false;
    }
    own(pane, conversation);
    // An accepted address is remembered before another tab or a quick reopen can replace the live page.
    await keepPage(pane, conversation, tab, url, null).catch(() => pane.home.log("the browser pane's page was not kept"));
    return true;
  });
}

/** The page just loaded is `conversation`'s; what was heard of another's goes, and nothing of it was read yet. */
export function own(pane: Pane, conversation: string): void {
  if (pane.owner !== conversation) {
    pane.visited = [];
    pane.seen = [];
  }
  pane.owner = conversation;
  pane.reported = null;
}

/** A page that passes to another conversation gets a view of its own: one conversation's history (and anything the person
 * signed in to there) is never a Back away from another's agent. The old view's private data goes now, while its page still
 * runs, and its profile with it when it closes; the next one is on a new profile. */
export async function freshFor(pane: Pane, conversation: string): Promise<void> {
  if (pane.owner === null || pane.owner === conversation) return;
  if (pane.open && pane.behind) await clearData(pane);
  close(pane);
}

/** With extension developer mode on, the agent of `conversation` works alone in the pane behind, on a profile of its own that
 * the first pane does not close: what it signed in to goes with it. */
async function closeAlone({ behind }: Pane, conversation: string): Promise<void> {
  if (!behind?.open || !behind.alone || behind.bound?.conversation !== conversation) return;
  await clearData(behind);
  close(behind);
}

/** Forgets the sign-ins brought over in `conversation`. Its page on view is signed out of everything, not only of the cookies
 * that came over: sites renew their sessions with new cookies and keep more in their storage. Both views close and the page
 * opens again on a profile of its own, since what an old page still sends could sign the old one in again. */
export const forgetCookies = (pane: Pane, conversation: string, retry?: { opening: number; url: string }): Promise<void> =>
  pane.opening.run(async () => {
    if (retry) {
      // A certificate needs a fresh profile, but the person did not ask to forget imported sign-ins.
      if (pane.made !== retry.opening || pane.url !== retry.url || !pane.shown || pane.home.settings().extensionDevMode) return;
    } else {
      dropHeld(pane, conversation);
      await closeAlone(pane, conversation);
    }
    if (!pane.open || pane.owner !== conversation) return;
    const { url, tab, shown, placed } = pane;
    const box = pane.boxes.visible();
    close(pane);
    if (url === null || !(await load(pane, url, conversation, tab).then(() => true, () => false))) return;
    // The column may have closed, or opened another box, while the page loaded.
    if (!shown || !placed || pane.boxes.visible() !== box || !pane.boxes.held()) return;
    if (!(await pane.home.shell('panePlace', { view: pane.view, place: placed, round: pane.round.radius }).then(() => true, () => false))) return;
    pane.shown = true;
    pane.looking.value = true;
    await showSize(pane);
    void drawCorners(pane);
  });

/** "Clear this conversation's browsing data", once the person said yes: its tabs, closed tabs and sign-ins go, and a pane
 * holding its page closes with everything the page kept, so the next page starts clean. */
export const clearConversation = (pane: Pane, conversation: string): Promise<void> =>
  // Held until the pane closed, so no page of the conversation loads while its data goes.
  pane.opening.run(async () => {
    dropHeld(pane, conversation);
    await closeAlone(pane, conversation);
    if (pane.open && pane.owner === conversation) {
      await clearData(pane);
      close(pane);
    }
    await tabStep(pane, conversation, { kind: 'clear' });
  });

/** Whether Back and Forward can go anywhere on the page the person sees of `conversation`. */
export async function history(pane: Pane, conversation: string): Promise<[back: boolean, forward: boolean]> {
  if (!pane.open || pane.owner !== conversation) return [false, false];
  const pages = await lookCall(pane, pane.made, 'Page.getNavigationHistory', {}).catch(() => null);
  if (pages === null) return [false, false];
  const at = numberAt(pages, 'currentIndex') ?? 0;
  return [at > 0, at + 1 < listAt(pages, 'entries').length];
}

/** The person goes back, forward or loads the page again from the pane's head, only on the page of the conversation they look
 * at. The history holds only pages the pane already let in, one conversation's own since `freshFor`, and a step that changes
 * the document passes the views' own check again. */
export const step = (pane: Pane, conversation: string, way: string): Promise<boolean> =>
  pane.opening.run(async () => {
    // Checked once the turn is ours: another conversation may have opened its page while this step waited, and a pane out of
    // sight (a step's picture stands in for it) is not the person's to move.
    if (pane.owner !== conversation || !pane.shown) return false;
    touch(pane);
    const done = (work: Promise<unknown>) => work.then(() => true, () => false);
    if (way === 'reload') return done(call(pane, 'Page.reload', {}));
    if (way !== 'back' && way !== 'forward') return false;
    const pages = await call(pane, 'Page.getNavigationHistory', {}).catch(() => null);
    const entry = listAt(pages, 'entries')[(numberAt(pages, 'currentIndex') ?? -1) + (way === 'back' ? -1 : 1)];
    const entryId = numberAt(entry, 'id');
    return entryId !== null && done(call(pane, 'Page.navigateToHistoryEntry', { entryId }));
  });

/** Which page a pick is on: the view, its tab, how many pages started in it and its address. Null when it is not
 * `conversation`'s page (in view, for `on`). */
const pickView = (pane: Pane, conversation: string, on: boolean): string | null =>
  !pane.open || pane.owner !== conversation || (on && !pane.shown) ? null : JSON.stringify([pane.made, pane.tab, pane.loads.value.started, pane.url]);

/** Pick mode on `conversation`'s page in front of the person: with `on`, waits a few seconds for a pick; without, ends it. */
export async function pick(pane: Pane, conversation: string, on: boolean): Promise<SitePick> {
  const ended = { ended: true };
  const before = pickView(pane, conversation, on);
  if (before === null) return ended;
  // A page that went to another document took the world, and the layer, with it.
  const answer = await world(pane)
    .then((contextId) => call(pane, 'Runtime.evaluate', { expression: pickExpression(on, pane.mark), returnByValue: true, awaitPromise: true, contextId }))
    .catch(() => null);
  const found = picked(on, field(answer, 'result', 'value'));
  if (found === 'ended') return ended;
  if (found === 'waiting') return { waiting: true };
  touch(pane);
  // The picture is of this pick's view and document only: a tab, page or view that changed meanwhile gets none.
  const same = () => pickView(pane, conversation, true) === before && sameDocument(pane.url, found.href);
  const picture = found.clip && same() ? await shot(pane, found.clip) : null;
  return { picked: found.words, picture: same() ? picture : null };
}

const shot = (pane: Pane, clip: Clip): Promise<string | null> =>
  call(pane, 'Page.captureScreenshot', { format: 'jpeg', quality: 70, clip }).then((answer) => textAt(answer, 'data'), () => null);
