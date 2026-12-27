import { createEffect, createMemo, createResource, createSignal, For, Index, on, onCleanup, Show, untrack, useContext } from 'solid-js';
import { api, type VisualAnswer, type VisualVersion } from './api.ts';
import { closeMenu } from './contextmenu.ts';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { Markdown, referenceLinks } from './markdown.tsx';
import runtime from './visual-page-runtime.js?raw';
import { openFrame, themeCss, themeFonts, viewSource } from './view-document.ts';
import { viewChannel } from './view-channel.ts';
import { Asking, drawnPiece, Offered, viewHtml, ViewFrame, type Drawn } from './ShowView.tsx';
import { mermaidDocument, MERMAID_URL } from './visual-mermaid.ts';
import { wholePage } from './page-source.ts';

export interface OpenVisual {
  conversationId: string;
  answerId: string;
  messageId?: string;
  block?: number;
  file?: string;
  /** The id of a `show_view` drawing expanded from its reply: the pane follows that view's latest call. */
  view?: string;
}
const sameVisual = (a: OpenVisual, b: OpenVisual) => a.conversationId === b.conversationId && a.answerId === b.answerId
  && a.messageId === b.messageId && a.block === b.block && a.file === b.file && a.view === b.view;
const [openedVisual, showVisual] = createSignal<OpenVisual>();
export { openedVisual, showVisual };

export const visualName = (answer: VisualAnswer) => answer.name || t(answer.kind === 'html' ? 'visual.page' : 'visual.drawing');

async function versionSource(conversationId: string, version: VisualVersion): Promise<string> {
  if (version.call) return viewHtml(conversationId, version.call);
  if (!version.file || version.source) return version.source;
  const answers = await api.visualAnswers(conversationId, version.messageId, version.block);
  const found = answers.flatMap((a) => a.versions).find((v) => v.messageId === version.messageId && v.block === version.block && v.file === version.file);
  if (!found?.source) throw new Error('error.messageGone');
  return found.source;
}

function VisualCode(props: { conversationId: string; version: VisualVersion; code: string }) {
  const [source] = createResource(() => props.version, (version) => versionSource(props.conversationId, version));
  const text = () => {
    if (!props.version.file) return props.code;
    const saved = source() ?? '';
    let length = 3;
    for (const match of saved.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
    const marker = '`'.repeat(length);
    return `${marker}${props.version.kind}\n${saved}\n${marker}`;
  };
  return <Show when={!source.error} fallback={<p class="side-meta" role="alert">{t('visual.failed')}</p>}>
    <Show when={source() !== undefined}><Markdown text={text()} /></Show>
  </Show>;
}

/** Whether a page asks other sites for its look or its code: drawn without them it would look broken. */
const usesWeb = (html: string) => /<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html);

/** The thing itself, drawn as the reply comes to the screen: a drawing whole, a page as a small picture of its start. */
function VisualCard(props: { answer: VisualAnswer; version: VisualVersion; conversationId: string; code: string }) {
  const [code, setCode] = createSignal(false);
  const [web, setWeb] = createSignal(false);
  const asking = useContext(Asking);
  const open = () => showVisual({ conversationId: props.conversationId, answerId: props.answer.id, messageId: props.version.messageId, block: props.version.block, ...(props.version.file ? { file: props.version.file } : {}) });
  // The engine lists the answers again on every change of the conversation: only another drawing draws.
  const version = createMemo(() => props.version, undefined, { equals: (a, b) => a?.messageId === b.messageId && a?.block === b.block && a?.file === b.file && a?.source === b.source });
  const page = async (of: VisualVersion): Promise<Drawn | undefined> => {
    const source = await versionSource(props.conversationId, of);
    if (of.kind === 'svg') return drawnPiece(props.conversationId, source);
    if (of.kind === 'mermaid') {
      return { document: visualDocument(viewSource(mermaidDocument(source, t('visual.mermaidWeb')), themeCss(), '', true), true, true, MERMAID_URL), resource: new URL(MERMAID_URL).origin };
    }
    // Nothing the person did not open reaches the web.
    if (usesWeb(source)) { setWeb(true); return undefined; }
    return { document: visualDocument(await wholePage(props.conversationId, of.file ?? null, source)) };
  };
  return <div class="visual-card">
    <div class="visual-card-head">
      <Icon name="sheet" />
      <span><b>{visualName(props.answer)}</b><Show when={props.answer.name}><small>{t(props.version.kind === 'html' ? 'visual.page' : 'visual.drawing')}</small></Show></span>
      <button class="btn visual-open" onClick={open}>{t('file.open')}</button>
    </div>
    <Show when={!web()} fallback={<p class="side-meta visual-web">{t('visual.web')}</p>}>
      <div class="visual-shown" data-kind={props.version.kind}>
        <ViewFrame conversationId={props.conversationId} place={`${props.conversationId}|${props.version.messageId}|${props.version.block}|${props.version.file ?? ''}`} title={visualName(props.answer)}
          draw={version()} page={page} hold={asking()} onOpen={props.version.kind === 'html' ? open : undefined} />
      </div>
    </Show>
    <details onToggle={(e) => setCode(e.currentTarget.open)}>
      <summary>{t('visual.code')}</summary>
      <Show when={code()}><VisualCode conversationId={props.conversationId} version={props.version} code={props.code} /></Show>
    </details>
  </div>;
}

/** File snapshots sit with the reply, independent of how its narration and final words fold. */
export function VisualFiles(props: { answers: VisualAnswer[]; messageId: string; conversationId: string }) {
  const files = createMemo(() => props.answers.flatMap((answer) => answer.versions
    .filter((v) => v.file && v.messageId === props.messageId).map((version) => ({ answer, version }))));
  return <For each={files()}>{({ answer, version }) => <VisualCard answer={answer} version={version} conversationId={props.conversationId} code="" />}</For>;
}

/** The engine supplies the closed fences' ranges; all remaining words use the reply's existing Markdown view. */
export function VisualReply(props: { text: string; offset: number; messageId: string; conversationId: string; answers: VisualAnswer[] }) {
  const links = createMemo(() => referenceLinks(props.text));
  const pieces = createMemo(() => {
    const versions = props.answers.flatMap((answer) => answer.versions
      .filter((v) => !v.file && v.messageId === props.messageId && v.start >= props.offset && v.end <= props.offset + props.text.length)
      .map((version) => ({ answer, version }))).sort((a, b) => a.version.start - b.version.start);
    const out: { text: string; answer?: VisualAnswer; version?: VisualVersion }[] = [];
    let at = 0;
    for (const { answer, version } of versions) {
      const start = version.start - props.offset;
      const end = version.end - props.offset;
      if (start < at) continue;
      if (start > at) out.push({ text: props.text.slice(at, start) });
      out.push({ text: props.text.slice(start, end), answer, version });
      at = end;
    }
    if (at < props.text.length) out.push({ text: props.text.slice(at) });
    return out;
  });
  return <Index each={pieces()}>{(piece) => <Show when={piece().answer} fallback={<Markdown text={piece().text} links={links()} />}>
    {(answer) => <VisualCard answer={answer()} version={piece().version!} conversationId={props.conversationId} code={piece().text} />}
  </Show>}</Index>;
}

// The opaque sandbox cannot read Faber; its CSP and the native origin check deny requests and commands.
export const VISUAL_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'";
export const VISUAL_LIVE_CSP = "default-src 'none'; connect-src https:; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'";

/** `library` is the one address a page may load, a script, when it is not otherwise live. `late` wires the event attributes a script writes later. Not for an app of a server: its own text may carry someone else's words. */
export function visualDocument(source: string, live = false, late = true, library?: string): string {
  // This detached document has no browsing context: scripts and resource loads stay inactive, including during parsing.
  const doc = document.implementation.createHTMLDocument('');
  Reflect.apply(Document.prototype.open, doc, []);
  Document.prototype.write.call(doc, source);
  Document.prototype.close.call(doc);
  // Named forms and controls shadow document and element properties. Never dispatch through authored objects.
  const head = Object.getOwnPropertyDescriptor(Document.prototype, 'head')!.get!.call(doc) as HTMLHeadElement;
  const body = Object.getOwnPropertyDescriptor(Document.prototype, 'body')!.get!.call(doc) as HTMLElement;
  const root = Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement')!.get!.call(doc) as HTMLElement;
  const attrs = Object.getOwnPropertyDescriptor(Element.prototype, 'attributes')!.get!;
  const name = Object.getOwnPropertyDescriptor(Element.prototype, 'localName')!.get!;
  const parent = Object.getOwnPropertyDescriptor(Node.prototype, 'parentNode')!.get!;
  const get = Element.prototype.getAttribute;
  const set = Element.prototype.setAttribute;
  const remove = Element.prototype.removeAttribute;
  const query = (root: Document | DocumentFragment) => root instanceof Document
    ? Document.prototype.querySelectorAll.call(root, '*') : DocumentFragment.prototype.querySelectorAll.call(root, '*');
  const clean = (root: Document | DocumentFragment) => {
    for (const el of query(root)) {
      const tag = name.call(el) as string;
      // Only a stylesheet link and the declared type stay: every other link and pragma can reach the network (DNS hints,
      // prefetch, preconnect, refresh).
      const pragma = tag === 'meta' ? get.call(el, 'http-equiv')?.trim().toLowerCase() : undefined;
      if ((tag === 'link' && (!live || get.call(el, 'rel')?.trim().toLowerCase() !== 'stylesheet'))
        || (pragma !== undefined && pragma !== 'content-type')
        || ['iframe', 'frame', 'object', 'embed', 'noscript'].includes(tag) || (tag === 'script' && get.call(el, 'type')?.trim().toLowerCase() === 'speculationrules')) {
        // noscript changes parsing when scripting becomes enabled in the real frame.
        Node.prototype.removeChild.call(parent.call(el), el);
        continue;
      }
      remove.call(el, 'nonce');
      remove.call(el, 'data-faber-script');
      remove.call(el, 'data-faber-src');
      remove.call(el, 'data-faber-handlers');
      remove.call(el, 'data-faber-events');
      remove.call(el, 'data-faber-order');
      remove.call(el, 'data-faber-late');
      if (tag === 'template') {
        // The real parser must not hide a second browsing realm in an unobservable closed shadow tree.
        remove.call(el, 'shadowrootmode');
        remove.call(el, 'shadowroot');
        clean(Object.getOwnPropertyDescriptor(HTMLTemplateElement.prototype, 'content')!.get!.call(el));
      }
    }
  };
  clean(doc);
  if (late) set.call(root, 'data-faber-late', '');
  for (const script of Document.prototype.querySelectorAll.call(doc, 'script')) {
    const src = get.call(script, 'src');
    if (src !== null && (!live || !/^https:\/\//i.test(src.trim()))) { Node.prototype.removeChild.call(script.parentNode!, script); continue; }
    const type = get.call(script, 'type')?.trim().toLowerCase() ?? '';
    if (!['', 'module', 'text/javascript', 'application/javascript'].includes(type)) continue;
    set.call(script, 'data-faber-script', type || 'text/javascript');
    set.call(script, 'type', 'application/faber-script');
    if (src !== null) {
      set.call(script, 'data-faber-src', src);
      remove.call(script, 'src');
    }
  }
  // The response's hash policy also covers event attributes. Keep their behavior through confined listeners.
  // Event attributes a script writes later are wired by the loader (`visual-page-runtime.js`).
  const listeners: string[] = [];
  const resources = new Map<string, { elements: string[]; window?: string }>();
  let classics = 0;
  for (const [index, el] of Document.prototype.querySelectorAll.call(doc, '*').entries()) {
    remove.call(el, 'data-faber-event');
    const scriptListeners: string[] = [];
    for (const attr of Array.from(attrs.call(el) as NamedNodeMap)) {
      if (!/^on[a-z]+$/.test(attr.name)) continue;
      remove.call(el, attr.name);
      set.call(el, 'data-faber-event', String(index));
      const event = attr.name.slice(2);
      const target = el === body && /^(?:load|error|resize|scroll|unload|beforeunload|hashchange|popstate|pageshow|pagehide|message|online|offline)$/.test(event)
        ? 'window' : `document.querySelector('[data-faber-event="${index}"]')`;
      const callback = `function(event) { if ((function(event) { ${attr.value}\n }).call(this,event) === false) event.preventDefault(); }`;
      const listener = `.addEventListener(${JSON.stringify(event)}, ${callback});`;
      if (get.call(el, 'data-faber-script') !== null) scriptListeners.push(`target${listener}`);
      else if (event === 'load' || event === 'error') {
        const handlers = resources.get(event) ?? { elements: [] };
        if (target === 'window') handlers.window = callback;
        else handlers.elements.push(`[${JSON.stringify(String(index))}, { after: ${classics}, run: ${callback} }]`);
        resources.set(event, handlers);
      }
      // The handler's own place, not one more listener: a script that sets `onclick` later replaces it.
      else listeners.push(`${target}.on${event} = function(event) { ${attr.value}\n };`);
    }
    if (scriptListeners.length) set.call(el, 'data-faber-handlers', scriptListeners.join('\n'));
    const scriptType = get.call(el, 'data-faber-script');
    if (scriptType !== null && scriptType !== 'module') set.call(el, 'data-faber-order', String(++classics));
  }
  if (listeners.length) {
    const script = document.createElement('script');
    set.call(script, 'type', 'application/faber-script');
    set.call(script, 'data-faber-script', 'text/javascript');
    script.textContent = listeners.join('\n').replace(/<\/script/gi, '<\\/script');
    Node.prototype.insertBefore.call(head, script, head.firstChild);
  }
  const policy = Document.prototype.createElement.call(doc, 'meta');
  set.call(policy, 'http-equiv', 'Content-Security-Policy');
  set.call(policy, 'content', library ? VISUAL_CSP.replace("script-src 'unsafe-inline'", `script-src 'unsafe-inline' ${library}`) : live ? VISUAL_LIVE_CSP : VISUAL_CSP);
  Node.prototype.insertBefore.call(head, policy, head.firstChild);
  let early: HTMLScriptElement | undefined;
  if (resources.size) {
    early = Document.prototype.createElement.call(doc, 'script') as HTMLScriptElement;
    set.call(early, 'type', 'application/faber-events');
    set.call(early, 'data-faber-events', '');
    // Capture non-bubbling resource events before parsing their elements, without delaying their requests.
    early.textContent = `(() => {
      let completed = -1, waiting = [];
      const report = window.setTimeout.bind(window);
      const define = Object.defineProperty, describe = Object.getOwnPropertyDescriptor, remove = Reflect.deleteProperty;
      const deliver = (item) => {
        if (item.handler.after > completed) { waiting.push(item); return; }
        const previous = ['target', 'currentTarget'].map((key) => [key, describe(item.event, key)]);
        try {
          // A queued event's native target can change after dispatch; use the element captured with the handler.
          define(item.event, 'target', { value: item.target, configurable: true });
          define(item.event, 'currentTarget', { value: item.target, configurable: true });
          item.handler.run.call(item.target, item.event);
        }
        catch (error) { report(() => { throw error; }, 0); }
        finally {
          try {
            for (const [key, entry] of previous) {
              if (entry) define(item.event, key, entry);
              else remove(item.event, key);
            }
          } catch (error) { report(() => { throw error; }, 0); }
        }
      };
      Object.getOwnPropertyDescriptor(Document.prototype, 'currentScript').get.call(document).faberAdvance = (order) => {
        completed = order;
        const pending = waiting; waiting = [];
        for (const item of pending) deliver(item);
      };
      ${[...resources].map(([event, handlers]) => `(() => {
      const handlers = new Map([${handlers.elements.join(',')}]);
      const get = Element.prototype.getAttribute, lookup = Map.prototype.get;
      const at = Object.getOwnPropertyDescriptor(Event.prototype, 'target').get;
      const page = ${handlers.window ? `{ after: 0, run: ${handlers.window} }` : 'undefined'};
      // Element load events stop at Document; they never reach Window, even during capture.
      document.addEventListener(${JSON.stringify(event)}, function(event) {
        const target = at.call(event);
        const handler = target instanceof Element ? lookup.call(handlers, get.call(target, 'data-faber-event')) : undefined;
        if (handler) deliver({ handler, target, event });
      }, true);
      if (page) window.addEventListener(${JSON.stringify(event)}, function(event) {
        const target = at.call(event);
        if (target === window || target === document) deliver({ handler: page, target: window, event });
      }, true);
    })();`).join('\n')}
    })();`.replace(/<\/script/gi, '<\\/script');
    Node.prototype.insertBefore.call(head, early, policy.nextSibling);
  }
  const loader = Document.prototype.createElement.call(doc, 'script');
  loader.textContent = runtime.replace(/\r\n?/g, '\n');
  Node.prototype.insertBefore.call(head, loader, early ? early.nextSibling : policy.nextSibling);
  return `<!doctype html>${Object.getOwnPropertyDescriptor(Element.prototype, 'outerHTML')!.get!.call(root)}`;
}

/** One frame navigates between versions; the column's lifecycle releases it on back, close or navigation. */
export function VisualPane(props: { answer: VisualAnswer; open: OpenVisual;  /** Inside the file view, which has its own head: the page and nothing around it. */ bare?: boolean;
  /** A page of another folder never uses the web, whatever Settings say. */ offline?: boolean; onBack: () => void; onClose: () => void }) {
  let frame: HTMLIFrameElement | undefined;
  // WebView2 can drop a navigation asked while the frame's previous one still loads, leaving the old page under the new
  // counter: so one navigation at a time, the newest page waits for the frame's load, and a silent one gets a new frame.
  let shown: string | undefined;
  let pending: string | undefined;
  let wanted: string | undefined;
  let retried = false;
  let silent: ReturnType<typeof setTimeout> | undefined;
  const [navigationFailed, setNavigationFailed] = createSignal(false);
  const [rebuilding, setRebuilding] = createSignal(false);
  const retire = () => {
    clearTimeout(silent);
    const old = frame; frame = undefined;
    if (old) { old.src = 'about:blank'; old.remove(); }
  };
  let disposed = false;
  let revision = 0;
  const lease = api.visualOpen();
  const fromFrame = (e: MessageEvent) => {
    if (!frame?.isConnected || e.source !== frame.contentWindow || e.origin !== 'null' || !e.data || typeof e.data !== 'object' || Array.isArray(e.data)) return;
    if (Object.keys(e.data).length !== 1 || !Object.hasOwn(e.data, 'type')) return;
    if (e.data.type === 'faber-visual-escape') props.onClose();
    else if (e.data.type === 'faber-visual-contextmenu') closeMenu();
  };
  window.addEventListener('message', fromFrame);
  const drawing = () => props.answer.versions.some((v) => v.call);
  const [offered, setOffered] = createSignal<string>();
  const unheard = viewChannel(() => (drawing() ? frame : undefined), {
    words: setOffered,
    flood: () => failed(),
  });
  onCleanup(() => {
    unheard();
    disposed = true;
    void lease.then((id) => api.visualClose(id)).catch(() => {});
    window.removeEventListener('message', fromFrame);
    retire();
  });
  const initial = () => props.answer.versions.findIndex((v) => v.messageId === props.open.messageId && v.block === props.open.block && v.file === props.open.file);
  const [picked, setPicked] = createSignal(initial() < 0 ? props.answer.versions.length - 1 : initial());
  // The screen hands the same selection in a new object on every update of the conversation: only another selection moves.
  const open = createMemo(() => props.open, undefined, { equals: sameVisual });
  createEffect(on(open, () => setPicked(initial() < 0 ? props.answer.versions.length - 1 : initial()), { defer: true }));
  const at = () => Math.min(picked(), props.answer.versions.length - 1);
  const version = createMemo(() => props.answer.versions[at()]!, undefined, { equals: (a, b) => a?.messageId === b.messageId && a?.block === b.block && a?.source === b.source && a?.call?.id === b.call?.id });
  createEffect(on(version, () => setOffered(undefined), { defer: true }));
  // Snapshot the saved permission only on opening/switching; changing Settings never discards a page's input.
  const wantedPage = createMemo(() => ({ version: version(), open: open() }), undefined, { equals: (a, b) => a?.version === b.version && a.open === b.open });
  const [page, { refetch }] = createResource(wantedPage, async ({ version }) => {
    const requested = ++revision;
    const id = await lease;
    if (disposed) return undefined;
    // The native response headers choose offline/live from saved Settings; the screen cannot grant it.
    const source = await versionSource(props.open.conversationId, version);
    if (disposed) return undefined;
    if (version.kind === 'view') {
      return api.visualPage(id, requested, visualDocument(viewSource(await wholePage(props.open.conversationId, null, source), themeCss(), await themeFonts(), false)), true);
    }
    if (version.kind === 'mermaid') return api.visualPage(id, requested, visualDocument(mermaidDocument(source, t('visual.mermaidWeb')), true), props.offline);
    const whole = await wholePage(props.open.conversationId, version.file ?? null, source);
    if (disposed) return undefined;
    return api.visualPage(id, requested, visualDocument(whole, true), props.offline);
  });
  createEffect(() => { if (page.error) { retried = false; retire(); } });
  const failed = () => { retried = false; retire(); setNavigationFailed(true); };
  // A page is single-use and a late load of the old frame cannot be told apart, so a navigation that stays silent is
  // retried once in a new frame on a fresh page; a second silence shows the failure, never the old page.
  const watch = () => {
    clearTimeout(silent);
    silent = setTimeout(() => {
      if (retried) return failed();
      retried = true;
      retire();
      void refetch();
      setRebuilding(true);
    }, 15_000);
  };
  // The new frame waits for the newest request, not the retry's own (a switch meanwhile supersedes it).
  createEffect(() => { if (rebuilding() && !page.loading) setRebuilding(false); });
  const go = (url: string) => {
    if (!frame) return;
    pending = url;
    try {
      const target = frame.contentWindow;
      if (!target) throw new Error('missing visual frame');
      target.location.replace(url);
      // Read by the screen checks: which address the pane last asked the frame to open.
      frame.dataset.asked = url;
    } catch {
      return failed();
    }
    watch();
  };
  const created = (el: HTMLIFrameElement) => {
    frame = el;
    shown = undefined;
    pending = wanted = untrack(() => page()!.url);
    watch();
    openFrame(el, wanted);
  };
  const loaded = (e: Event) => {
    // A page that redraws itself (document.open) loads again without a navigation of ours.
    if (e.currentTarget !== frame || pending === undefined || !frame.src) return;
    clearTimeout(silent);
    shown = pending;
    pending = undefined;
    retried = false;
    if (wanted !== shown) go(wanted!);
  };
  createEffect(() => {
    if (page.error) return;
    const next = page();
    if (!next || next.url === wanted) return;
    setNavigationFailed(false);
    if (!frame) return;
    wanted = next.url;
    if (!pending) go(wanted);
  });
  const move = (by: number) => setPicked(Math.max(0, Math.min(at() + by, props.answer.versions.length - 1)));
  return <div class="visual-pane">
    <Show when={!props.bare}><div class="rc-head side-head">
      <button class="iconbtn back" aria-label={t('agent.back')} title={t('agent.back')} onClick={props.onBack}><Icon name="left" /></button>
      <h2 id="running-title" class="display" title={visualName(props.answer)}>{visualName(props.answer)}</h2>
      <button class="iconbtn pane-close" aria-label={t('run.close')} title={t('run.close')} onClick={props.onClose}><Icon name="close" /></button>
    </div></Show>
    <Show when={!drawing() && !props.bare}><div class="visual-toolbar" role="group" aria-label={t('visual.versions')} onKeyDown={(e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); move(e.key === 'ArrowLeft' ? -1 : 1);
    }}>
      <Show when={props.answer.versions.length > 1}><button class="iconbtn visual-prev" aria-label={t('visual.previous')} title={t('visual.previous')} disabled={at() === 0} onClick={() => move(-1)}><Icon name="left" /></button>
      <span class="visual-version num" aria-live="polite">{t('visual.version', { at: at() + 1, count: props.answer.versions.length })}</span>
      <button class="iconbtn visual-next" aria-label={t('visual.next')} title={t('visual.next')} disabled={at() === props.answer.versions.length - 1} onClick={() => move(1)}><Icon name="right" /></button></Show>
      <span class="side-meta">{t(!page.error && !navigationFailed() && page()?.live ? 'visual.live' : 'visual.offline')}</span>
    </div></Show>
    <Show when={!page.error && !navigationFailed()} fallback={<p class="side-meta" role="alert">{t('visual.failed')}</p>}>
      <Show when={page() && !rebuilding()}><iframe ref={created} onLoad={loaded} class="visual-frame" title={visualName(props.answer)} sandbox="allow-scripts" allow="microphone 'none'; camera 'none'" referrerPolicy="no-referrer" /></Show>
    </Show>
    <Offered conversationId={props.open.conversationId} text={offered()} />
  </div>;
}
