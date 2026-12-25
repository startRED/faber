// An agent's own view of the app: the same screen, parked outside the window on a private profile, whose every command goes
// to the engine as that conversation's agent. One at a time; it ends with the answer that uses it, or after a minute unused.
import { type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent, MessageChannelMain, type MessagePortMain, session, type Session, type WebContents, WebContentsView } from 'electron';
import path from 'node:path';
import { COMMANDS } from '../../contract/commands.ts';
import type { ScreenRequest } from '../../contract/events.ts';
import { PARKED } from '../../contract/pane.ts';
import { field, textAt } from '../../host/pane/fields.ts';
import { BEHIND_IDLE, CALL, LOAD } from '../../host/pane/rules.ts';
import { refusalOf } from '../link.ts';
import { isScreen, SCREEN_ORIGIN } from '../rules.ts';
import { serveScreen } from '../screen.ts';
import { agentCommandName, appInput, type AppInput, eventAllowed, eventFinishes, focusedOn, MIC_PROOF, MOUNTED, PAINTED, pointOf, SNAPSHOT } from './app-rules.ts';
import { guardSession, wipe } from './profiles.ts';

export type AppViewHost = {
  window: () => BrowserWindow | null;
  /** The folder the screen is served from. */
  screen: string;
  testing: boolean;
  /** Why a test run may not have such a view: its data is not apart from the person's. Null when it may. */
  refused: () => string | null;
  /** Sends a command to the engine as `conversation`'s agent. */
  command: (conversation: string, command: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Gives the engine a port to say its events on, beside the screen's. */
  watch: (port: MessagePortMain) => void;
};

type Page = { title: string; text: string; picture: string | null };
type Entry = {
  owner: string;
  view: WebContentsView;
  contents: WebContents;
  busy: boolean;
  open: boolean;
  /** The screen inside said its first frame is painted. */
  ready: PromiseWithResolvers<void>;
  /** The page's own port, and the one that hears the engine. */
  page: MessagePortMain | null;
  events: MessagePortMain | null;
  idle: NodeJS.Timeout | undefined;
};

const CLOSED = 'app session closed';
const STALE = 'stale or unavailable control; read again';

export interface AppView {
  act(params: unknown): Promise<Page>;
  /** Whether this message is from an agent's view; then nothing else answers it. */
  owns(contents: WebContents): boolean;
  /** The one window command such a page may send. */
  invoke(event: IpcMainInvokeEvent, command: unknown): { ok: unknown } | { err: unknown };
  connected(event: IpcMainEvent): void;
  close(): void;
}

function late<T>(work: Promise<T>, ms: number, why: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(why)), ms)))]).finally(() => clearTimeout(timer));
}

export function createAppView(host: AppViewHost): AppView {
  let entry: Entry | null = null;
  let profile: Session | null = null;
  /** The last view's data goes before the next one opens. */
  let clean: Promise<void> = Promise.resolve();

  function sessionOf(): Session {
    if (profile) return profile;
    const made = session.fromPartition('faber-app-view');
    guardSession(made);
    // Never the microphone, nor anything else: the screen's own rules do not reach this view.
    made.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    made.setPermissionCheckHandler(() => false);
    made.webRequest.onBeforeRequest(({ url }, answer) => answer({ cancel: !isScreen(url) && !/^(?:data|blob):/i.test(url) }));
    serveScreen(made, host.screen);
    return (profile = made);
  }

  function close(): void {
    const own = entry;
    if (!own) return;
    entry = null;
    own.open = false;
    clearTimeout(own.idle);
    own.page?.close();
    own.events?.close();
    own.ready.reject(new Error(CLOSED));
    const window = host.window();
    if (window && !window.isDestroyed()) window.contentView.removeChildView(own.view);
    if (!own.contents.isDestroyed()) own.contents.close();
    clean = wipe(own.contents.session);
    clean.catch(() => {});
  }

  function alive(own: Entry): void {
    if (!own.open) throw new Error(CLOSED);
  }

  async function open(owner: string): Promise<Entry> {
    await clean;
    const window = host.window();
    if (entry) throw new Error('close an app session first');
    if (!window || window.isDestroyed()) throw new Error('main window closed');
    const view = new WebContentsView({
      webPreferences: {
        session: sessionOf(),
        preload: path.join(import.meta.dirname, '..', 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        backgroundThrottling: false,
        disableDialogs: true,
      },
    });
    const contents = view.webContents;
    const own: Entry = { owner, view, contents, busy: true, open: true, ready: Promise.withResolvers(), page: null, events: null, idle: undefined };
    own.ready.promise.catch(() => {});
    entry = own;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('will-frame-navigate', (event) => {
      if (!event.isMainFrame || !isScreen(event.url)) event.preventDefault();
    });
    contents.on('render-process-gone', () => entry === own && close());
    view.setBounds(PARKED);
    window.contentView.addChildView(view);
    try {
      await late(contents.loadURL(`${SCREEN_ORIGIN}/index.html`), LOAD, 'app load timed out');
      alive(own);
    } catch (error) {
      if (entry === own) close();
      throw error;
    }
    contents.debugger.attach('1.3');
    contents.debugger.on('detach', () => entry === own && close());
    return own;
  }

  async function call(own: Entry, method: string, params: object = {}): Promise<unknown> {
    alive(own);
    return late(own.contents.debugger.sendCommand(method, params), CALL, 'app control timed out');
  }

  async function evaluate(own: Entry, contextId: unknown, expression: string): Promise<unknown> {
    const answer = await call(own, 'Runtime.evaluate', { expression, contextId, returnByValue: true, awaitPromise: true });
    if (field(answer, 'exceptionDetails') !== undefined) throw new Error(STALE);
    return field(answer, 'result', 'value');
  }

  async function press(own: Entry, world: unknown, { action, ref, text }: AppInput): Promise<void> {
    const point = await evaluate(own, world, pointOf(ref, action === 'type'));
    if (typeof point !== 'object' || point === null) throw new Error(STALE);
    for (const type of ['mousePressed', 'mouseReleased']) await call(own, 'Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    if (action !== 'type') return;
    if ((await evaluate(own, world, focusedOn(ref))) !== true) throw new Error(STALE);
    await call(own, 'Input.insertText', { text });
  }

  async function work(own: Entry, input: AppInput): Promise<Page> {
    if (input.action === 'mic') {
      const answer = await call(own, 'Runtime.evaluate', { expression: MIC_PROOF, returnByValue: true, awaitPromise: true });
      return { title: 'mic', text: JSON.stringify(field(answer, 'result', 'value')), picture: null };
    }
    if (input.size) own.view.setBounds({ ...PARKED, ...input.size });
    const frameId = textAt(await call(own, 'Page.getFrameTree'), 'frameTree', 'frame', 'id');
    const world = field(await call(own, 'Page.createIsolatedWorld', { frameId, worldName: 'faber-app-control' }), 'executionContextId');
    await late(own.ready.promise, LOAD, 'app bootstrap timed out');
    if ((await evaluate(own, world, MOUNTED)) !== true) throw new Error('app UI is not ready; read again');
    if (input.action === 'click' || input.action === 'type') await press(own, world, input);
    else if (input.action === 'scroll') await call(own, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: 150, y: 150, deltaX: 0, deltaY: input.up ? -600 : 600 });
    await evaluate(own, world, PAINTED);
    const page = await evaluate(own, world, SNAPSHOT);
    const picture = textAt(await call(own, 'Page.captureScreenshot', { format: 'jpeg', quality: 65 }), 'data');
    if (picture === null) throw new Error('app screenshot missing');
    return { title: textAt(page, 'title') ?? 'Faber', text: textAt(page, 'text') ?? '', picture };
  }

  return {
    async act(params) {
      const refused = host.refused();
      if (refused !== null) throw new Error(refused);
      const input = appInput(field(params, 'input'), host.testing);
      const owner = textAt(params, 'conversation') ?? '';
      if (owner === '' || Buffer.byteLength(owner) > 200) throw new Error('missing app session');
      if (input.action === 'close') {
        if (entry?.owner === owner) close();
        return { title: input.app, text: 'App session closed.', picture: null };
      }
      if (entry && entry.owner !== owner) throw new Error('close an app session first');
      if (entry?.busy) throw new Error('app session busy');
      let own = entry;
      try {
        if (own) {
          clearTimeout(own.idle);
          own.busy = true;
        } else own = await open(owner);
        const page = await work(own, input);
        alive(own);
        return page;
      } catch (error) {
        // A control that moved keeps its page; anything else that broke ends it.
        if (own && entry === own && (error as Error).message !== STALE) close();
        throw error;
      } finally {
        if (own && entry === own) {
          own.busy = false;
          own.idle = setTimeout(close, BEHIND_IDLE);
        }
      }
    },
    owns: (contents) => entry?.contents === contents,
    invoke(event, command) {
      if (!entry?.open || event.sender !== entry.contents || !isScreen(event.senderFrame?.url ?? '')) return { err: 'app session revoked' };
      if (command !== 'screen_ready') return { err: 'app control cannot use window commands' };
      entry.ready.resolve();
      return { ok: null };
    },
    connected(event) {
      const own = entry;
      if (!own || event.sender !== own.contents || !isScreen(event.senderFrame?.url ?? '')) return;
      const page = new MessageChannelMain();
      const engine = new MessageChannelMain();
      own.page?.close();
      own.events?.close();
      own.page = page.port1;
      own.events = engine.port1;
      page.port1.on('message', ({ data }) => {
        const { id, command, args } = data as ScreenRequest;
        const answer = (said: object) => own.page === page.port1 && page.port1.postMessage({ id, ...said });
        void ask(own, command, args).then((ok) => answer({ ok: ok ?? null }), (error: unknown) => answer({ err: refusalOf(error) }));
      });
      engine.port1.on('message', ({ data }) => {
        const { event: name, payload } = data as { event?: string; payload?: unknown };
        if (name !== 'faber:event' || !own.open) return;
        if (eventFinishes(payload, own.owner)) close();
        else if (eventAllowed(payload, own.owner)) page.port1.postMessage({ event: name, payload });
      });
      page.port1.start();
      engine.port1.start();
      host.watch(engine.port2);
      event.sender.postMessage('faber:port', null, [page.port2]);
    },
    close,
  };

  async function ask(own: Entry, command: string, args: Record<string, unknown>): Promise<unknown> {
    if (!own.open) throw new Error('app session revoked');
    if (command === 'set_clock') return null;
    const kind = Object.hasOwn(COMMANDS, command) ? COMMANDS[command as keyof typeof COMMANDS].kind : null;
    if (kind === null || (kind as string) === 'window') throw new Error('app control cannot use window commands');
    return host.command(own.owner, agentCommandName(command), args);
  }
}
