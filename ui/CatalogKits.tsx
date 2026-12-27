import { For, Show, type JSX } from 'solid-js';
import type { ToolRow } from './api.ts';
import { Icon, type GlyphName } from './Glyphs.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { catalogName, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';

/** A kit with the rows it names, in its own order. */
export interface Kit { readonly id: string; readonly rows: readonly ToolRow[] }
/** The one every project gains from: it leads the page. */
const LEAD = 'essential';
const glyphs: Record<string, GlyphName> = {
  essential: 'spark', web: 'globe', roblox: 'gamepad', '3d': 'box', 'web-games': 'dice', mobile: 'phone', documents: 'sheet', launch: 'megaphone',
  video: 'play', audio: 'speaker', godot: 'gamepad', unity: 'layers', unreal: 'bolt', minecraft: 'pick',
};
/** Each kit's own colour, a hue the look brightens or darkens: found again at a glance, never the only sign of anything. */
const hues: Record<string, number> = {
  web: 245, roblox: 25, '3d': 60, 'web-games': 300, mobile: 165, documents: 225, launch: 350, video: 15, audio: 285, godot: 235, unity: 200, unreal: 85, minecraft: 140,
};
const hue = (id: string) => ({ '--kit-hue': `${hues[id] ?? 250}` });
export const kitGlyph = (id: string): GlyphName => glyphs[id] ?? 'layers';
const say = (key: string) => key in en ? t(key as Key) : '';
export const kitName = (id: string) => say(`catalog.kit.${id}`) || id;
export const kitAbout = (id: string) => say(`catalog.kit.${id}.about`);
export const whole = (kit: Kit) => kit.rows.length > 0 && kit.rows.every((row) => row.installed);
/** What leaves with the kit: an item another whole kit also needs stays. */
export const leaving = (kit: Kit, kits: readonly Kit[]) => {
  const needed = new Set(kits.filter((other) => other.id !== kit.id && whole(other)).flatMap((other) => other.rows.map((row) => row.id)));
  return kit.rows.filter((row) => row.installed && !needed.has(row.id));
};

const here = (row: ToolRow) => row.installed && row.enabled !== false;

export interface KitActions {
  /** The kit's items the action fits now. */
  readonly able: (kit: Kit, action: 'install' | 'on') => ToolRow[];
  readonly run: (kit: Kit, action: 'install' | 'on') => void;
  readonly remove: (kit: Kit) => void;
  readonly held: () => boolean;
  /** How far the running batch is, when it is this kit's. */
  readonly progress: (kit: Kit) => { n: number; total: number } | undefined;
}

/** What comes in the kit, by name: what a person already has reads brighter. */
const NAMES = 4;
const Names = (props: { kit: Kit; all?: boolean }) => <span class="kit-list"><For each={props.all ? props.kit.rows : props.kit.rows.slice(0, NAMES)}>{(row) => <span data-lit={here(row) ? '' : undefined}>{catalogName(row.id)}</span>}</For><Show when={!props.all && props.kit.rows.length > NAMES}><span class="kit-more">{t('catalog.kit.names', { n: props.kit.rows.length - NAMES })}</span></Show></span>;
/** One stretch per item, lit once it is here: how far a kit that is only partly here is, without reading a number. */
const Meter = (props: { kit: Kit }) => <Show when={props.kit.rows.some(here) && !props.kit.rows.every(here)}><span class="kit-meter" aria-hidden="true"><For each={props.kit.rows}>{(row) => <span data-lit={here(row) ? '' : undefined} />}</For></span></Show>;
function Buttons(props: { kit: Kit; act: KitActions; lead: boolean }) {
  const missing = () => props.act.able(props.kit, 'install').length;
  const off = () => props.act.able(props.kit, 'on').length;
  const some = () => props.kit.rows.some((row) => row.installed);
  return <Show when={props.act.progress(props.kit)} fallback={<>
    <Show when={missing()}><button type="button" class="btn" classList={{ primary: props.lead, secondary: !props.lead }} data-kit-install disabled={props.act.held()} aria-label={`${t(some() ? 'catalog.kit.rest' : 'catalog.kit.install', { n: missing() })}: ${kitName(props.kit.id)}`} onClick={() => props.act.run(props.kit, 'install')}><Icon name="download" small />{t(some() ? 'catalog.kit.rest' : 'catalog.kit.install', { n: missing() })}</button></Show>
    <Show when={!missing() && off()}><button type="button" class="btn secondary" data-kit-on disabled={props.act.held()} onClick={() => props.act.run(props.kit, 'on')}>{t('catalog.batch.on', { n: off() })}</button></Show>
    <Show when={!missing() && !off() && !whole(props.kit)}><span class="kit-count">{t('catalog.kit.cannot')}</span></Show>
    <Show when={some()}><button type="button" class="btn ghost" data-kit-remove disabled={props.act.held()} aria-label={`${t('catalog.kit.remove')}: ${kitName(props.kit.id)}`} onClick={() => props.act.remove(props.kit)}>{t('catalog.remove')}</button></Show>
  </>}>{(at) => <span class="kit-working" role="status"><StateGlyph state="working" small />{t('catalog.batchWorking', at())}</span>}</Show>;
}
const count = (kit: Kit) => {
  const have = kit.rows.filter((row) => row.installed).length;
  return have === kit.rows.length ? t('catalog.kit.whole') : have ? t('catalog.kit.some', { n: have, total: kit.rows.length }) : t('catalog.kit.size', { n: kit.rows.length });
};

function Card(props: { kit: Kit; act: KitActions; open: (id: string, button: HTMLElement) => void; lead?: boolean }) {
  return <article class="kit" classList={{ 'kit-lead': props.lead }} data-kit={props.kit.id} style={hue(props.kit.id)} data-whole={whole(props.kit) ? '' : undefined}>
    <button type="button" class="kit-open" data-catalog-kit={props.kit.id} onClick={(e) => props.open(`kit:${props.kit.id}`, e.currentTarget)}>
      <span class="kit-head"><span class="kit-mark"><Icon name={kitGlyph(props.kit.id)} /></span><span class="kit-name">{kitName(props.kit.id)}</span></span>
      <span class="kit-about">{kitAbout(props.kit.id)}</span>
      <Names kit={props.kit} all={props.lead} />
    </button>
    <Meter kit={props.kit} />
    <footer class="kit-foot"><span class="kit-count"><Show when={whole(props.kit)}><Icon name="check" small /></Show>{count(props.kit)}{props.lead ? ` · ${t('catalog.kit.everywhere')}` : ''}</span><Buttons kit={props.kit} act={props.act} lead={!!props.lead} /></footer>
  </article>;
}
type Shown = { kits: readonly Kit[]; act: KitActions; open: (id: string, button: HTMLElement) => void };
export const KitGrid = (props: Shown) => <div class="kit-grid"><For each={props.kits}>{(kit) => <Card kit={kit} act={props.act} open={props.open} />}</For></div>;
export function KitCards(props: Shown) {
  const lead = () => props.kits.find((kit) => kit.id === LEAD);
  return <>
    <Show when={lead()}>{(kit) => <Card kit={kit()} act={props.act} open={props.open} lead />}</Show>
    <Show when={props.kits.length > 1 || !lead()}><h2 class="kit-more">{t('catalog.kit.more')}</h2></Show>
    <KitGrid kits={props.kits.filter((kit) => kit.id !== LEAD)} act={props.act} open={props.open} />
  </>;
}
export function KitDetail(props: { kit: Kit; act: KitActions; back: () => void; heading: (el: HTMLHeadingElement) => void; tile: (row: ToolRow) => JSX.Element }) {
  return <article class="kit-detail" data-kit-detail={props.kit.id} style={hue(props.kit.id)}>
    <div class="catalog-return"><button type="button" class="btn" onClick={() => props.back()}><Icon name="left" small />{t('catalog.back')}</button></div>
    <header class="catalog-hero">
      <span class="kit-mark"><Icon name={kitGlyph(props.kit.id)} /></span>
      <div class="catalog-hero-text"><h1 class="display" ref={props.heading} tabindex="-1">{kitName(props.kit.id)}</h1><p class="catalog-meta">{count(props.kit)}</p></div>
      <div class="kit-actions"><Buttons kit={props.kit} act={props.act} lead /></div>
    </header>
    <p class="catalog-intro">{kitAbout(props.kit.id)} {t('catalog.kit.how')}</p>
    <div class="catalog-grid"><For each={props.kit.rows}>{(row) => props.tile(row)}</For></div>
  </article>;
}
