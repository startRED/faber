// The pane's rules against a fake main process: no window, no process, no network. The fake keeps the contract of `PaneCalls`
// (a view opens once, a call on a closed view fails) and plays a page: it reports a load when asked for one and answers the
// DevTools calls the pane makes. Time moves only while a test waits.
import type { ScreenEventName } from '../../../src/contract/events.ts';
import type { PaneNews, PaneView } from '../../../src/contract/pane.ts';
import type { Shell } from '../../../src/contract/ports.ts';
import { paneBrowser } from '../../../src/host/pane/agent.ts';
import { field, textAt } from '../../../src/host/pane/fields.ts';
import type { FirefoxCookie, Profile, Site } from '../../../src/host/pane/firefox.ts';
import { heard } from '../../../src/host/pane/lifecycle.ts';
import { checkBlockedUrl, type Page, type Request } from '../../../src/core/browser.ts';
import { createPane, type Home, type Pane, type TabStep } from '../../../src/host/pane/state.ts';
import { testClock } from '../../../src/lib/clock.ts';
import type { BrowserExtension, SiteTabs } from '../../../src/shared/model.ts';

export const A = 'https://example.org/a';
export const B = 'https://example.org/b';

export interface World {
  pane: Pane;
  /** What the views were told, one line each: `open main <profile>`, `place main parked`, `load main <url>`. */
  log: string[];
  calls: { view: PaneView; method: string; params: Record<string, unknown> }[];
  told: [ScreenEventName, unknown][];
  urls: Map<PaneView, string>;
  tabs: Map<string, SiteTabs>;
  seen: [string, string | null, string, string | null][];
  livePictures: { conversation: string; part: string | null; picture: string }[];
  settings: { blockedHosts: string[]; extensionDevMode: boolean; extensionReload: boolean; browserExtensions: BrowserExtension[] };
  /** What the page does wrong, or answers, while a test says so. */
  page: { hang?: string; stay?: boolean; dropped?: boolean; failLoad?: boolean; followReload?: boolean; pick?: unknown; failClear?: boolean };
  /** The methods Faber answers itself, by name. */
  own: Record<string, (params: Record<string, unknown>) => unknown>;
  callsOf(method: string): Record<string, unknown>[];
  logged(start: string): number;
  profiles(view: PaneView): string[];
  news(what: PaneNews['what'], view?: PaneView): void;
  /** Runs `work` to its end, moving time in small steps while it waits. */
  wait<T>(work: Promise<T>): Promise<T>;
  pass(ms: number): Promise<void>;
  agent(conversation: string, tab: string, request: Request, stop?: AbortSignal): Promise<Page>;
  open(conversation: string, tab: string, url: string): Promise<Page>;
}

export const settled = (): Promise<void> => new Promise((resolve) => void setImmediate(resolve));

export function makeWorld(dataDir = 'F:\\nowhere'): World {
  const clock = testClock(1_000_000);
  const open = new Map<PaneView, number>();
  const world = {
    log: [], calls: [], told: [], urls: new Map(), tabs: new Map(), seen: [], livePictures: [], page: {}, own: {},
    settings: { blockedHosts: [], extensionDevMode: false, extensionReload: true, browserExtensions: [] },
  } as unknown as World;

  const report = (view: PaneView, what: PaneNews['what']) => heard(world.pane, { view, opening: open.get(view) ?? -1, what });
  const loaded = (view: PaneView, url: string) => {
    report(view, { kind: 'started', url });
    report(view, { kind: 'finished', url });
  };
  const isOpen = (view: PaneView) => {
    if (!open.has(view)) throw new Error('not open');
  };
  const shell: Record<string, (args: never) => unknown> = {
    paneBlockedHosts: () => {},
    paneOpen({ view, opening, profile }: { view: PaneView; opening: number; profile: { name?: string; folder?: string } }) {
      if (open.has(view)) throw new Error('already open');
      open.set(view, opening);
      world.log.push(`open ${view} ${profile.name ?? profile.folder}`);
    },
    paneClose({ view }: { view: PaneView }) {
      if (open.delete(view)) world.log.push(`close ${view}`);
    },
    panePlace({ view, place }: { view: PaneView; place: 'parked' | { x: number; y: number; width: number; height: number } }) {
      isOpen(view);
      world.log.push(place === 'parked' ? `place ${view} parked` : `place ${view} ${place.x} ${place.y} ${place.width} ${place.height}`);
    },
    paneLoad({ view, url }: { view: PaneView; url: string }) {
      isOpen(view);
      if (world.page.failLoad) throw new Error('no network');
      world.log.push(`load ${view} ${url}`);
      if (world.page.stay) return report(view, { kind: 'stayed', url: world.urls.get(view)! });
      if (world.page.dropped) return report(view, { kind: 'failed', url: world.urls.get(view) ?? 'about:blank' });
      world.urls.set(view, url);
      loaded(view, url);
    },
    paneLoadCapture({ url, blockedHosts }: { url: string; blockedHosts: string[] }) {
      world.log.push(`capture blocked hosts: ${blockedHosts.join(', ')}`);
      return shell.paneLoad!({ view: 'capture', url } as never);
    },
    paneClear({ view }: { view: PaneView }) {
      world.log.push(`clear ${view}`);
      if (world.page.failClear) throw new Error('not cleared');
    },
    async paneCall({ view, method, params }: { view: PaneView; method: string; params: Record<string, unknown> }) {
      const own = world.own[method];
      if (!own) isOpen(view);
      const answer = own ? own(params) : answerOf(world, view, method, params);
      world.calls.push({ view, method, params });
      if (method === 'Page.reload' && world.page.followReload) loaded(view, world.urls.get(view)!);
      if (world.page.hang === method) await new Promise(() => {});
      return answer;
    },
  };

  const home: Home = {
    clock,
    dataDir,
    // As over the real channel: called at once, in order, and answered later.
    shell: ((name: string, args: never) => {
      try {
        return Promise.resolve(shell[name]!(args));
      } catch (error) {
        return Promise.reject(error as Error);
      }
    }) as Shell,
    settings: () => world.settings,
    async keepExtensions(list) {
      world.settings.browserExtensions = list;
    },
    async tabs(conversation) {
      return structuredClone(world.tabs.get(conversation)) ?? null;
    },
    async tab(conversation, step) {
      const tabs = world.tabs.get(conversation) ?? { tabs: [] };
      const [next, tab] = stepped(tabs, step);
      world.tabs.set(conversation, next);
      return { tabs: structuredClone(next), tab };
    },
    async seen(conversation, tab, url, title) {
      world.seen.push([conversation, tab, url, title]);
      const kept = world.tabs.get(conversation)?.tabs.find((t) => t.id === tab);
      if (!kept || (kept.url === url && title === null)) return false;
      Object.assign(kept, { url, ...(title ? { title } : {}) });
      return true;
    },
    tell: (name, payload) => void world.told.push([name, payload]),
    livePicturePart: async () => ({ part: 'current-part' }),
    async keepLivePicture(conversation, part, jpeg) {
      world.livePictures.push({ conversation, part, picture: Buffer.from(jpeg).toString() });
      return true;
    },
    log: () => {},
    firefox: {
      profiles: async () => [{ id: 'firefox/a', name: 'Default', lastUsed: true } as Profile],
      sites: async () => [
        { name: 'example.com', cookies: 1, kind: null, hosts: ['.example.com'] },
        { name: 'other.org', cookies: 1, kind: 'money', hosts: ['other.org'] },
      ] satisfies Site[],
      cookies: async (_, hosts) => hosts.map((host): FirefoxCookie => ({ name: 'sid', value: 'secret', host, path: '/', secure: true, httpOnly: true, sameSite: null, expires: 2e9 })),
    },
  };

  world.pane = createPane(home);
  const browser = paneBrowser(world.pane);
  world.callsOf = (method) => world.calls.filter((c) => c.method === method).map((c) => c.params);
  world.logged = (start) => world.log.filter((line) => line.startsWith(start)).length;
  world.profiles = (view) => world.log.filter((line) => line.startsWith(`open ${view} `)).map((line) => line.split(' ')[2]!);
  world.news = (what, view = 'main') => report(view, what);
  world.wait = async (work) => {
    let over = false;
    void work.then(() => (over = true), () => (over = true));
    for (let turn = 0; !over; turn++) {
      if (turn > 200_000) throw new Error('the work never ended');
      await settled();
      if (!over) clock.tick(20);
    }
    return work;
  };
  world.pass = async (ms) => {
    for (let left = ms; left > 0; left -= 100) {
      await settled();
      clock.tick(Math.min(left, 100));
    }
    await settled();
  };
  world.agent = (conversation, tab, request, stop) => browser.act(conversation, tab, request, stop);
  world.open = (conversation, tab, url) => world.wait(world.agent(conversation, tab, { kind: 'open', url }));
  return world;
}

/** Enough of the engine's tabs for the pane: new, show, bring, close and clear. */
export function stepped(old: SiteTabs, step: TabStep): [SiteTabs, string | null] {
  const id = `t${old.tabs.length + 1}`;
  switch (step.kind) {
    case 'new':
      return [{ ...old, tabs: [...old.tabs, { id, url: '' }], front: id }, id];
    case 'show': {
      const known = old.tabs.find((tab) => tab.url === step.url);
      return known ? [{ ...old, front: known.id }, known.id] : [{ ...old, tabs: [...old.tabs, { id, url: step.url }], front: id }, id];
    }
    case 'bring':
      return [{ ...old, front: step.tab }, step.tab];
    case 'close': {
      const tabs = old.tabs.filter((tab) => tab.id !== step.tab);
      const front = tabs.at(-1)?.id;
      return [{ tabs, ...(front ? { front } : {}) }, step.tab];
    }
    case 'clear':
      return [{ tabs: [] }, null];
    default:
      return [old, null];
  }
}

const isLoadable = (url: string) => checkBlockedUrl(url, []) === null;

function answerOf(world: World, view: PaneView, method: string, params: Record<string, unknown>): unknown {
  const url = world.urls.get(view) ?? 'about:blank';
  switch (method) {
    case 'Faber.leave':
      return !world.page.stay;
    case 'Page.getFrameTree':
      return { frameTree: { frame: { id: 'frame', url: isLoadable(url) ? url : '' } } };
    case 'Page.createIsolatedWorld':
      return { executionContextId: 7 };
    case 'Page.captureScreenshot':
      return { data: Buffer.from('jpeg').toString('base64') };
    case 'Page.getNavigationHistory':
      return {
        currentIndex: 1,
        entries: [{ id: 10, url: 'https://example.org/before', title: 'Before' }, { id: 11, url, title: 'Fake page' }, { id: 12, url: 'https://example.org/after', title: 'After' }],
      };
    case 'Page.addScriptToEvaluateOnNewDocument':
      return { identifier: `script${world.callsOf(method).length}` };
    case 'Runtime.evaluate':
      return { result: { value: evaluated(world, url, textAt(params, 'expression') ?? '') } };
    default:
      return {};
  }
}

function evaluated(world: World, url: string, expression: string): unknown {
  const asks = (part: object) => expression.includes(JSON.stringify(part).slice(1, -1));
  if (expression.trimEnd().endsWith("({ kind: 'settle' })")) return { changed: false, turn: '' };
  if (expression.endsWith('.turn || String(location.href)') || expression === 'String(location.href)') return url;
  if (asks({ kind: 'at' }) && asks({ x: 13 })) return { ok: false, why: 'control', seen: ['Buy now'] };
  if (asks({ kind: 'has' }) && asks({ text: 'never' })) return { ok: false };
  if (asks({ kind: 'click' }) && asks({ target: 'Pay now' })) return { ok: false, turn: 'a payment' };
  if (expression.includes("kind: 'fits'")) return { wider: 0, cut: [], x: 0, y: 0 };
  if (asks({ kind: 'pick' })) return field(world, 'page', 'pick') ?? null;
  if (expression.includes('href: String(location.href)')) return { turn: '', href: url, url, title: 'Fake page', text: 'Hello', memo: { next: 3 }, x: 0, y: 0 };
  return { ok: true };
}
