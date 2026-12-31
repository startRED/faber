import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import type { ToolRow } from './api.ts';
import { credit, isSkill, shortOf, unavailable } from './catalog-rows.tsx';
import { Icon, type GlyphName } from './Glyphs.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { catalogName, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';

/** A kit with the rows it names, in its own order. */
export interface Kit { readonly id: string; readonly rows: readonly ToolRow[] }
/** The one every project gains from: while it is missing it comes first. */
export const LEAD = 'essential';
const glyphs: Record<string, GlyphName> = {
  essential: 'spark', web: 'globe', design: 'palette', code: 'changes', roblox: 'gamepad', '3d': 'box', 'web-games': 'dice', mobile: 'phone', documents: 'sheet', launch: 'megaphone',
  video: 'play', audio: 'speaker', godot: 'gamepad', unity: 'layers', unreal: 'bolt', minecraft: 'pick',
};
/** Each kit's own colour, a hue the look brightens or darkens: found again at a glance, never the only sign of anything. */
const hues: Record<string, number> = {
  web: 245, design: 325, code: 110, roblox: 25, '3d': 60, 'web-games': 300, mobile: 165, documents: 225, launch: 350, video: 15, audio: 285, godot: 235, unity: 200, unreal: 85, minecraft: 140,
};
const hue = (id: string) => ({ '--kit-hue': `${hues[id] ?? 250}` });
export const kitGlyph = (id: string): GlyphName => glyphs[id] ?? 'layers';
const say = (key: string) => key in en ? t(key as Key) : '';
export const kitName = (id: string) => say(`catalog.kit.${id}`) || id;
export const kitAbout = (id: string) => say(`catalog.kit.${id}.about`);
/** The same in a few words, for its folder. */
const kitShort = (id: string) => say(`catalog.kit.${id}.short`);
/** An item's name without the kit's own, which the person already reads above the list: "Physics in Godot" is "Physics" there. */
export const nameWithin = (name: string, kit: string) => {
  const plain = kit.replace(/[^\p{L}\p{N} ]/gu, '');
  const short = name.replace(new RegExp(`(?: (?:no|do|de|en|dans|sur|in|auf|on|for))? ${plain}$|^${plain}[ -]`, 'u'), '');
  return short.charAt(0).toUpperCase() + short.slice(1);
};
/** Something to ask for that this kit does well, in a person's words. */
const kitTry = (id: string) => say(`catalog.kit.${id}.try`);
export const whole = (kit: Kit) => kit.rows.length > 0 && kit.rows.every((row) => row.installed);
const some = (kit: Kit) => kit.rows.some((row) => row.installed);
/** Skills that download their author's own program the first time they are used. */
const FETCHES = new Set(['impeccable', 'reverse-engineer-anything']);
/** What leaves with the kit: an item another whole kit also needs stays. */
export const leaving = (kit: Kit, kits: readonly Kit[]) => {
  const needed = new Set(kits.filter((other) => other.id !== kit.id && whole(other)).flatMap((other) => other.rows.map((row) => row.id)));
  return kit.rows.filter((row) => row.installed && !needed.has(row.id));
};

export interface KitActions {
  /** The kit's items the action fits now. */
  readonly able: (kit: Kit, action: 'install' | 'on') => ToolRow[];
  /** Without a list, everything it fits. */
  readonly run: (kit: Kit, action: 'install' | 'on', only?: readonly string[]) => void;
  readonly remove: (kit: Kit) => void;
  readonly held: () => boolean;
  /** Whether the running batch is this kit's. */
  readonly working: (kit: Kit) => boolean;
}

/** The one next step of a kit, and on its page also what takes it away. `only` is what the person left ticked. */
function Buttons(props: { kit: Kit; act: KitActions; main?: boolean; page?: boolean; only?: readonly string[] }) {
  const able = () => props.act.able(props.kit, 'install').length;
  const missing = () => props.only?.length ?? able();
  const off = () => props.act.able(props.kit, 'on').length;
  const install = () => !missing() ? t('catalog.install') : missing() < able() || props.only && !some(props.kit) ? t('catalog.kit.these', { n: missing() })
    : t(props.main ? some(props.kit) ? 'catalog.kit.rest' : 'catalog.kit.install' : some(props.kit) ? 'catalog.kit.finish' : 'catalog.install', { n: missing() });
  return <Show when={props.act.working(props.kit)} fallback={<>
    <Show when={props.page && some(props.kit)}><button type="button" class="btn ghost" data-kit-remove disabled={props.act.held()} aria-label={`${t('catalog.kit.remove')}: ${kitName(props.kit.id)}`} onClick={() => props.act.remove(props.kit)}>{t('catalog.remove')}</button></Show>
    <Show when={able()}><button type="button" class="btn" classList={{ primary: props.main, secondary: !props.main }} data-kit-install disabled={props.act.held() || !missing()} aria-label={`${install()}: ${kitName(props.kit.id)}`} onClick={() => props.act.run(props.kit, 'install', props.only)}>{install()}</button></Show>
    <Show when={props.main && !able() && off()}><button type="button" class="btn secondary" data-kit-on disabled={props.act.held()} onClick={() => props.act.run(props.kit, 'on')}>{t('catalog.batch.on', { n: off() })}</button></Show>
  </>}><span class="kit-working" role="status"><StateGlyph state="working" small />{t('catalog.downloading')}</span></Show>;
}
const count = (kit: Kit) => {
  const have = kit.rows.filter((row) => row.installed).length;
  return have === kit.rows.length ? t('catalog.kit.whole') : have ? t('catalog.kit.some', { n: have, total: kit.rows.length }) : t('catalog.kit.size', { n: kit.rows.length });
};

type Open = (id: string, button: HTMLElement) => void;
function Row(props: { kit: Kit; act: KitActions; open: Open }) {
  return <li class="kit" data-kit={props.kit.id} style={hue(props.kit.id)} data-whole={whole(props.kit) ? '' : undefined}>
    <button type="button" class="kit-open" data-catalog-kit={props.kit.id} onClick={(e) => props.open(`kit:${props.kit.id}`, e.currentTarget)}>
      <Icon name={kitGlyph(props.kit.id)} />
      <span class="kit-text"><span class="kit-name">{kitName(props.kit.id)}</span><span class="kit-about">{kitAbout(props.kit.id)}</span></span>
    </button>
    <Show when={some(props.kit) && !whole(props.kit) && !props.act.working(props.kit)}><span class="kit-count">{t('catalog.kit.part', { n: props.kit.rows.filter((row) => row.installed).length, total: props.kit.rows.length })}</span></Show>
    <Show when={whole(props.kit) && !props.act.working(props.kit)}><span class="kit-working" data-kit-whole><Icon name="check" small />{t('catalog.kit.whole')}</span></Show>
    <Buttons kit={props.kit} act={props.act} />
  </li>;
}
export const KitRows = (props: { kits: readonly Kit[]; act: KitActions; open: Open }) => <ul class="kit-rows"><For each={props.kits}>{(kit) => <Row kit={kit} act={props.act} open={props.open} />}</For></ul>;

const Folder = (props: { id: string }) => <span class="kit-folder" aria-hidden="true"><Icon name={kitGlyph(props.id)} /></span>;

function Card(props: { kit: Kit; act: KitActions; on: boolean; choose: (button: HTMLElement) => void }) {
  const have = () => props.kit.rows.filter((row) => row.installed).length;
  return <li data-kit={props.kit.id} style={hue(props.kit.id)} data-whole={whole(props.kit) ? '' : undefined}>
    <button type="button" class="kit-card" data-catalog-kit={props.kit.id} aria-pressed={props.on} onClick={(e) => props.choose(e.currentTarget)}>
      <Folder id={props.kit.id} />
      <span class="kit-text"><span class="kit-name">{kitName(props.kit.id)}</span>
        <Show when={props.act.working(props.kit)} fallback={<Show when={have()} fallback={<span class="kit-about">{kitShort(props.kit.id)}</span>}>
          <span class="kit-about kit-have"><Show when={whole(props.kit)} fallback={<span class="kit-pips" aria-hidden="true"><For each={props.kit.rows}>{(_, i) => <i data-on={i() < have() ? '' : undefined} />}</For></span>}><Icon name="check" small /></Show>{count(props.kit)}</span></Show>}>
          <span class="kit-about kit-have"><StateGlyph state="working" small />{t('catalog.downloading')}</span></Show></span>
    </button>
  </li>;
}

/** The chosen kit beside the folders: what the AI learns with it, each one to leave out or to read first, and its one button. */
function Pane(props: { kit: Kit; act: KitActions; open: Open; use?: (text: string) => void }) {
  const [out, setOut] = createSignal<readonly string[]>([]);
  const able = createMemo(() => props.act.able(props.kit, 'install').map((row) => row.id));
  // What waits its turn while the kit installs stays ticked.
  const ticked = (row: ToolRow) => !out().includes(row.id) && (able().includes(row.id) || props.act.working(props.kit) && !unavailable(row));
  const only = () => able().filter((id) => !out().includes(id));
  return <>
    <header><Folder id={props.kit.id} /><div><h2 class="display">{kitName(props.kit.id)}</h2><p>{count(props.kit)}</p></div></header>
    <div class="kit-pane-body">
    <h3>{t('catalog.kit.learns')}<Show when={able().length > 1}><small>{t('catalog.kit.untick')}</small></Show></h3>
    <ul><For each={props.kit.rows}>{(row) => {
      const words = () => <span><b>{nameWithin(catalogName(row.id), kitName(props.kit.id))}</b><small>{shortOf(row)}</small><small class="catalog-credit">{credit(row)}</small></span>;
      return <li data-kit-item={row.id}>
        <Show when={row.installed} fallback={<label><input type="checkbox" class="change-tick" checked={ticked(row)} disabled={!able().includes(row.id) || props.act.held()}
          onChange={(e) => { const on = e.currentTarget.checked; setOut((list) => on ? list.filter((id) => id !== row.id) : [...list, row.id]); }} />{words()}</label>}>
          <div><Icon name="check" small />{words()}</div></Show>
        <button type="button" class="iconbtn" data-kit-read={row.id} aria-label={t('catalog.kit.read', { name: catalogName(row.id) })} title={t('catalog.kit.read', { name: catalogName(row.id) })} onClick={(e) => props.open(row.id, e.currentTarget)}><Icon name="right" small /></button>
      </li>; }}</For></ul>
    <Show when={kitTry(props.kit.id)}><h3>{t('catalog.try')}</h3>
      <Show when={props.use && some(props.kit)} fallback={<p class="kit-ask">{kitTry(props.kit.id)}</p>}>
        <button type="button" class="catalog-try" data-kit-try onClick={() => props.use!(kitTry(props.kit.id))}><span>{kitTry(props.kit.id)}</span><Icon name="right" small /></button></Show></Show>
    <button type="button" class="link" data-kit-page={props.kit.id} onClick={(e) => props.open(`kit:${props.kit.id}`, e.currentTarget)}>{t('catalog.kit.page')}</button>
    </div>
    <footer><Buttons kit={props.kit} act={props.act} main only={only()} />
      <Show when={!whole(props.kit) && !able().length && !props.act.working(props.kit)}><p class="hint">{t('catalog.kit.cannot')}</p></Show>
      <Show when={able().length && !props.act.working(props.kit) && props.kit.rows.every((row) => row.installed || isSkill(row) && !row.runtime && !FETCHES.has(row.id))}><p class="hint" data-kit-safe>{t('catalog.kit.safe')}</p></Show>
      <Show when={whole(props.kit)}><p class="kit-working"><Icon name="check" small />{t('catalog.kit.whole')}</p></Show></footer>
  </>;
}

/** The kits as the first screen shows them: folders, and the chosen one open beside them. Their order is decided when the
    person arrives, so none moves under the pointer while it installs; what was whole then waits folded in one line. */
export function KitShelf(props: { kits: readonly Kit[]; act: KitActions; open: Open; use?: (text: string) => void; chosen: string | undefined; choose: (id: string) => void }) {
  let pane: HTMLElement | undefined;
  const before = createMemo<ReadonlySet<string> | undefined>((had) => had ?? (props.kits.length ? new Set(props.kits.filter(whole).map((kit) => kit.id)) : undefined));
  const settled = (kit: Kit) => whole(kit) && !!before()?.has(kit.id);
  const order = createMemo<readonly string[]>((had) => {
    if (had.length) return had;
    const place = (kit: Kit) => kit.id === LEAD ? 0 : some(kit) ? 1 : 2;
    return [...props.kits].sort((a, b) => place(a) - place(b)).map((kit) => kit.id);
  }, []);
  const sorted = createMemo(() => [...props.kits].sort((a, b) => order().indexOf(a.id) - order().indexOf(b.id)));
  const rest = () => sorted().filter((kit) => !settled(kit));
  const done = () => sorted().filter(settled);
  const shown = createMemo(() => props.kits.find((kit) => kit.id === props.chosen) ?? rest()[0] ?? sorted()[0]);
  // Too narrow for two columns, the folder opens the kit's own page.
  const choose = (kit: Kit, button: HTMLElement) => { if (pane?.offsetParent) props.choose(kit.id); else props.open(`kit:${kit.id}`, button); };
  const cards = (kits: readonly Kit[]) => <ul class="kit-cards"><For each={kits}>{(kit) => <Card kit={kit} act={props.act} on={shown()?.id === kit.id} choose={(button) => choose(kit, button)} />}</For></ul>;
  return <section class="kit-desk" data-kit-shelf>
    <div><h2>{t('catalog.kit.more')}</h2><p class="catalog-intro">{t('catalog.intro')}</p>
      <Show when={rest().length}>{cards(rest())}</Show>
      <Show when={done().length}><details class="catalog-fold" data-kit-done><summary><Icon name="right" small /><span>{t('catalog.kit.done')}</span><span class="hint">{done().map((kit) => kitName(kit.id)).join(', ')}</span></summary>{cards(done())}</details></Show></div>
    <section class="kit-pane" ref={(el) => (pane = el)} aria-label={kitName(shown()?.id ?? '')} data-kit-pane={shown()?.id} style={hue(shown()?.id ?? '')}>
      <Show when={shown()?.id} keyed>{(_) => <Pane kit={shown()!} act={props.act} open={props.open} use={props.use} />}</Show></section>
  </section>;
}

export function KitDetail(props: { kit: Kit; act: KitActions; back: () => void; backTo: string; heading: (el: HTMLHeadingElement) => void; row: (row: ToolRow) => JSX.Element; use?: (text: string) => void; children?: JSX.Element }) {
  return <article class="catalog-page" data-kit-detail={props.kit.id} style={hue(props.kit.id)}>
    <div class="catalog-return"><button type="button" class="btn ghost" onClick={() => props.back()}><Icon name="left" small />{props.backTo}</button></div>
    <header class="catalog-hero kit-hero">
      <Icon name={kitGlyph(props.kit.id)} />
      <div class="catalog-hero-text"><h1 class="display" ref={props.heading} tabindex="-1">{kitName(props.kit.id)}</h1><p class="catalog-meta">{count(props.kit)}</p></div>
      <div class="catalog-hero-actions"><Buttons kit={props.kit} act={props.act} main page /></div>
    </header>
    <p class="catalog-lead">{kitAbout(props.kit.id)} {t('catalog.kit.how')}</p>
    <Show when={!whole(props.kit) && !props.act.able(props.kit, 'install').length && !props.act.working(props.kit)}><p class="hint">{t('catalog.kit.cannot')}</p></Show>
    <Show when={props.use && some(props.kit) && kitTry(props.kit.id)}><h2>{t('catalog.try')}</h2><button type="button" class="catalog-try" data-kit-try onClick={() => props.use!(kitTry(props.kit.id))}><span>{kitTry(props.kit.id)}</span><Icon name="right" small /></button></Show>
    <h2>{t('catalog.kit.inside')}</h2>
    <ul class="catalog-rows"><For each={props.kit.rows}>{(row) => props.row(row)}</For></ul>
    {props.children}
  </article>;
}
