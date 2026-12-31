import { createContext, createEffect, createMemo, createResource, createSignal, on, onCleanup, onMount, Show, useContext, type Accessor, type JSX } from 'solid-js';
import { api, type ToolUse } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { showVisual, visualDocument } from './VisualAnswer.tsx';
import { wholePage } from './page-source.ts';
import { cards, liveSlot, openFrame, themeCss, themeFonts, viewSource } from './view-document.ts';
import { useWords, viewChannel } from './view-channel.ts';
import { viewInput, viewPlace, type ViewState } from './view-places.ts';
import type { Message } from './api.ts';
import './show-view.css';

/** Whether any reply of the conversation waits for the person's answer: no view then changes height, wherever it is. */
export const Asking = createContext<Accessor<boolean>>(() => false);
/** The conversation's views as they stand now (`view-places.ts`). */
export const Views = createContext<Accessor<Map<string, ViewState>>>(() => new Map());

const MIN = 40;
/** A view up to WHOLE high shows whole; a taller one is folded at FOLD, with a button that opens the rest in place. */
const WHOLE = 900;
const FOLD = 640;
/** The tallest an opened view gets: past it the side pane scrolls it. */
const MAX = 6000;
const START = 160;
/** How wide a page's small picture is drawn before it is shrunk (show-view.css). */
const PAGE_WIDTH = 1120;
// The last height each place reported, so a place that lets its frame go, or draws again, does not move the thread.
const heights = new Map<string, number>();
// The places the person opened whole, kept for the same reason.
const opened = new Set<string>();

/** A call's input: kept apart from the reply when large (`keep_input`). */
export async function viewHtml(conversationId: string, call: ToolUse): Promise<string> {
  const input = call.detail ? await api.toolDetail(conversationId, call.id) : call.input;
  return String((input as { html?: unknown }).html ?? '');
}

/** A piece of a page over Faber's theme, offline, that says its own height. */
export async function drawnPiece(conversationId: string, html: string): Promise<Drawn> {
  const [whole, fonts] = await Promise.all([wholePage(conversationId, null, html), themeFonts()]);
  return { document: visualDocument(viewSource(whole, themeCss(), fonts, true)) };
}

/** How long new words stand before a click takes them: a page may change its offer just as the person presses. */
export const OFFER_SETTLES = 500;

/** The words a view offers, whole: they reach the message box only by the person's click here, never by the page's own say. */
export function Offered(props: { conversationId: string; text?: string }) {
  let since = 0;
  createEffect(on(() => props.text, () => { since = performance.now(); }));
  return <Show when={props.text}>{(text) =>
    <button type="button" class="btn show-view-use" onClick={() => { if (performance.now() - since >= OFFER_SETTLES) useWords(props.conversationId, text()); }}>
      {t('view.use')} <span>{text()}</span>
    </button>
  }</Show>;
}

/** What a frame is served: the whole document, and which sites it may read from when it is not offline. */
export type Drawn = { document: string; resource?: string };

/** `draw` is what is drawn: another one asks `page` again. `hold` keeps the place's height as it is, so nothing moves under
 * the pointer while the reply asks the person something. With `onOpen` it is a small picture of a whole page, drawn as wide
 * as a window and shrunk: nothing in it takes input, and a press anywhere opens it. */
export function ViewFrame<T extends object>(props: { conversationId: string; place: string; title: string; draw: T; page: (draw: T) => Promise<Drawn | undefined>; hold: boolean; onOpen?: () => void;
  /** Told when a frame starts to draw (null) and how it came out. */ onDrawn?: (draw: T, trouble: string[] | null) => void }) {
  let box!: HTMLDivElement;
  let frame: HTMLIFrameElement | undefined;
  let slot: ReturnType<typeof liveSlot> | undefined;
  const [live, setLive] = createSignal(false);
  // Nothing is offered before the first measure says whether this place draws by itself.
  const [measured, setMeasured] = createSignal(false);
  const [height, setHeight] = createSignal(heights.get(props.place) ?? START);
  const [failed, setFailed] = createSignal(false);
  const [flooded, setFlooded] = createSignal(false);
  const [offered, setOffered] = createSignal<string>();
  const [trouble, setTrouble] = createSignal<string[]>();
  const [whole, setWhole] = createSignal(opened.has(props.place));
  const tall = () => height() > WHOLE;
  const drawn = () => (tall() && !whole() ? FOLD : height());
  let reported: number | undefined;
  let lease: Promise<string> | undefined;
  let revision = 0;
  // Which drawing is under way: one the frame was let go from meanwhile opens no page and holds no lease.
  let turn = 0;
  let retried = false;
  let library = false;
  /** What the frame on the screen draws: the older drawing stays there until the next one is ready. */
  let framed: T | undefined;
  let silent: ReturnType<typeof setTimeout> | undefined;
  const fit = () => {
    if (props.hold || cards() || reported === undefined) return;
    heights.set(props.place, reported);
    setHeight(reported);
  };
  const release = () => {
    turn++;
    clearTimeout(silent);
    if (frame) { frame.src = 'about:blank'; frame = undefined; }
    const held = lease;
    lease = undefined;
    void held?.then((id) => api.visualClose(id)).catch(() => {});
    // An address is served once: the next frame asks for a new one.
    mutate(undefined);
  };
  // The input is read only once the view has a frame. A page is single-use: each drawing, and each return to the screen,
  // is a new frame on a new address.
  const [page, { refetch, mutate }] = createResource(() => (live() && !flooded() ? props.draw : false), async (draw) => {
    const mine = ++turn;
    // Taken before any wait, so an older drawing that arrives late never replaces a newer one.
    const asked = ++revision;
    props.onDrawn?.(draw, null);
    const drawn = await props.page(draw);
    if (mine !== turn || !drawn) return undefined;
    library = !!drawn.resource;
    lease ??= api.visualOpen();
    const id = await lease;
    if (mine !== turn) return undefined;
    const made = await (drawn.resource ? api.visualPage(id, asked, drawn.document, false, { connect: [], resource: [drawn.resource] }) : api.visualPage(id, asked, drawn.document, true));
    return { url: made.url, draw };
  });
  createEffect(on(() => props.draw, () => { setFailed(false); setFlooded(false); setOffered(undefined); setTrouble(undefined); retried = false; }, { defer: true }));
  createEffect(on(() => props.hold || cards() > 0, fit, { defer: true }));
  const shown = () => (live() && !failed() && !flooded() && !page.error ? page.latest : undefined);
  const watch = (el: HTMLIFrameElement, draw: T) => {
    frame = el;
    framed = draw;
    clearTimeout(silent);
    silent = setTimeout(() => {
      if (retried) return setFailed(true);
      retried = true;
      void refetch();
      // The page is made here and drawn offline: one that says nothing for this long was dropped, so it is asked again soon.
    }, retried ? 15_000 : 5_000);
  };
  onCleanup(viewChannel(() => frame, {
    height: (value) => { reported = Math.round(Math.max(MIN, Math.min(MAX, value))); fit(); },
    words: setOffered,
    // A library that did not load is the person's web setting, which the drawing's own words already say.
    trouble: (all, ready) => { if (framed !== props.draw) return; const what = library ? all.filter((each) => !each.includes(' did not load: ')) : all; if (what.length) setTrouble(what); if (ready) props.onDrawn?.(props.draw, what); },
    flood: () => { release(); setFlooded(true); },
  }));
  onMount(() => {
    slot = liveSlot(box, (on) => {
      if (!on) release();
      setLive(on);
    }, () => setMeasured(true));
    onCleanup(slot.dispose);
  });
  onCleanup(release);
  const unfold = () => {
    const on = !whole();
    if (on) opened.add(props.place); else opened.delete(props.place);
    setWhole(on);
    if (!on) box.scrollIntoView({ block: 'nearest' });
  };
  const shrink = (stage: HTMLDivElement) => {
    const watch = new ResizeObserver(([entry]) => stage.style.setProperty('--shrink', String(entry!.contentRect.width / PAGE_WIDTH)));
    watch.observe(stage);
    onCleanup(() => watch.disconnect());
  };
  const again = () => { setFlooded(false); setFailed(false); slot?.claim(); };
  return <div ref={box} class="show-view-box">
    <Show when={!failed() && !page.error && !flooded()} fallback={<p class="side-meta" role="alert" style={{ 'min-height': cards() ? `${drawn()}px` : undefined }}>
      {t('view.failed', { name: props.title })}
      <Show when={flooded()}> <button type="button" class="link" onClick={again}>{t('view.draw')}</button></Show>
    </p>}>
      <div ref={(el) => { if (props.onOpen) shrink(el); }} class="show-view-stage" classList={{ 'show-view-small': !!props.onOpen }} data-folded={tall() && !whole() ? '' : undefined} style={{ height: props.onOpen ? undefined : `${drawn()}px` }} aria-busy={live() && !shown()}>
        <Show when={measured() && !live()}>
          <button type="button" class="btn show-view-draw" aria-label={t('view.drawName', { name: props.title })} onClick={again}>{t('view.draw')}</button>
        </Show>
        <Show when={shown()} keyed>{(next) =>
          <iframe ref={(el) => { watch(el, next.draw); openFrame(el, next.url); }} class="show-view-frame" title={props.title} sandbox="allow-scripts" allow="microphone 'none'; camera 'none'" referrerPolicy="no-referrer"
            inert={!!props.onOpen} tabIndex={props.onOpen ? -1 : undefined} onLoad={(e) => { if (e.currentTarget.src) clearTimeout(silent); }} />
        }</Show>
        <Show when={props.onOpen}><button type="button" class="show-view-open" aria-label={t('view.expand', { name: props.title })} onClick={() => props.onOpen!()} /></Show>
      </div>
      <Show when={tall()}>
        <button type="button" class="btn ghost show-view-more" aria-expanded={whole()} onClick={unfold}>{t(whole() ? 'view.less' : 'view.more')}</button>
      </Show>
      <Show when={props.hold || cards() ? undefined : trouble()}>{(what) => <p class="show-view-trouble" title={what().join('\n')}>
        <span>{t('view.trouble')}</span>{' '}
        <button type="button" class="link" onClick={() => useWords(props.conversationId, t('view.fixWords', { name: props.title, what: what().join('; ') }))}>{t('view.fix')}</button>
      </p>}</Show>
    </Show>
    <Offered conversationId={props.conversationId} text={props.hold || cards() ? undefined : offered()} />
  </div>;
}

function Html(props: { conversationId: string; messageId: string; place: string; viewId: string; draw: ToolUse; title: string; hold: boolean }) {
  // The input of a call still being answered may not be kept yet: it is asked once more.
  // The answer to a call makes it a new object: the same drawing, which stays as it is.
  const draw = createMemo(() => props.draw, undefined, { equals: (a, b) => a.id === b.id });
  const page = async (draw: ToolUse) => drawnPiece(props.conversationId, await viewHtml(props.conversationId, draw)
    .catch(() => new Promise<string>((done, fail) => setTimeout(() => void viewHtml(props.conversationId, draw).then(done, fail), 500))));
  // Only a call that still waits for its answer has someone to tell.
  const said = (draw: ToolUse, trouble: string[] | null) => { if (props.draw.id === draw.id && props.draw.ok === undefined) void api.viewDrawn(props.conversationId, draw.id, trouble).catch(() => {}); };
  const expand = () => showVisual({ conversationId: props.conversationId, answerId: `view:${props.viewId}`, messageId: props.messageId, block: 0, view: props.viewId });
  return <>
    <div class="show-view-head">
      <span class="show-view-title">{props.title}</span>
      <button type="button" class="iconbtn" aria-label={t('view.expand', { name: props.title })} title={t('visual.expand')} onClick={expand}><Icon name="panel" small /></button>
    </div>
    <ViewFrame conversationId={props.conversationId} place={props.place} title={props.title} draw={draw()} page={page} hold={props.hold} onDrawn={said} />
  </>;
}

/** One place of a view in a reply: the drawing if this reply is the last that drew it, else one quiet line. */
export function ShowViewPlace(props: { conversationId: string; message: Message; tool: ToolUse; source: (source: string) => JSX.Element }) {
  const views = useContext(Views);
  const asking = useContext(Asking);
  const id = () => viewInput(props.tool).id!;
  const state = createMemo(() => (viewPlace(props.message, props.tool) ? views().get(id()) : undefined));
  const here = () => !state()!.removed && state()!.messageId === props.message.id;
  return <Show when={state()}>
    <Show when={here()} fallback={<p class="show-view-line">{t(state()!.removed ? 'view.removed' : 'view.moved', { name: state()!.title })}</p>}>
      <section class="show-view" aria-label={state()!.title} data-view={id()}>
        <Show when={viewInput(state()!.draw).source} keyed fallback={
          <Html conversationId={props.conversationId} messageId={props.message.id} viewId={id()} place={`${props.conversationId}|${props.tool.id}`} draw={state()!.draw} title={state()!.title} hold={asking()} />
        }>{(source) => <>
          <div class="show-view-head"><span class="show-view-title">{state()!.title}</span></div>
          {props.source(source)}
        </>}</Show>
      </section>
    </Show>
  </Show>;
}
