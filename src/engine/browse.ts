// Faber's browser as an agent's tool: the call is checked, the pane does it in the agent's own tab, its pictures go to the
// conversation's attachments (never the project's folder), and the agent reads the page's text, marked as the site's words.
import type { Browser, CallAnswerer, Services } from '../contract/ports.ts';
import type { Permissions } from '../contract/driver.ts';
import { checkBlockedUrl, checkedRequest, isPictureCall, lookPictures, opens, type Page, type Request, resultText } from '../core/browser.ts';
import { mask } from '../core/browser/mask.ts';
import { type Kind, kindOf, screensOf, sizesOf } from '../core/screens.ts';
import type { PaneBrowser } from '../host/pane/agent.ts';
import { Fail } from '../shared/failure.ts';
import type { Area } from '../shared/model.ts';
import { activePart, type NewPicture, type Pictures } from './browser/pictures.ts';
import type { Tabs } from './browser/tabs.ts';

/** The longest a page may take to open; the agent and its turn wait for it all that time. */
const OPEN = 45_000;
/** A whole flow of steps: the pane stops it at 120 seconds and answers; this is only the engine's last word. */
const FLOW = 135_000;

type Answer = Awaited<ReturnType<Browser['act']>>;
const said = (text: string): Answer => ({ ok: false, text, pictures: [] });
const notDone = (why: string): Answer => said(`Faber's browser did not do it: ${why}.`);
const NOT_HERE = said("Faber's browser is not available here.");
const ONLY_FULL = said("Faber's browser is available only in project conversations with full access.");
const NO_PAGE = notDone('no page of yours is open; open one with its address first');

/** The modes that ask have no card for a page yet. Codex keeps the tool across modes, so each call is checked too. */
const offered = (area: Area, permissions: Permissions): boolean => area === 'project' && permissions === 'dontAsk';

/** A picture for each size, then the call's own: the one asked for, the page, or the first size of a check at several. */
const picturesOf = (call: string, { shot, picture, looks }: Page): NewPicture[] => {
  if (!isPictureCall(call)) return [];
  const some = (bytes: Uint8Array | null): bytes is Uint8Array => bytes !== null && bytes.length > 0;
  const sizes = looks.flatMap((look, n) => (some(look.picture) ? [{ id: `${call}-s${n + 1}`, bytes: look.picture }] : []));
  const main = [shot ?? picture, sizes[0]?.bytes ?? null].find(some);
  return main ? [...sizes, { id: call, bytes: main }] : sizes;
};

export interface Browse {
  readonly act: Browser['act'];
  readonly call: CallAnswerer;
}
export const browsing = (s: Services, act: PaneBrowser['act'], tabs: Pick<Tabs, 'agent'>, pictures: Pick<Pictures, 'publish'>): Browse => {
  /** Whether the session that asked is still the conversation's own and nobody stopped it. */
  const accepts = (id: string, sid: number): boolean => {
    const c = s.conversations.get(id);
    return c !== undefined && !c.stopped && s.sessions.live(id)?.sid === sid;
  };

  /** The pane does it, or it is given up after its time. */
  const within = async (id: string, tab: string, request: Request): Promise<Page | 'late'> => {
    const stop = new AbortController();
    const late = Promise.withResolvers<'late'>();
    const cancel = s.clock.after(request.kind === 'steps' ? FLOW : OPEN, () => late.resolve('late'));
    try {
      return await Promise.race([act(id, tab, request, stop.signal), late.promise]);
    } finally {
      cancel();
      stop.abort();
    }
  };
  /** A check at the sizes that matter, with none named: the ones of where the project runs, from its own files. */
  const sized = async (id: string, request: Request): Promise<{ request: Request; picked: Kind | null }> => {
    if (request.kind !== 'sizes' || request.sizes.length > 0) return { request, picked: null };
    const picked = await s.conversations.folder(id).then(kindOf).catch((): Kind => 'web');
    return { request: { kind: 'sizes', sizes: sizesOf(screensOf(picked)) }, picked };
  };

  /** Null: nobody is there to hear the answer any more. */
  const browse = async (id: string, sid: number, call: string, input: unknown): Promise<Answer | null> => {
    const live = s.sessions.live(id);
    const c = s.conversations.get(id);
    if (live?.sid !== sid || !c) return null;
    if (!offered(c.area, live.permissions)) return ONLY_FULL;
    const checked = checkedRequest(input);
    if (!checked.ok) return notDone(checked.why);
    if (checked.request.kind === 'open') {
      const blocked = checkBlockedUrl(checked.request.url, s.store.settings.now().blockedHosts ?? []);
      if (blocked !== null) return said(blocked);
    }
    // The part the call started on: the plan may move on while the page loads.
    const part = activePart(c);
    // The agent acts only in its own tab: a new page opens there, and every other action needs the page it opened.
    const tab = checked.request.kind === 'app' ? '' : await tabs.agent(id, opens(checked.request));
    if (tab === null) return NO_PAGE;
    const { request, picked } = await sized(id, checked.request);
    try {
      const page = await within(id, tab, request);
      if (!accepts(id, sid)) return null;
      if (page === 'late') return said(`The page took longer than ${(request.kind === 'steps' ? FLOW : OPEN) / 1000} seconds; it stays in Faber's browser, without its text.`);
      page.picked = picked;
      await pictures.publish(id, call, part, picturesOf(call, page));
      return { ok: true, text: resultText(page), pictures: lookPictures(page) };
    } catch (e) {
      if (!accepts(id, sid)) return null;
      if (e instanceof Fail && e.key === 'error.host.noWindow') return NOT_HERE;
      // The reason may repeat what the page said.
      return said(mask(notDone(e instanceof Fail ? e.key : e instanceof Error ? e.message : 'it failed').text));
    }
  };

  return {
    async act(id, input) {
      const live = s.sessions.live(id);
      return (live && (await browse(id, live.sid, s.newId(), input))) ?? NOT_HERE;
    },
    async call({ conversation, sid }, { id, input }, answer) {
      const done = await browse(conversation, sid, id, input);
      if (done && s.sessions.live(conversation)?.sid === sid) answer(done.ok, done.text, done.pictures);
    },
  };
};
