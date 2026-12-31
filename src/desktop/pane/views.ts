// The browser pane's views (`PaneCalls` of src/contract/pane.ts): this process opens, places, loads and asks, and reports
// what the views tell. A view is a page of the main window with no preload and no Node, sandboxed, that opens no window,
// starts no download and goes nowhere the engine's last list of blocked hosts refuses.
import { type AuthenticationResponseDetails, type AuthInfo, type BrowserWindow, type Certificate, clipboard, screen, type WebContents, WebContentsView } from 'electron';
import { randomUUID } from 'node:crypto';
import { PARKED, type PaneCalls, type PaneNews, type PanePlace, type PaneView } from '../../contract/pane.ts';
import { field, textAt } from '../../host/pane/fields.ts';
import { worth } from '../../host/pane/page_errors.ts';
import { localAppUrl } from '../../core/browser.ts';
import type { Lot } from './lot.ts';
import { allowedUrl, CALL, LOAD } from '../../host/pane/rules.ts';
import { LATE, within } from '../../host/pane/wait.ts';
import { systemClock } from '../../lib/clock.ts';
import { neverBar } from '../bar.ts';
import type { HandlersOf } from '../link.ts';
import { mayCall, mayCapture, mayNavigate, refusedLine, siteKey, whole } from './policy.ts';
import { createProfiles, type Held } from './profiles.ts';
import { type FindBar, openCard, type Question } from './card.ts';
import { createFind, type Find } from './find.ts';
import { began } from './load.ts';
import { type MenuItem, menuOf } from './menu.ts';
import { openMessages, PROMPT } from './messages.ts';
import {
  asksPerson, certificateQuestion, isDark, permissionQuestion, pickedCertificate, privateQuestion, type Box, signInQuestion, siteName, wordsIn,
} from './question-rules.ts';
import { createPatience, createQuestions, SOON } from './questions.ts';
import { BINDING, keyIn, LISTENER, type PageKey, WORLD } from './shortcuts.ts';
import { mayPass } from './trust.ts';
import { tellUnreachable } from './unreachable.ts';

export type ViewsHost = {
  window: () => BrowserWindow | null;
  dataDir: string;
  /** The window's own colour and the person's language, for what Faber asks over a page. */
  frame: () => string;
  language: () => string;
  news: (news: PaneNews) => void;
  /** The conversation's own view of the app. */
  appControl: HandlersOf<PaneCalls>['paneAppControl'];
  lot: Lot;
  /** Shows a menu where the mouse is. */
  menu: (items: MenuItem[]) => void;
  /** Asks at once, holding everything: a page that is left has no later answer. An explicit tab close may have lost focus. */
  leave: (words: { title: string; text: string; go: string; stay: string }) => boolean;
  /** The person has the window in front of them. */
  attended: () => boolean;
  /** A hidden test run: a view says where it really is (`Faber.testProbe`), and its page dies when asked (`Faber.testCrash`). */
  testing: boolean;
};

type What = PaneNews['what'];
type Entry = {
  name: PaneView;
  opening: number;
  held: Held;
  view: WebContentsView;
  contents: WebContents;
  /** Never true again once it closes: from then on it reports nothing and answers no call. */
  open: boolean;
  /** A page started and has not finished, as far as the engine was told. */
  loading: string | null;
  /** Counts the loads asked for, and the times the page started to go somewhere or asked whether it may. */
  loads: number;
  stirs: number;
  leaving?: (leave: boolean) => void;
  requested?: boolean;
  confirmed?: boolean;
  live?: 'waiting' | 'reloading';
  missedCertificate?: string;
  /** The bar that looks for words; the person's view only. */
  find: Find | null;
};
/** What the capture view may load: set once its one address is known. */
type Capture = { origin: string | null; blockedHosts: string[] };

export interface Views {
  handlers: HandlersOf<PaneCalls>;
  /** A server asks who the person is: they pick a certificate, or none goes. Null for every page they do not see. */
  certificate(from: WebContents, address: string, list: readonly Certificate[]): Promise<Certificate | null>;
  /** A server or a proxy wants a user name and a password. */
  signIn(from: WebContents, details: AuthenticationResponseDetails, auth: AuthInfo): Promise<{ user: string; password: string } | null>;
  /** Whether the person goes on past a certificate this computer does not trust. */
  passes(from: WebContents, address: string, error: string, certificate: Certificate, mainFrame: boolean): Promise<boolean>;
  /** The window went: every view went with it. */
  windowClosed(): void;
}

export function createViews(host: ViewsHost): Views {
  const views = new Map<PaneView, Entry>();
  const leaveProtocols = new WeakSet<Electron.Protocol>();
  /** Counts the opens and closes of a view, so an open a close overtook never makes its view. */
  const turns: Record<PaneView, number> = { main: 0, behind: 0, capture: 0 };
  let blockedHosts: readonly string[] = [];
  let capture: Capture = { origin: null, blockedHosts: [] };

  const draw = async (over: Box, drawn: { question: Question } | { find: FindBar }) => {
    const window = host.window();
    if (!window) throw new Error('the browser closed');
    const back = host.frame();
    return openCard(window, over, { dark: isDark(back), back, language: host.language() }, drawn);
  };
  const pageAgain = () => {
    const page = views.get('main')?.contents;
    if (page && !page.isDestroyed() && host.window()?.isFocused()) page.focus();
  };
  const questions = createQuestions(draw, pageAgain);
  const patience = createPatience(questions);
  const words = () => wordsIn(host.language());

  const entryOf = (contents: WebContents) => [...views.values()].find((entry) => entry.contents === contents);
  const mayGo = (url: string) => mayNavigate(url, blockedHosts);
  const profiles = createProfiles(host.dataDir, mayGo, (contents, url) => {
    const entry = entryOf(contents);
    if (entry) tell(entry, { kind: 'saw', line: refusedLine('a download', url) });
  }, {
    async ask(from, permission, address) {
      const entry = entryOf(from);
      if (entry?.name !== 'main') return false;
      if (permission === 'fullscreen') return !host.lot.holds(entry.view);
      if (!asksPerson(permission)) return false;
      const known = entry.held.trust.answer(address, permission);
      if (known !== undefined) return known;
      const said = await patience.ask(permissionQuestion(words(), siteName(address, words()), permission));
      // Closing the question is a no for now, not for good.
      if (said?.id) entry.held.trust.decide(address, permission, said.id === 'allow');
      return said?.id === 'allow';
    },
    has(from, permission, address) {
      const entry = from ? entryOf(from) : undefined;
      if (entry?.name !== 'main') return false;
      return permission === 'fullscreen' || entry.held.trust.answer(address, permission) === true;
    },
  });

  function tell(entry: Entry, what: What): void {
    if (entry.open && entry.name !== 'capture') host.news({ view: entry.name, opening: entry.opening, what });
  }

  function need(name: PaneView): Entry {
    const entry = views.get(name);
    if (!entry?.open) throw new Error('the browser is not open');
    return entry;
  }

  function close(name: PaneView): void {
    turns[name] += 1;
    const entry = views.get(name);
    if (!entry) return;
    views.delete(name);
    entry.open = false;
    entry.leaving?.(false);
    if (name === 'main') questions.place(null);
    entry.find?.close();
    const { contents, view, held } = entry;
    const window = host.window();
    const gone = contents.isDestroyed() ? Promise.resolve() : new Promise<void>((done) => contents.once('destroyed', done));
    if (!contents.isDestroyed()) {
      const focused = contents.isFocused();
      if (contents.debugger.isAttached()) contents.debugger.detach();
      host.lot.leave(view);
      if (window && !window.isDestroyed()) {
        window.contentView.removeChildView(view);
        // The keys go back to the screen, never to nothing.
        if (focused) window.webContents.focus();
      }
      contents.close();
    }
    profiles.leave(held, gone);
  }

  /** The view died or lost its page: the engine hears it once. */
  function gone(entry: Entry, crashed = false): void {
    if (!entry.open) return;
    tell(entry, { kind: 'gone', ...(crashed && { crashed }) });
    if (views.get(entry.name) === entry) close(entry.name);
  }

  async function open(name: PaneView, opening: number, profile: Parameters<typeof profiles.take>[0]): Promise<void> {
    close(name);
    const mine = turns[name];
    if (name === 'capture') capture = { origin: null, blockedHosts: [] };
    const overtaken = () => turns[name] !== mine || !host.window() || host.window()?.isDestroyed() === true;
    const held = await profiles.take(profile, name === 'capture' ? capture.blockedHosts : null);
    const window = host.window();
    if (overtaken() || !window) {
      profiles.leave(held, Promise.resolve());
      throw new Error('the browser closed');
    }
    const view = new WebContentsView({
      webPreferences: {
        session: held.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        // Parked where nobody sees it (`lot.ts`), a page keeps drawing so its pictures stay fresh. In Faber's window it rests
        // while that is minimized (`place`).
        backgroundThrottling: false,
        // A question of a page nobody sees would hold it for good.
        disableDialogs: name !== 'main',
        navigateOnDragDrop: false,
        // A film shown whole fills the page's box, as in 2.0, and never the person's screen.
        disableHtmlFullscreenWindowResize: true,
      },
    });
    const entry: Entry = { name, opening, held, view, contents: view.webContents, open: true, loading: null, loads: 0, stirs: 0, find: null };
    if (name === 'main') {
      entry.find = createFind(entry.contents, words, (over, bar) => draw(over, { find: bar }), pageAgain);
      const focused = () => { if (entry.live === 'waiting') liveReload(entry); };
      window.on('focus', focused);
      entry.contents.once('destroyed', () => window.removeListener('focus', focused));
    }
    views.set(name, entry);
    guard(entry);
    neverBar(entry.contents);
    // A page with no colour of its own is white, as in any browser.
    view.setBackgroundColor('#ffffff');
    host.lot.park(view);
    try {
      await prepare(entry);
      if (overtaken()) throw new Error('the browser closed');
    } catch (error) {
      if (views.get(name) === entry) close(name);
      throw error;
    }
  }

  async function prepare(entry: Entry): Promise<void> {
    const { contents, name } = entry;
    // The first page starts the renderer, which the DevTools domains wait for.
    await contents.loadURL('about:blank');
    contents.debugger.attach('1.3');
    contents.debugger.on('message', (_event, method: string, params: unknown) => {
      const key = name === 'main' ? keyIn(method, params) : null;
      if (key) return pressed(key);
      const kept = worth(method, params);
      if (kept) tell(entry, { kind: 'devtools', method, params: kept });
    });
    contents.debugger.on('detach', () => gone(entry));
    await contents.debugger.sendCommand('Page.enable');
    const atEachPage = (source: string, worldName?: string) => contents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source, ...(worldName ? { worldName } : {}) });
    if (name === 'main') {
      await atEachPage(PROMPT);
      // Without it Chromium forgets the binding at the first page of another site, which has a process of its own.
      await contents.debugger.sendCommand('Runtime.enable');
      await contents.debugger.sendCommand('Runtime.addBinding', { name: BINDING, executionContextName: WORLD });
      await atEachPage(LISTENER, WORLD);
      return;
    }
    // A page nobody sees never opens Windows' own print window.
    await atEachPage('window.print = () => {};');
    await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true });
  }

  function liveReload(entry: Entry): void {
    if (!entry.open || entry.leaving || !mayGo(entry.contents.getURL())) return;
    if (!host.attended() || host.lot.holds(entry.view)) {
      entry.live = 'waiting';
      return;
    }
    entry.live = 'reloading';
    entry.contents.reload();
  }

  function staysOn(entry: Entry): boolean {
    const { name, view, contents, leaving } = entry;
    if (!leaving && entry.live === 'reloading' && (!host.attended() || host.lot.holds(view))) {
      entry.live = 'waiting';
      return true;
    }
    if (name !== 'main' || (host.lot.holds(view) && !leaving)) return false;
    if (!host.attended() && !leaving) return false;
    const word = words();
    return !host.leave({ title: word('leaveTitle'), text: word('leaveText', { site: siteName(contents.getURL(), word) }), go: word('leaveGo'), stay: word('leaveStay') });
  }

  function pressed(key: PageKey): void {
    const entry = views.get('main');
    if (!entry?.open || host.lot.holds(entry.view)) return;
    const { contents, find } = entry;
    if (key === 'print') contents.print();
    else if (key === 'reloadAll') contents.reloadIgnoringCache();
    else if (key === 'find') void find?.open().catch(() => {});
    else find?.step(key === 'findNext');
  }

  function guard(entry: Entry): void {
    const { contents, name } = entry;
    const permits = (url: string, mainFrame: boolean) => {
      if (name !== 'capture') return !mainFrame || mayGo(url);
      return mayCapture(url, capture.blockedHosts) && (!mainFrame || localAppUrl(url)?.origin === capture.origin);
    };
    contents.setWindowOpenHandler(({ url }) => {
      tell(entry, { kind: 'saw', line: refusedLine('a new window', url) });
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('will-prevent-unload', (event) => {
      if (!entry.leaving) entry.stirs += 1;
      if (!entry.open || entry.confirmed || !staysOn(entry)) return event.preventDefault();
      if (entry.leaving) return entry.leaving(false);
      if (entry.live === 'reloading') delete entry.live;
      entry.loading = null;
      tell(entry, { kind: 'stayed', url: contents.getURL() });
    });
    const refuse = (event: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
      if (!permits(event.url, event.isMainFrame)) event.preventDefault();
    };
    contents.on('will-frame-navigate', refuse);
    contents.on('will-redirect', refuse);
    contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
      if (url === entry.held.leaveUrl) return;
      if (isMainFrame && (entry.live === 'waiting' || (!isSameDocument && url !== contents.getURL()))) delete entry.live;
      if (!isMainFrame || isSameDocument) return;
      entry.stirs += 1;
      if (name === 'main') {
        delete entry.missedCertificate;
        questions.drop();
        patience.again();
      }
      entry.find?.close();
      if (entry.leaving && url === 'about:blank') entry.loading = null;
      if (!allowedUrl(url)) return;
      // One the events above do not see (a step back, a reload); its request is refused by the session too.
      if (!permits(url, true)) {
        // Stopping inside this event ends the whole app: Chromium is still at work on the navigation.
        setImmediate(() => void (entry.open && !contents.isDestroyed() && contents.isLoadingMainFrame() && contents.stop()));
        return;
      }
      entry.loading = url;
      tell(entry, { kind: 'started', url });
    });
    contents.on('did-redirect-navigation', ({ url, isMainFrame }) => {
      if (isMainFrame && entry.loading !== null) entry.loading = url;
    });
    contents.on('did-stop-loading', () => {
      if (entry.live === 'reloading' && !contents.isLoading()) delete entry.live;
      if (entry.loading === null || contents.isLoading()) return;
      const now = contents.getURL();
      const url = allowedUrl(now) ? now : entry.loading;
      entry.loading = null;
      tell(entry, { kind: 'finished', url });
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame && allowedUrl(url)) tell(entry, { kind: 'moved', url });
    });
    contents.on('page-title-updated', () => tell(entry, { kind: 'titled' }));
    contents.on('render-process-gone', () => gone(entry, true));
    if (name === 'main') {
      openMessages(contents, questions, words);
      tellUnreachable(contents, words);
      contents.on('context-menu', (_event, on) => {
        if (host.lot.holds(entry.view)) return;
        const { navigationHistory: past } = contents;
        host.menu(menuOf(words(), on, { back: past.canGoBack(), forward: past.canGoForward() }, {
          key: (key) => tell(entry, { kind: 'key', key }),
          find: () => pressed('find'),
          print: () => pressed('print'),
          copyText: (text) => clipboard.writeText(text),
          copyImage: (x, y) => contents.copyImageAt(x, y),
          edit: (what) => contents[what](),
        }));
      });
      contents.on('before-input-event', (event, input) => {
        const key = siteKey(input);
        if (key === null) return;
        event.preventDefault();
        // A held key repeats: Ctrl+W held down closes one tab, not one after another.
        if (!input.isAutoRepeat) tell(entry, { kind: 'key', key });
      });
    }
  }

  /** On the screen's box, over the page of the main window, or away from every eye. */
  function place(entry: Entry, at: PanePlace): void {
    const { name, view, contents, find } = entry;
    const window = host.window();
    if (at === 'parked') {
      if (name === 'main') questions.place(null);
      find?.place(null);
      const focused = contents.isFocused();
      contents.setBackgroundThrottling(false);
      host.lot.park(view);
      if (focused) window?.webContents.focus();
      return;
    }
    if (!window || window.isDestroyed()) throw new Error('the browser closed');
    view.setBounds(whole(at));
    if (host.lot.holds(view)) {
      host.lot.leave(view);
      window.contentView.addChildView(view);
      contents.setBackgroundThrottling(true);
    }
    if (name === 'main') questions.place(whole(at));
    find?.place(whole(at));
    if (entry.missedCertificate) {
      const word = words();
      const site = entry.missedCertificate;
      delete entry.missedCertificate;
      const url = entry.loading ?? contents.getURL();
      if (mayGo(url)) void questions.ask({
        title: word('certificateTitle', { site }), text: word('certificateRetry'), timeout: LOAD,
        buttons: [{ id: 'reopen', label: word('reopen') }, { id: '', label: word('leaveStay'), main: true }],
      }).then((said) => {
        if (said?.id === 'reopen' && entry.open && (entry.loading ?? contents.getURL()) === url && mayGo(url)) tell(entry, { kind: 'reopen', url });
      });
    }
    if (entry.live === 'waiting') liveReload(entry);
  }

  /** Where the view really is, in the screen's own pixels, and unless `quick` what its page and its profile say. */
  async function probe(name: PaneView, params: unknown): Promise<unknown> {
    const { view, contents, held } = need(name);
    const window = host.window();
    if (!window) throw new Error('the browser closed');
    const scale = screen.getDisplayMatching(window.getBounds()).scaleFactor;
    const { x, y, width, height } = host.lot.holds(view) ? PARKED : view.getBounds();
    const pixels = { x: Math.round(x * scale), y: Math.round(y * scale), width: Math.round(width * scale), height: Math.round(height * scale), scale };
    if (field(params, 'quick') === true) return pixels;
    const ask = (method: string, given: object = {}) => contents.debugger.sendCommand(method, given) as Promise<unknown>;
    const page = await ask('Runtime.evaluate', {
      expression: "({url:location.href,title:document.title,text:(document.body?.innerText||'').slice(0,2000),width:innerWidth,height:innerHeight})",
      returnByValue: true,
    });
    return {
      ...pixels,
      url: contents.getURL(),
      page: field(page, 'result', 'value'),
      history: await ask('Page.getNavigationHistory'),
      private: !held.session.isPersistent(),
      hostMinimized: window.isMinimized(),
      ...(field(params, 'capture') === true ? { picture: field(await ask('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }), 'data') } : {}),
    };
  }

  /** The calls that are Faber's own, on no page. */
  async function ownCall(name: PaneView, method: string, params: unknown): Promise<unknown> {
    if (method === 'Faber.extensionForget') return profiles.forgetDeveloper(textAt(params, 'folder') ?? '');
    if (method === 'Faber.testProbe' && host.testing) return probe(name, params);
    if (method === 'Faber.testCrash' && host.testing) return need(name).contents.forcefullyCrashRenderer();
    if (method === 'Faber.leave' && name === 'main') {
      const entry = need(name);
      if (entry.leaving) return false;
      const { promise, resolve } = Promise.withResolvers<boolean>();
      const confirmed = field(params, 'confirmed') === true;
      const { protocol } = entry.held.session;
      const target = confirmed ? 'about:blank' : `faber-leave://check/${randomUUID()}`;
      // Chromium checks beforeunload before requesting the target. A 204 aborts the load without replacing the document.
      if (confirmed) {
        delete entry.live;
        entry.loads += 1;
      } else {
        tell(entry, { kind: 'checkingLeave' });
        // A cancelled load can outlive its caller. Keep the inert handler for the life of the session.
        if (!leaveProtocols.has(protocol)) {
          protocol.handle('faber-leave', (request) => {
            const main = views.get('main');
            if (main && main.held.session.protocol === protocol && main.held.leaveUrl === request.url) main.requested = true;
            return new Response(null, { status: 204 });
          });
          leaveProtocols.add(protocol);
        }
        entry.held.leaveUrl = target;
      }
      entry.leaving = resolve;
      entry.confirmed = confirmed;
      try {
        void entry.contents.loadURL(target).then(() => resolve(confirmed || !!entry.requested), () => resolve(!!entry.requested));
        const left = await within(systemClock, CALL, promise);
        if (left !== LATE) return left;
        if (!entry.contents.isDestroyed()) entry.contents.stop();
        return confirmed ? false : 'timeout';
      } finally {
        delete entry.confirmed;
        delete entry.leaving;
        if (!confirmed) {
          delete entry.requested;
          if (entry.held.leaveUrl === target) delete entry.held.leaveUrl;
        }
      }
    }
    const { held } = need(name);
    if (!held.developer) throw new Error('extensions load in the developer profile only');
    const { extensions } = held.session;
    if (method === 'Faber.extensionLoad') return { id: await profiles.loadExtension(held, textAt(params, 'folder') ?? '') };
    if (method === 'Faber.extensionRemove') return extensions.removeExtension(textAt(params, 'id') ?? '');
    throw new Error('that call is not one Faber makes');
  }

  return {
    handlers: {
      paneOpen: ({ view, opening, profile }) => open(view, opening, profile),
      paneClose: ({ view }) => close(view),
      panePlace: ({ view, place: at }) => place(need(view), at),
      paneLoad: ({ view, url }) => {
        const entry = need(view);
        delete entry.live;
        if (view === 'capture' || !mayGo(url)) throw new Error("only web pages open in Faber's browser");
        const { contents } = entry;
        const mine = ++entry.loads;
        // Its end, or its failure, comes as news. One that never began is over where the page is.
        void began({ load: () => contents.loadURL(url), stirs: () => entry.stirs, over: () => !entry.open || entry.loads !== mine })
          .then((went) => { if (!went && entry.open && entry.loads === mine) tell(entry, { kind: 'failed', url: contents.getURL() }); });
      },
      paneLoadCapture: async ({ url, blockedHosts: blocked }) => {
        const { contents } = need('capture');
        const local = localAppUrl(url);
        if (!local || !mayCapture(url, blocked)) throw new Error('a picture is taken of a local app only');
        // The same list the session's guard reads.
        capture.blockedHosts.splice(0, Infinity, ...blocked);
        capture.origin = local.origin;
        await contents.loadURL(url);
      },
      paneCall: ({ view, method, params }) => {
        if (method.startsWith('Faber.')) return ownCall(view, method, params);
        const entry = need(view);
        const { contents, held } = entry;
        if (!mayCall(method, held.developer)) throw new Error('that DevTools call is not one Faber makes');
        if (method === 'Page.reload' && view === 'main' && field(params, 'live') === true) return liveReload(entry);
        return contents.debugger.sendCommand(method, params as object);
      },
      paneAppControl: host.appControl,
      paneClear: ({ view }) => profiles.clear(need(view).held),
      paneCookies: () => {
        throw new Error('sign-ins are set by DevTools calls');
      },
      paneBlockedHosts: ({ hosts }) => {
        blockedHosts = [...hosts];
      },
    },
    async certificate(from, address, list) {
      const entry = entryOf(from);
      // Said for every view, also one that asks nobody: Chromium keeps its no as well, and the next conversation must be asked.
      if (!entry || !profiles.mayIdentify(entry.held) || entry.name !== 'main') return null;
      const site = siteName(address, words());
      const question = certificateQuestion(words(), host.language(), site, list);
      return pickedCertificate(await patience.ask(question, () => { entry.missedCertificate = site; }), list);
    },
    async signIn(from, { url, isRequestForNavigation }, { isProxy, host: name, port }) {
      const entry = entryOf(from);
      if (entry?.name !== 'main') return null;
      const { protocol } = new URL(url);
      const site = siteName(`${isProxy ? 'http:' : protocol}//${name}:${port}`, words());
      // A picture or a script of another site never makes the page ask for a password.
      if (!isProxy && !isRequestForNavigation && site !== siteName(from.getURL(), words())) return null;
      const open = protocol === 'http:' && localAppUrl(url) === null;
      const said = await patience.ask(signInQuestion(words(), { site, proxy: isProxy, open }));
      return said?.id === 'send' ? { user: said.values[0] ?? '', password: said.values[1] ?? '' } : null;
    },
    async passes(from, address, error, certificate, mainFrame) {
      const entry = entryOf(from);
      if (!entry || entry.name === 'capture' || !mayPass(error)) return false;
      const site = siteName(address, words());
      const { trust } = entry.held;
      if (trust.passes(site, certificate.fingerprint)) return true;
      if (entry.name !== 'main' || !mainFrame) return false;
      const said = await questions.ask(privateQuestion(words(), site, error), SOON);
      if (said?.id !== 'pass') return false;
      trust.pass(site, certificate.fingerprint);
      return true;
    },
    windowClosed: () => [...views.values()].forEach((entry) => gone(entry)),
  };
}
