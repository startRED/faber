// Follows edits in the visible local tab. Nothing here makes or opens a view.
import { Clock, local } from '../../core/browser/live.ts';
import { field, numberAt, textAt } from './fields.ts';
import { checkNavigation, lookCall } from './lifecycle.ts';
import { actFunction, LOAD } from './rules.ts';
import type { Pane } from './state.ts';
import { sleep } from './wait.ts';

/** The visible local page of `conversation` in the pane, as a word that changes when it is another; null when it has none. */
const liveTab = (pane: Pane, conversation: string): string | null =>
  pane.open && pane.owner === conversation && pane.tab !== null && pane.url !== null && local(pane.url) ? JSON.stringify([pane.tab, pane.url, pane.made]) : null;

/** An edit landed in a project copy of `conversation`: its page reloads once the edits pause, while the person sees it. */
export function liveReload(pane: Pane, conversation: string): void {
  let clock = pane.reloads.get(conversation);
  if (!clock) pane.reloads.set(conversation, (clock = new Clock()));
  clock.edited(pane.home.clock.steady(), true);
  resumeLiveReload(pane);
}

export function resumeLiveReload(pane: Pane): void {
  const { owner } = pane;
  const clock = owner === null ? undefined : pane.reloads.get(owner);
  if (owner !== null && clock && liveTab(pane, owner) !== null && clock.start(pane.shown)) {
    void afterEdits(pane, owner, clock).catch(() => pane.home.log('the live page was not reloaded'));
  }
}

async function afterEdits(pane: Pane, owner: string, clock: Clock<true>): Promise<void> {
  const time = pane.home.clock;
  for (;;) {
    const deadline = clock.deadline();
    if (deadline === null) return;
    await sleep(time, Math.max(deadline - time.steady(), 0));
    const release = await pane.opening.hold();
    try {
      const tab = liveTab(pane, owner);
      if (!pane.shown || tab === null || pane.reloads.get(owner) !== clock) return clock.pause();
      if (clock.takeReady(time.steady())) return await reload(pane, owner, tab, clock, release);
    } finally {
      release();
    }
  }
}

async function reload(pane: Pane, owner: string, tab: string, clock: Clock<true>, release: () => void): Promise<void> {
  const time = pane.home.clock;
  const { made, url } = pane;
  if (url === null) return;
  try {
    checkNavigation(pane, url);
  } catch {
    return;
  }
  const part = await pane.home.livePicturePart(owner);
  if (!part || clock.newerEdit()) return;
  const before = pane.loads.value.started;
  const box = pane.boxes.visible();
  const still = () => pane.reloads.get(owner) === clock && liveTab(pane, owner) === tab;
  if (!still()) return;
  if (!pane.shown) return clock.edited(time.steady(), true);
  clock.reloaded(time.steady());
  const loaded = await lookCall(pane, made, 'Page.reload', { live: true }).then(() => true, () => false);
  // The page's own load is not a navigation of anyone's: the pane is free from here.
  release();
  if (!loaded || !(await pane.loads.until(time, ({ finished }) => finished > before, LOAD))) return;
  const same = () => {
    const { started, finished } = pane.loads.value;
    return started === before + 1 && finished === before + 1 && pane.shown && pane.boxes.visible() === box && still();
  };
  if (!same()) return;
  // Let the last reload supply a picture when a burst ends inside the capture interval.
  await sleep(time, clock.captureAt(time.steady() + 600) - time.steady());
  if (!same()) return;
  const picture = await capture(pane, made, url, same).catch(() => null);
  if (picture && same() && (await pane.home.keepLivePicture(owner, part.part, picture))) clock.captured(time.steady());
}

/** A picture of the page as the person sees it, none when it asks for something of theirs or changed while it was taken. */
async function capture(pane: Pane, made: number, url: string, same: () => boolean): Promise<Uint8Array | null> {
  const ask = (method: string, params: object) => lookCall(pane, made, method, params);
  const frameId = textAt(await ask('Page.getFrameTree', {}), 'frameTree', 'frame', 'id');
  const contextId = numberAt(await ask('Page.createIsolatedWorld', { frameId, worldName: 'faber' }), 'executionContextId');
  const evaluate = async (expression: string) => field(await ask('Runtime.evaluate', { expression, contextId, returnByValue: true }), 'result', 'value');
  const act = actFunction();
  const at = await evaluate(`(${act})({ kind: 'read', watch: true, max: 1 }).turn || String(location.href)`);
  const data = at === url && same() ? textAt(await ask('Page.captureScreenshot', { format: 'jpeg', quality: 60 }).catch(() => null), 'data') : null;
  const end = await evaluate(`(${act})({ kind: 'settle' })`);
  if (data === null || field(end, 'turn') !== '' || field(end, 'changed') !== false) return null;
  return Buffer.from(data, 'base64');
}
