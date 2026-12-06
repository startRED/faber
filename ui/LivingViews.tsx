import { createContext, createResource, createSignal, createUniqueId, For, Index, type JSX, Match, Show, Switch, useContext } from 'solid-js';
import { api, type LivingView, type ViewFact, type ViewNode, type ViewSeen, type VisualPiece } from './api.ts';
import { ageNow, tickWhile } from './foot.ts';
import { t } from './i18n.ts';
import type { Key } from './locales/en.ts';
import { ageOf } from './sidebar.ts';
import { openViewer } from './Viewer.tsx';
import { PieceView } from './VisualPiece.tsx';
import './living-views.css';

// Living views (docs/design/living-views.md): the AI writes them, Faber draws them with its own components under a header the
// AI cannot style. Only the newest `views` event of a conversation is kept; it holds every view whole, with what Faber saw.
const [heard, setHeard] = createSignal<Record<string, LivingView[]>>({});

export function heardViews(conversationId: string, views: LivingView[]): void {
  setHeard((all) => {
    const next = { ...all, [conversationId]: views };
    if (!views.length) delete next[conversationId];
    return next;
  });
}

const NAMED = ['map', 'team', 'compare'];
/** A view's name: a known one in the person's language, any other as the AI wrote it. */
export const viewName = (id: string) => (NAMED.includes(id) ? t(`views.name.${id}` as Key) : id);
const ago = (at: number) => { const a = ageOf(at / 1000, ageNow()); return t(a.key, { n: a.n }); };

/** The conversation's views, one card each, in the order the AI first wrote them; a patch redraws its card in place. */
export function LivingViews(props: { conversationId: string }) {
  const views = () => heard()[props.conversationId] ?? [];
  tickWhile(() => views().length > 0);
  return <Show when={views().length}><div class="living-views"><Index each={views()}>{(view) => <ViewCard view={view()} conversationId={props.conversationId} />}</Index></div></Show>;
}

const Card = createContext<{ conversationId: string; view: () => LivingView }>();
const seenOf = (view: LivingView, fact: ViewFact): ViewSeen => view.facts?.[`${fact.kind}:${fact.id}`] ?? { seen: 'notFound' };

function ViewCard(props: { view: LivingView; conversationId: string }) {
  const uid = createUniqueId();
  return <section class="living-view" data-view={props.view.id} aria-labelledby={`${uid}-name`}>
    <header class="living-view-head">
      <h3 id={`${uid}-name`}>{viewName(props.view.id)}</h3>
      <span>{t('views.byAi')}</span>
      <span class="living-view-age">{ago(props.view.at)}</span>
    </header>
    <div class="living-view-body">
      <Card.Provider value={{ conversationId: props.conversationId, view: () => props.view }}>
        <Show when={props.view.root} fallback={<p class="living-view-empty">{t('views.empty')}</p>}>{(root) => <Node node={root()} />}</Show>
      </Card.Provider>
    </div>
  </section>;
}

/** What Faber itself saw for a fact, marked as Faber's and apart from the AI's words; never a raw id. */
function Fact(props: { fact?: ViewFact }) {
  const card = useContext(Card)!;
  return <Show when={props.fact}>{(fact) => {
    const seen = () => seenOf(card.view(), fact());
    const words = (): string => {
      const s = seen();
      if (s.seen === 'check') {
        const said = t(s.passed === undefined || s.passed === null ? 'views.check.notRun' : s.passed ? 'views.check.passed' : 'views.check.failed');
        return [said, s.at ? ago(s.at) : '', s.changedAfter ? t('views.check.changed') : ''].filter(Boolean).join(' · ');
      }
      if (s.seen === 'files') return t('views.files', { n: s.changed });
      if (s.seen === 'helper') return [s.title, t(`views.helper.${s.state}`)].filter(Boolean).join(' · ');
      return t('views.notFound');
    };
    return <span class="living-view-fact" data-seen={seen().seen} data-result={(() => { const s = seen(); return s.seen === 'check' ? String(s.passed ?? 'none') : undefined; })()}>
      <b>{t('views.seen')}</b>
      <Show when={seen().seen === 'picture' ? seen() as Extract<ViewSeen, { seen: 'picture' }> : undefined} fallback={<span>{words()}</span>}>{(shot) => <Shot call={shot().call} />}</Show>
    </span>;
  }}</Show>;
}

/** A capture Faber kept, drawn small; it opens like every other picture. One that is gone reads "not found". */
function Shot(props: { call: string }) {
  const card = useContext(Card)!;
  const [src] = createResource(() => ({ id: card.conversationId, call: props.call }), ({ id, call }) => api.sitePicture(id, call).catch(() => null));
  return <Show when={src()} fallback={<span>{src.loading ? '' : t('views.notFound')}</span>}>{(url) =>
    <button type="button" class="living-view-shot" aria-label={t('views.picture')} onClick={(e) => openViewer(e.currentTarget.querySelector('img')!, [{ src: url(), alt: t('views.picture') }], 0)}>
      <img src={url()} alt={t('views.picture')} />
    </button>}</Show>;
}

type Of<K extends ViewNode['kind']> = Extract<ViewNode, { kind: K }>;
const is = <K extends ViewNode['kind']>(node: ViewNode, kind: K) => (node.kind === kind ? (node as Of<K>) : undefined);

/** Done is the AI's word: with no check named, or one Faber did not see pass, or files changed since it passed, it reads as
 * the AI's claim, never as a confirmed state. */
export function claim(part: Of<'Part'>, view: LivingView): 'views.unchecked' | 'views.unconfirmed' | undefined {
  if (part.state !== 'done') return undefined;
  if (!part.check) return 'views.unchecked';
  const seen = seenOf(view, part.check);
  return seen.seen !== 'check' || seen.passed !== true || seen.changedAfter ? 'views.unconfirmed' : undefined;
}

function Part(props: { part: Of<'Part'> }) {
  const card = useContext(Card)!;
  return <li class="living-view-part">
    <span class="living-view-name">{props.part.name}</span>
    <span class="living-view-state" data-unconfirmed={claim(props.part, card.view()) ? true : undefined}>{t(claim(props.part, card.view()) ?? `planMap.${props.part.state}`)}</span>
    <Show when={props.part.why}><p>{props.part.why}</p></Show>
    <Show when={props.part.example}><p class="living-view-example">{props.part.example}</p></Show>
    <Fact fact={props.part.check} /><Fact fact={props.part.files} /><Fact fact={props.part.picture} />
  </li>;
}

function Member(props: { member: Of<'Member'> }) {
  return <li class="living-view-member"><b>{props.member.name}</b><span class="living-view-task">{props.member.task}</span><span><Fact fact={props.member.helper} /></span></li>;
}

/** Areas in the order their first part came, each with its parts. */
function areas(parts: ViewNode[]) {
  const groups = new Map<string, Of<'Part'>[]>();
  for (const part of parts) {
    const p = is(part, 'Part');
    if (p) groups.set(p.area, [...(groups.get(p.area) ?? []), p]);
  }
  return [...groups];
}

function Node(props: { node: ViewNode }): JSX.Element {
  const card = useContext(Card)!;
  const node = () => props.node;
  return <Switch>
    <Match when={is(node(), 'Stack')}>{(n) => <div class="living-view-stack"><For each={n().children}>{(child) => <Node node={child} />}</For></div>}</Match>
    <Match when={is(node(), 'Map')}>{(n) => <div class="living-view-map"><For each={areas(n().parts)}>{([area, parts]) =>
      <div class="living-view-area"><h4>{area}</h4><ul><For each={parts}>{(part) => <Part part={part} />}</For></ul></div>}</For></div>}</Match>
    <Match when={is(node(), 'Part')}>{(n) => <ul class="living-view-map"><Part part={n()} /></ul>}</Match>
    <Match when={is(node(), 'Compare')}>{(n) => <figure class="living-view-compare">
      <h4>{n().title}</h4>
      <div class="living-view-slots">
        <div class="living-view-slot"><span>{t('views.before')}</span><Fact fact={n().before} /></div>
        <div class="living-view-slot"><span>{t('views.after')}</span><Fact fact={n().after} /></div>
      </div>
      <Show when={n().note}><figcaption>{n().note}</figcaption></Show>
    </figure>}</Match>
    <Match when={is(node(), 'Team')}>{(n) => <ul class="living-view-team"><For each={n().members}>{(m) => <Show when={is(m, 'Member')}>{(member) => <Member member={member()} />}</Show>}</For></ul>}</Match>
    <Match when={is(node(), 'Member')}>{(n) => <ul class="living-view-team"><Member member={n()} /></ul>}</Match>
    <Match when={is(node(), 'Piece')}>{(n) => {
      const data = n().data;
      const value = data.type === 'calculation' ? data.value : data.type === 'checklist' ? data.items.map(() => false) : ['tabs', 'steps', 'form'].includes(data.type) ? 0 : null;
      const piece: VisualPiece = { messageId: `view:${card.view().id}:${node().id ?? ''}`, block: -1, start: 0, end: 0, data, value };
      // A view has no action control: the piece is drawn as today, its controls off and nothing saved.
      return <fieldset class="md living-view-piece" disabled><PieceView piece={piece} conversationId={card.conversationId} /></fieldset>;
    }}</Match>
  </Switch>;
}

// ---------------------------------------------------------------------------------------------------------------------
// The `faber-view` blocks of a reply's text: hidden, and one whose patch changed its view leaves a quiet line where it stood.

const FENCE = /^ {0,3}(`{3,}|~{3,})([^\r\n]*?)\r?$/gm;

/** The blocks in `text`, as ranges; an unfinished one (still streaming, or cut off) runs to the end and is not closed. Any
 * other fenced block is skipped whole: a `faber-view` fence inside it is its text, as the engine reads it. */
export function viewBlocks(text: string): { start: number; end: number; id: string; closed: boolean }[] {
  const found: { start: number; end: number; id: string; closed: boolean }[] = [];
  FENCE.lastIndex = 0;
  for (let open = FENCE.exec(text); open; open = FENCE.exec(text)) {
    const [fence, info] = [open[1]!, open[2]!.trim()];
    // A backtick fence's info has no backtick; such a line is not a fence.
    if (fence[0] === '`' && info.includes('`')) continue;
    const close = new RegExp(`\\n {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*(?:\\r?\\n|$)`, 'g');
    close.lastIndex = open.index + open[0].length;
    const shut = close.exec(text);
    const end = shut ? shut.index + shut[0].length : text.length;
    const words = info.split(/\s+/);
    if (words[0] === 'faber-view') found.push({ start: open.index, end, id: words[1] || 'main', closed: !!shut });
    FENCE.lastIndex = end;
  }
  return found;
}

/** A reply's words without its view blocks, as Copy takes them: a view is Faber's drawing, its source the AI's code. */
export const withoutViews = (text: string) => viewBlocks(text).reduceRight((rest, block) => rest.slice(0, block.start) + rest.slice(block.end), text);

/** Splits a text part around its view blocks. */
export function splitViews<P extends { text: string; offset: number }>(part: P): (P & { view?: { id: string; closed: boolean } })[] {
  const blocks = viewBlocks(part.text);
  if (!blocks.length) return [part];
  const out: (P & { view?: { id: string; closed: boolean } })[] = [];
  let at = 0;
  for (const block of blocks) {
    if (block.start > at) out.push({ ...part, text: part.text.slice(at, block.start), offset: part.offset + at });
    out.push({ ...part, text: '', offset: part.offset + block.start, view: { id: block.id, closed: block.closed } });
    at = block.end;
  }
  if (at < part.text.length) out.push({ ...part, text: part.text.slice(at), offset: part.offset + at });
  return out;
}

/** Shown only where the engine says this message's patch changed the view; a refused or cut-off block leaves nothing. */
export function ViewLine(props: { id: string; conversationId: string; messageId: string }) {
  const changed = () => (heard()[props.conversationId] ?? []).some((view) => view.id === props.id && view.changedBy?.includes(props.messageId));
  return <Show when={changed()}><p class="living-view-line">{t('views.updated', { name: viewName(props.id) })}</p></Show>;
}
