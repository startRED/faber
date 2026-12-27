// The MCP App of a tool step, drawn in its reply (docs/design/mcp-apps.md): the server's page in the same sandboxed frame
// family as a view, and the host's side of its bridge. The page only ever posts messages; what it asks for happens on the
// person's click, or not at all.
import { createEffect, createResource, createSignal, on, onCleanup, onMount, Show, useContext } from 'solid-js';
import { api, errorText, type McpAppView, type ToolUse } from './api.ts';
import { closeMenu } from './contextmenu.ts';
import { fromEngine, lang, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';
import { Asking, Offered, OFFER_SETTLES } from './ShowView.tsx';
import { cards, liveSlot, onTheme, openFrame, setCards } from './view-document.ts';
import { MESSAGES_A_SECOND } from './view-channel.ts';
import { visualDocument } from './VisualAnswer.tsx';
import './show-view.css';

const PROTOCOL = '2026-01-26';
const MIN = 40;
const MAX = 640;
const START = 240;
const TEARDOWN = 'faber-teardown';
const heights = new Map<string, number>();
/** The most one message of an app may hold. */
const MESSAGE_CHARS = 256 * 1024;

/** A server's own names, without the control and direction characters that could make one read as another. */
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '');
/** Apps were switched off on this screen: the drawn ones come down at once. */
export const [appsOff, setAppsOff] = createSignal(false);

/** The theme under the names MCP Apps use. */
function hostTheme(): { theme: 'light' | 'dark'; styles: { variables: Record<string, string> } } {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const names = {
    '--color-background-primary': '--bg', '--color-background-secondary': '--s1', '--color-background-tertiary': '--s2',
    '--color-text-primary': '--ink', '--color-text-secondary': '--ink-2', '--color-text-tertiary': '--ink-3',
    '--color-border-primary': '--line', '--color-border-secondary': '--line-2', '--font-sans': '--font-ui', '--font-mono': '--font-mono',
    '--border-radius-sm': '--r-sm', '--border-radius-md': '--r-md',
  };
  return {
    theme: root.style.colorScheme === 'light' ? 'light' : 'dark',
    styles: { variables: Object.fromEntries(Object.entries(names).map(([theirs, ours]) => [theirs, style.getPropertyValue(ours).trim()])) },
  };
}

interface Question {
  tool: string;
  args: string;
  answer: (allow: boolean) => void;
}
interface Link {
  url: string;
  answer: (opened: boolean) => void;
}

export function McpApp(props: { conversationId: string; tool: ToolUse }) {
  return <Show when={!appsOff()}><Drawn conversationId={props.conversationId} tool={props.tool} /></Show>;
}

function Drawn(props: { conversationId: string; tool: ToolUse }) {
  const asking = useContext(Asking);
  const app = () => props.tool.app!;
  const server = () => clean(app().server.replace(/^(own|faber)-/, ''));
  const name = () => `${server()} · ${clean(app().tool)}`;
  const place = () => `${props.conversationId}|${props.tool.id}`;
  let box!: HTMLDivElement;
  let frame: HTMLIFrameElement | undefined;
  let slot: ReturnType<typeof liveSlot> | undefined;
  let view: McpAppView | undefined;
  let lease: Promise<string> | undefined;
  let revision = 0;
  let turn = 0;
  let ready = false;
  let calling = false;
  let from = 0;
  let heard = 0;
  let reported: number | undefined;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  let silent: ReturnType<typeof setTimeout> | undefined;
  let shownAt = 0;
  const [live, setLive] = createSignal(false);
  const [measured, setMeasured] = createSignal(false);
  const [height, setHeight] = createSignal(heights.get(place()) ?? START);
  const [offered, setOffered] = createSignal<string>();
  const [question, setQuestion] = createSignal<Question>();
  const [link, setLink] = createSignal<Link>();
  const [broken, setBroken] = createSignal(false);
  // The engine's key for why a drawn app was let go: its server or the access it had is no longer there.
  const [lost, setLost] = createSignal<string>();
  // The engine's key for a call the person allowed that did not come through.
  const [failure, setFailure] = createSignal<string>();

  // A card of this app's, or of any other, or the reply's own question.
  const fit = () => {
    if (asking() || cards() || reported === undefined) return;
    heights.set(place(), reported);
    setHeight(reported);
  };
  const post = (message: object) => frame?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const notify = (method: string, params: object) => post({ method: `ui/notifications/${method}`, params });

  createEffect(() => {
    if (!question() && !link()) return;
    setCards((n) => n + 1);
    onCleanup(() => setCards((n) => n - 1));
  });
  createEffect(on(() => asking() || cards() > 0, fit, { defer: true }));

  const release = () => {
    turn++;
    ready = false;
    clearTimeout(leaving);
    leaving = undefined;
    clearTimeout(silent);
    question()?.answer(false);
    link()?.answer(false);
    setOffered(undefined);
    if (frame) { frame.src = 'about:blank'; frame = undefined; }
    const held = lease;
    lease = undefined;
    void held?.then((id) => api.visualClose(id)).catch(() => {});
    mutate(undefined);
  };
  const leave = () => { release(); setLive(false); };
  const teardown = () => {
    if (!ready) return false;
    post({ id: TEARDOWN, method: 'ui/resource-teardown', params: { reason: 'The view is no longer shown.' } });
    return true;
  };

  const [page, { refetch, mutate }] = createResource(() => live() && !broken() && !lost(), async () => {
    const mine = ++turn;
    const asked = ++revision;
    const found = await api.mcpApp(props.conversationId, props.tool.id);
    if (mine !== turn) return undefined;
    lease ??= api.visualOpen();
    const id = await lease;
    if (mine !== turn) return undefined;
    view = found;
    const csp = { connect: found.connect, resource: found.resource };
    return api.visualPage(id, asked, visualDocument(found.html, !!(csp.connect.length || csp.resource.length), false), false, csp);
  });
  // The engine's key for why nothing can be drawn.
  const why = () => lost() ?? (page.error === undefined ? undefined : errorText(page.error));
  const shown = () => (live() && !broken() && !lost() && !page.error ? page.latest : undefined);

  // Something that decides whether an app may run changed: the engine is asked again, and it alone says.
  let checking = false;
  let changed = false;
  const drop = (key: string) => { leave(); setLost(key); };
  const recheck = async () => {
    changed = true;
    if (checking) return;
    checking = true;
    try {
      while (changed && live() && !lost()) {
        changed = false;
        const network = await api.mcpAppCheck(props.conversationId, props.tool.id);
        // Its policy was built with the network the person has since turned off.
        if (!network && view?.network && (view.connect.length || view.resource.length)) drop('error.app.server');
      }
    } catch (error) {
      drop(errorText(error));
    } finally {
      checking = false;
    }
  };

  const ask = (tool: string, args: object) => new Promise<boolean>((done) => {
    shownAt = performance.now();
    // Direction characters are shown as their codes: what is read is what is sent.
    const shownArgs = JSON.stringify(args, null, 2).replace(/\p{Cf}/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
    setQuestion({ tool: clean(tool), args: shownArgs, answer: (allow) => { setQuestion(undefined); done(allow); } });
  });

  async function callTool(id: unknown, params: { name?: unknown; arguments?: unknown }) {
    const at = frame;
    const reply = (body: object) => { if (frame === at) post({ id, ...body }); };
    const refuse = (message: string) => reply({ error: { code: -32000, message } });
    const tool = params.name;
    const args = (params.arguments ?? {}) as object;
    if (typeof tool !== 'string' || typeof args !== 'object' || Array.isArray(args)) return refuse('Invalid tool call.');
    if (calling) return refuse('Another tool call is still pending.');
    calling = true;
    setFailure(undefined);
    let allowed = false;
    try {
      let answer = await api.mcpAppCall(props.conversationId, props.tool.id, tool, args, false);
      if (answer.ask) {
        if (frame !== at || asking() || cards()) return refuse('Another request is waiting for the person.');
        if (!(await ask(tool, args))) return refuse('The person declined.');
        allowed = true;
        answer = await api.mcpAppCall(props.conversationId, props.tool.id, tool, args, true);
      }
      reply({ result: answer.result });
    } catch (error) {
      const key = errorText(error);
      if (allowed) setFailure(key);
      // The page is not in the person's language: it gets plain English.
      const words = en[key as Key];
      refuse(typeof words === 'string' ? words : 'The tool call failed.');
    } finally {
      calling = false;
    }
  }

  function openLink(id: unknown, value: unknown) {
    const at = frame;
    const reply = (opened: boolean) => { if (frame === at) post(opened ? { id, result: {} } : { id, error: { code: -32000, message: 'The link was not opened.' } }); };
    let url: URL;
    try { url = new URL(String(value)); } catch { return reply(false); }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return reply(false);
    // No card while the reply asks the person something, or while another app's card is up.
    if (asking() || question() || (cards() && !link())) return reply(false);
    link()?.answer(false);
    shownAt = performance.now();
    setLink({ url: url.href, answer: (opened) => { setLink(undefined); reply(opened); } });
  }

  function receive(event: MessageEvent) {
    if (!frame?.isConnected || event.source !== frame.contentWindow || event.origin !== 'null') return;
    const now = performance.now();
    if (now - from >= 1000) { from = now; heard = 0; }
    // An app reports each change of size itself, once a screen frame at most: more room than a view gets.
    if (++heard > 4 * MESSAGES_A_SECOND) { leave(); return setBroken(true); }
    let size = 0;
    try { size = JSON.stringify(event.data)?.length ?? 0; } catch { size = Infinity; }
    if (size > MESSAGE_CHARS) {
      const { id } = event.data as { id?: unknown };
      if (typeof id === 'number' || typeof id === 'string') post({ id, error: { code: -32600, message: 'The message is too large.' } });
      return;
    }
    const message = event.data as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown>; type?: unknown } | null;
    if (message?.type === 'faber-visual-contextmenu') return closeMenu();
    if (message?.jsonrpc !== '2.0') return;
    const { id, method } = message;
    const params = message.params ?? {};
    if (method === undefined) {
      if (id === TEARDOWN && leaving) leave();
      return;
    }
    if (method === 'ui/notifications/initialized') {
      if (ready || !view) return;
      ready = true;
      notify('tool-input', { arguments: view.arguments });
      if (view.result === null) notify('tool-cancelled', { reason: 'The call was cancelled.' });
      else notify('tool-result', view.result as object);
      return;
    }
    if (method === 'ui/notifications/size-changed') {
      if (typeof params.height !== 'number' || !Number.isFinite(params.height)) return;
      reported = Math.round(Math.max(MIN, Math.min(MAX, params.height)));
      requestAnimationFrame(fit);
      return;
    }
    // Other notifications ask for no answer.
    if (id === undefined) return;
    if (method === 'ping') return post({ id, result: {} });
    if (method === 'ui/initialize') {
      return post({ id, result: {
        protocolVersion: PROTOCOL,
        hostInfo: { name: 'Faber', version: '1' },
        hostCapabilities: { openLinks: {}, ...(view?.tools ? { serverTools: {} } : {}), message: { text: {} } },
        hostContext: {
          ...hostTheme(),
          toolInfo: { id: props.tool.id, tool: { inputSchema: { type: 'object' }, ...(view?.tool as object) } },
          displayMode: 'inline',
          availableDisplayModes: ['inline'],
          containerDimensions: { maxHeight: MAX, width: frame.clientWidth },
          locale: lang(),
          platform: 'desktop',
        },
      } });
    }
    if (ready && method === 'tools/call') return void callTool(id, params);
    if (ready && method === 'ui/open-link') return openLink(id, params.url);
    if (ready && method === 'ui/message') {
      // Offered under the app like a view's words: only the person's click puts them in the message box.
      const content = [params.content].flat() as ({ type?: unknown; text?: unknown } | undefined)[];
      const text = content.map((c) => (c?.type === 'text' && typeof c.text === 'string' ? c.text : '')).join('\n').trim().slice(0, 2000);
      if (!text) return post({ id, error: { code: -32602, message: 'Only text messages are supported.' } });
      setOffered(text);
      return post({ id, result: {} });
    }
    post({ id, error: { code: -32601, message: 'Method not found' } });
  }

  const watch = (el: HTMLIFrameElement) => {
    frame = el;
    ready = false;
    clearTimeout(silent);
    silent = setTimeout(() => { leave(); setBroken(true); }, 15_000);
  };
  const again = () => {
    setBroken(false);
    setLost(undefined);
    slot?.claim();
    if (page.error) void refetch();
  };
  window.addEventListener('message', receive);
  let unlisten: (() => void) | undefined;
  let gone = false;
  void api.on((event) => {
    if (event.type === 'settings' || event.type === 'list' || event.type === 'catalog' || (event.type === 'access' && event.conversationId === props.conversationId)) void recheck();
  }).then((stop) => { if (gone) stop(); else unlisten = stop; }).catch(() => {});
  const unthemed = onTheme(() => { if (ready) notify('host-context-changed', hostTheme()); });
  onMount(() => {
    slot = liveSlot(box, (on) => {
      // Let go and asked back before the app answered its teardown: it starts over.
      if (on) { if (leaving) leave(); setLive(true); }
      else if (teardown()) leaving = setTimeout(leave, 250);
      else leave();
    }, () => setMeasured(true));
    onCleanup(slot.dispose);
  });
  onCleanup(() => {
    gone = true;
    unlisten?.();
    teardown();
    release();
    window.removeEventListener('message', receive);
    unthemed();
  });
  // A card the reply's own question hid comes back under the pointer: it settles again before it takes a click.
  createEffect(on(() => asking(), (now) => { if (!now) shownAt = performance.now(); }, { defer: true }));
  const settled = (act: () => void) => () => { if (performance.now() - shownAt >= OFFER_SETTLES) act(); };

  return <Show when={why() !== 'error.app.off'}>
    <section class="show-view" aria-label={name()} data-app={props.tool.id}>
      <div class="show-view-head"><span class="show-view-title">{name()}</span></div>
      <div ref={box} class="show-view-box">
        <Show when={!broken() && !lost() && !page.error} fallback={<p class="show-view-line" role="status" style={{ 'min-height': broken() && cards() ? `${height()}px` : undefined }}>
          {t(why() === 'error.app.server' ? 'app.needsServer' : 'view.failed', { name: why() === 'error.app.server' ? server() : name() })}
          {' '}<button type="button" class="link" onClick={again}>{t('view.draw')}</button>
        </p>}>
          <div class="show-view-stage" style={{ height: `${height()}px` }} aria-busy={live() && !shown()}>
            <Show when={measured() && !live()}>
              <button type="button" class="btn show-view-draw" aria-label={t('view.drawName', { name: name() })} onClick={again}>{t('view.draw')}</button>
            </Show>
            <Show when={shown()} keyed>{(next) =>
              <iframe ref={(el) => { watch(el); openFrame(el, next.url); }} class="show-view-frame" title={name()} sandbox="allow-scripts" allow="microphone 'none'; camera 'none'" referrerPolicy="no-referrer"
                onLoad={(e) => { if (e.currentTarget.src) clearTimeout(silent); }} />
            }</Show>
          </div>
        </Show>
        <Show when={failure()}>{(key) => <p class="show-view-line" role="alert">{fromEngine(key())}</p>}</Show>
        <Show when={app().ran?.length}><p class="show-view-line" data-app-ran>{t('app.ran', { tools: app().ran!.map(clean).join(', ') })}</p></Show>
        <Show when={!asking() && question()}>{(q) =>
          <div class="app-ask" role="group" aria-label={t('app.ask', { server: server() })}>
            <p>{t('app.ask', { server: server() })}</p>
            <p><code data-app-tool>{q().tool}</code> · <span data-app-source>{t(`set.mcp.source.${view!.source}`)}</span></p>
            <pre>{q().args}</pre>
            <button type="button" class="btn primary" data-app-allow onClick={settled(() => q().answer(true))}>{t('app.allow')}</button>
            <button type="button" class="btn" data-app-deny onClick={() => q().answer(false)}>{t('app.deny')}</button>
          </div>
        }</Show>
        <Show when={!asking() && link()}>{(l) =>
          <div class="app-ask" role="group" aria-label={t('app.link')}>
            <p>{t('app.link')}</p>
            <pre>{l().url}</pre>
            <button type="button" class="btn primary" data-app-open onClick={settled(() => { void api.openLink(l().url).then(() => l().answer(true), () => l().answer(false)); })}>{t('app.open')}</button>
            <button type="button" class="btn" data-app-dismiss onClick={() => l().answer(false)}>{t('app.deny')}</button>
          </div>
        }</Show>
        <Offered conversationId={props.conversationId} text={asking() || cards() ? undefined : offered()} />
      </div>
    </section>
  </Show>;
}
