// What the agent does with the pane: open a page, read it, click, type, scroll, go back, and look at it at other screen sizes,
// always by the words a person sees, and never while the person has the pane.
import { checkBlockedUrl, emptyPage, label, localAppUrl, opens, type Page, type Request, type Step, type Turn } from '../../core/browser.ts';
import { getTab } from '../../core/browser/tabs.ts';
import type { SiteTabs } from '../../shared/model.ts';
import { field, textAt } from './fields.ts';
import { call, close, load, stillAlive, stillBehind, touch } from './lifecycle.ts';
import { liveReload } from './live_reload.ts';
import { aim, emulate, evaluate, forgetRead, hasText, looks, persons, point, read, type Run, runAct, shoot, stillMine } from './look.ts';
import { freshFor, own } from './person.ts';
import { bound, checked, FLOW_TIME, goesBehind, LOAD, MOVED, NAVIGATES, RESIZED, SENDS, TAKEN, WAIT_PERSON } from './rules.ts';
import { bringIn } from './signins.ts';
import { holds, isDeveloper, makePane, newProfile, type Pane } from './state.ts';
import { LATE, sleep, within } from './wait.ts';

/** Takes the browser for the agent: waits until the person is not looking at it, without holding it meanwhile, so their own
 * clicks on other cards never wait for the agent. Answers how to let go. */
async function take(pane: Pane, stop?: AbortSignal): Promise<() => void> {
  const { clock } = pane.home;
  const deadline = clock.steady() + WAIT_PERSON;
  for (;;) {
    if (!(await pane.looking.until(clock, (on) => !on, deadline - clock.steady(), stop))) {
      throw new Error("the person is using Faber's browser; ask them, or try again once they go back");
    }
    const release = await pane.opening.hold(stop);
    if (!pane.looking.value) return release;
    release();
  }
}

/** The person may have brought another tab to the front, or closed the pane, while this call waited for its turn. */
async function moved(pane: Pane, conversation: string, tab: string, request: Request): Promise<boolean> {
  if (request.kind !== 'open') return !holds(pane, conversation, tab);
  if (!pane.behind) return false;
  return goesBehind(pane, conversation, tab, (await pane.home.tabs(conversation))?.front ?? null);
}

/** One request on the agent's own tab. `flow` is how many times the person had taken the pane when a flow began: its steps
 * never go on over what they did since, and answer nothing (the flow's last read is the one the agent gets). */
async function actPage(pane: Pane, conversation: string, tab: string, request: Request, stop: AbortSignal | undefined, flow: number | null): Promise<Page> {
  const release = await take(pane, stop);
  try {
    if (!stillBehind(pane)) {
      close(pane);
      throw new Error(MOVED);
    }
    if (await moved(pane, conversation, tab, request)) throw new Error(MOVED);
    const run: Run = { taken: pane.taken, ...(stop ? { stop } : {}) };
    if (flow !== null && flow !== run.taken) throw new Error(TAKEN);
    // What the person did on another conversation's page is never this agent's to hear.
    const mine = pane.owner === conversation;
    const { reported } = pane;
    // A pane the person covered or parked keeps working: the page believes it has the focus, so its fields and scripts run.
    if (pane.open) await call(pane, 'Emulation.setFocusEmulationEnabled', { enabled: true }, stop).catch(() => {});
    const refused = await does(pane, conversation, tab, request, reported, run);
    if (flow !== null) {
      if (refused) throw new Error(persons(refused));
      // The flow goes on from the page this step left: a click after an open acts on it, and on no other address.
      const href = await evaluate(pane, 'String(location.href)', run);
      pane.reported = typeof href === 'string' ? href : null;
      return emptyPage();
    }
    return await answer(pane, request, refused, reported, mine, run);
  } finally {
    release();
  }
}

/** Does what `request` asks and waits for the page to settle. Answers the turn the action itself refused: the page is the same
 * and stays the person's, whatever the next look says. */
async function does(pane: Pane, conversation: string, tab: string, request: Request, reported: string | null, run: Run): Promise<Turn | null> {
  const { clock } = pane.home;
  let before = pane.loads.value.started;
  const { failed } = pane.loads.value;
  let action: Parameters<typeof runAct>[1] | null = null;
  if (request.kind !== 'open') {
    if (!pane.open) {
      // It may have died after this call began: then that is what happened.
      stillAlive(pane, conversation, tab);
      throw new Error('no page is open; open one with its address first');
    }
    if (pane.owner !== conversation) throw new Error("the page open in Faber's browser is not this conversation's; open yours again with its address");
  }
  switch (request.kind) {
    case 'open':
      checked(request.url);
      // After any action, so the person cannot take the pane between this look and the load: a page they took is never closed or
      // moved under their hands.
      before = await pane.acting.run(async () => {
        stillMine(pane, run);
        await freshFor(pane, conversation);
        await bringIn(pane, conversation);
        const started = await load(pane, request.url, conversation, tab, run.stop);
        own(pane, conversation);
        return started;
      }, run.stop);
      // An address the agent asks for is read whole, never as changes; its numbers go on from where they were.
      forgetRead(pane);
      break;
    case 'at':
      touch(pane);
      stillMine(pane, run);
      await point(pane, [request.x, request.y], request.to, bound(reported), run);
      break;
    case 'click':
      action = { kind: 'click', ...aim(request.target), at: bound(reported) };
      break;
    case 'type':
      action = { kind: 'type', ...aim(request.target), text: request.text, submit: request.submit, at: bound(reported) };
      break;
    case 'scroll':
      action = { kind: 'scroll', down: request.down };
      break;
    case 'back':
      action = { kind: 'back' };
      break;
    case 'size':
      pane.size = request.size;
      break;
    case 'steps':
      throw new Error('a flow runs as a whole, not inside another call');
    case 'app':
      throw new Error('app control must use its session renderer');
  }
  // The size the agent chose holds for every call, after the person had the pane and on a page just opened; a check at several
  // sizes that was cut off left another drawn, which goes here.
  if (pane.size || pane.emulated) {
    touch(pane);
    await emulate(pane, pane.size, run);
  }
  let navigated = request.kind === 'open';
  if (action) {
    touch(pane);
    stillMine(pane, run);
    const { done, turn } = await runAct(pane, action, run);
    if (!done && turn) return turn;
    // An action that starts a new page waits for it; one that does not reads the same page again.
    navigated = await pane.loads.until(clock, ({ started }) => started > before, NAVIGATES, run.stop);
  }
  if (navigated) {
    // A page that never says it finished is read as it is once the time is up; pages that draw themselves get a moment.
    await pane.loads.until(clock, (loads) => loads.finished > before || loads.failed !== failed, LOAD, run.stop);
    if (pane.loads.value.failed !== failed) throw new Error('the page did not start loading');
    await sleep(clock, 600, run.stop);
  } else if (request.kind === 'size') await sleep(clock, RESIZED, run.stop);
  else if (action || request.kind === 'at') await sleep(clock, 300, run.stop);
  return null;
}

/** The page as the agent gets it, with the looks or the picture it asked for and what happened since its last call. */
async function answer(pane: Pane, request: Request, refused: Turn | null, reported: string | null, mine: boolean, run: Run): Promise<Page> {
  let found: Page['looks'] = [];
  if (request.kind === 'sizes') {
    touch(pane);
    found = await looks(pane, request.sizes, run);
  }
  if (request.kind === 'watch' && pane.seen.length === 0) {
    const heard = pane.noted.value;
    await pane.noted.until(pane.home.clock, (count) => count !== heard, request.seconds * 1000, run.stop);
  }
  const { page, href } = await read(pane, refused, run, request.kind === 'controls');
  page.looks = found;
  if (request.kind === 'shot' && !page.turn) page.shot = await shoot(pane, request.shot, reported, run);
  // The person took the pane after the last look: this answer is old, and their use is the next one's to tell.
  if (pane.taken !== run.taken) throw new Error(TAKEN);
  // Taken only by an answer that reaches the agent: a call that failed leaves them for the next.
  if (mine) Object.assign(page, { person: pane.handedBack, visited: pane.visited, seen: pane.seen });
  pane.handedBack = false;
  pane.visited = [];
  pane.seen = [];
  pane.reported = href;
  return page;
}

/** A flow: each step in order, stopping at the first that fails or when `FLOW_TIME` is over, then one read of the page, with a
 * line per step run. A step that fails is an answer, not an error: the agent gets the page as it stands. */
async function flow(pane: Pane, conversation: string, tab: string, steps: readonly Step[], stop?: AbortSignal): Promise<Page> {
  const { clock } = pane.home;
  const end = clock.steady() + FLOW_TIME;
  const long = `${FLOW_TIME / 1000} seconds`;
  // The person may have the pane now: the flow begins once they go back, and never goes on over what they do later.
  (await take(pane, stop))();
  const { taken } = pane;
  const log: string[] = [];
  for (const [n, step] of steps.entries()) {
    const left = end - clock.steady();
    if (left <= 0) {
      log.push(`stopped before step ${n + 1}: the flow took more than ${long}`);
      break;
    }
    const over = new AbortController();
    const ends = stop ? AbortSignal.any([stop, over.signal]) : over.signal;
    try {
      const done = await within(clock, left, runStep(pane, conversation, tab, step, end, { taken, stop: ends }), stop);
      if (done === LATE) throw new Error(`the flow took more than ${long}`);
      log.push(`${n + 1}. ${label(step)} - done`);
    } catch (error) {
      over.abort(new Error('the flow is over'));
      stop?.throwIfAborted();
      log.push(`${n + 1}. ${label(step)} - failed: ${(error as Error).message}`);
      break;
    }
  }
  try {
    return { ...(await actPage(pane, conversation, tab, { kind: 'read' }, stop, null)), steps: log };
  } catch (error) {
    throw new Error(`${(error as Error).message} (the flow so far: ${log.join('; ')})`, { cause: error });
  }
}

async function runStep(pane: Pane, conversation: string, tab: string, step: Step, end: number, run: Run): Promise<void> {
  if (step.kind === 'assert') {
    if ((await onPage(pane, conversation, tab, step.text, run)) === step.absent) throw new Error(step.absent ? 'that text is still on the page' : 'that text is not on the page');
    return;
  }
  if (step.kind !== 'wait') return void (await actPage(pane, conversation, tab, step.request, run.stop, run.taken));
  const { clock } = pane.home;
  const until = Math.min(clock.steady() + step.seconds * 1000, end);
  if (step.text === null) return sleep(clock, until - clock.steady(), run.stop);
  while (!(await onPage(pane, conversation, tab, step.text, run))) {
    if (clock.steady() >= until) throw new Error('that text did not appear in time');
    await sleep(clock, 250, run.stop);
  }
}

/** Whether `text` is on the page now, as a person reads it, on this conversation's own tab and while the flow has the pane. */
async function onPage(pane: Pane, conversation: string, tab: string, text: string, run: Run): Promise<boolean> {
  if (!holds(pane, conversation, tab)) throw new Error("the page open in Faber's browser is not this conversation's; open yours again with its address");
  return hasText(pane, text, run);
}

/** Which pane the agent's call on tab `tab` goes to: the one that holds it; else the first pane, unless that one holds another
 * tab of the same conversation, which is the person's and stays as it is: the pane behind takes the agent's then. While
 * extension developer mode is on, or the first pane is still a developer one, every call goes to the pane behind, alone
 * (R616): the agent never browses where the person's extensions run. */
function agentPane(main: Pane, conversation: string, tab: string, front: string | null): Pane {
  const { behind, era } = main;
  if (!behind) return main;
  const alone = main.home.settings().extensionDevMode || isDeveloper(main);
  if (!alone && !goesBehind(main, conversation, tab, front)) return main;
  // Bound to this era of the first pane and this conversation: a pane behind bound to another goes first.
  if (behind.bound?.era !== era || behind.bound.conversation !== conversation || behind.alone !== alone) {
    close(behind);
    behind.bound = { era, conversation };
    behind.alone = alone;
  }
  return behind;
}

async function send(main: Pane, conversation: string, tab: string, request: Request, stop?: AbortSignal): Promise<Page> {
  const tabs: SiteTabs | null = await main.home.tabs(conversation);
  const pane = agentPane(main, conversation, tab, tabs?.front ?? null);
  if (!opens(request)) stillAlive(pane, conversation, tab);
  // A page the agent left in a tab no pane holds now loads again from the tab's record first.
  if (!opens(request) && !holds(pane, conversation, tab)) {
    const url = tabs ? getTab(tabs, tab)?.url : undefined;
    if (!url) throw new Error('no page of yours is open; open one with its address first');
    await actPage(pane, conversation, tab, { kind: 'open', url }, stop, pane.taken);
  }
  return request.kind === 'steps' ? flow(pane, conversation, tab, request.steps, stop) : actPage(pane, conversation, tab, request, stop, null);
}

/** The agent's call on its own tab. The screen hears that the agent works there, and that it stopped, however it ends. */
async function act(main: Pane, conversation: string, tab: string, request: Request, stop?: AbortSignal): Promise<Page> {
  if (request.kind === 'app') return appControl(main, conversation, request.input);
  const busy = (on: boolean) => main.home.tell('faber:site-busy', { conversation, tab, busy: on });
  busy(true);
  try {
    // A flow that moved midway is not run again from its first step.
    for (let left = request.kind === 'steps' ? 1 : SENDS; ; left--) {
      try {
        return await send(main, conversation, tab, request, stop);
      } catch (error) {
        if (left <= 1 || (error as Error).message !== MOVED) throw error;
      }
    }
  } finally {
    busy(false);
  }
}

/** The conversation's own view of the app itself. */
async function appControl(main: Pane, conversation: string, input: Record<string, unknown>): Promise<Page> {
  const { title, text, picture } = await main.home.shell('paneAppControl', { conversation, input });
  return {
    ...emptyPage(),
    url: `app:${textAt(input, 'app') ?? ''}`,
    title,
    text,
    picture: picture === null ? null : Buffer.from(picture, 'base64'),
  };
}

/** Whether `address` is a page of the same local app as `url`. */
const sameApp = (address: string | null, url: URL): boolean => address !== null && localAppUrl(address)?.origin === url.origin;

/** One picture of a local app, in a parked view and a profile of its own, opened and closed for it. */
const captureLocal = (main: Pane, address: string, stop?: AbortSignal): Promise<Uint8Array | null> =>
  main.capturing.run(async () => {
    const url = localAppUrl(address);
    const { home } = main;
    const blockedHosts = [...home.settings().blockedHosts];
    if (!url || checkBlockedUrl(url.href, blockedHosts) !== null) return null;
    const pane = makePane({ home, view: 'capture', idle: 0, behind: null, openings: main.openings, memos: new Map() });
    pane.open = true;
    pane.made = pane.openings.last += 1;
    try {
      await within(home.clock, LOAD, home.shell('paneOpen', { view: 'capture', opening: pane.made, profile: newProfile() }), stop);
      if ((await within(home.clock, LOAD, home.shell('paneLoadCapture', { url: url.href, blockedHosts }), stop)) === LATE) return null;
      // A page that could not load shows the browser's own error page: no picture of that.
      const frame = field(await call(pane, 'Page.getFrameTree', {}, stop), 'frameTree', 'frame');
      if (field(frame, 'unreachableUrl') !== undefined || !sameApp(textAt(frame, 'url'), url)) return null;
      const { page, href } = await read(pane, null, { taken: 0, ...(stop ? { stop } : {}) }, false);
      return sameApp(href, url) ? page.picture : null;
    } catch {
      return null;
    } finally {
      close(pane);
    }
  }, stop).catch(() => null);

/** What the agent does in the pane, as the engine calls it (`Browser` of src/core/browser.ts), with a way to give a call up:
 * one that was changing the page closes the pane, so nothing still running there meets the person's hands. */
export interface PaneBrowser {
  act(conversation: string, tab: string, request: Request, stop?: AbortSignal): Promise<Page>;
  projectEdited(conversation: string): void;
  clearLiveReload(conversation: string): void;
  captureLocal(url: string, stop?: AbortSignal): Promise<Uint8Array | null>;
}

export const paneBrowser = (main: Pane): PaneBrowser => ({
  act: (conversation, tab, request, stop) => act(main, conversation, tab, request, stop),
  projectEdited: (conversation) => liveReload(main, conversation),
  clearLiveReload: (conversation) => void main.reloads.delete(conversation),
  captureLocal: (url, stop) => captureLocal(main, url, stop),
});
