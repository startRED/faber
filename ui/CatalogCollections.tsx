import { For, Show } from 'solid-js';
import type { ToolRow } from './api.ts';
import { CatalogArt } from './CatalogArt.tsx';
import { t } from './i18n.ts';

// Editorial choices only. Availability, requirements and installation come from the same live rows as single items.
export const collections = [
  { id: 'everyday', light: ['humanizer', 'pm-summarize-meeting', 'grill-me'], extra: ['copy-editing', 'pm-pre-mortem', 'skill-creator'] },
  { id: 'develop', light: ['writing-plans', 'systematic-debugging', 'test-driven-development', 'ponytail'], extra: ['receiving-code-review', 'improve-codebase-architecture', 'skill-creator', 'context7'] },
  { id: 'interface', light: ['emil-design-eng', 'break-ui'], extra: ['design-taste-frontend', 'animate', 'animation-performance', 'frontend-design'] },
  { id: 'site', light: ['break-ui', 'systematic-debugging'], extra: ['playwright-mcp', 'chrome-devtools', 'marketing-seo-audit'] },
  { id: 'games', light: ['game-prototype-fast', 'game-feel', 'game-performance-optimization'], extra: ['game-camera-systems', 'game-input-systems', 'game-level-design', 'game-save-systems'] },
  { id: 'roblox', light: ['roblox-luau', 'roblox-ui'], extra: ['roblox-world-building', 'roblox-characters', 'roblox-datastores', 'roblox-networking', 'roblox-physics'] },
  { id: 'media', light: ['animate', 'gsap-core'], extra: ['stageshow', 'faster-whisper', 'chatterbox-multilingual', 'kenney-interface-sounds'] },
  { id: 'product', light: ['create-prd', 'pm-prioritize-features', 'pm-pre-mortem'], extra: ['pm-interview-script', 'market-sizing', 'pm-release-notes'] },
] as const;

export type Collection = typeof collections[number];
export const packName = (pack: Collection) => t(`catalog.pack.${pack.id}`);
export const packSummary = (pack: Collection) => t(`catalog.pack.${pack.id}.summary`);
export const packExample = (pack: Collection) => t(`catalog.pack.${pack.id}.example`);
export const contains = (pack: Collection, id: string) => pack.light.some((key) => key === id) || pack.extra.some((key) => key === id);
export const members = (pack: Collection, rows: ToolRow[]) => [...pack.light, ...pack.extra]
  .map((id) => rows.find((row) => row.id === id)).filter((row): row is ToolRow => !!row);
export const installedCount = (rows: ToolRow[]) => t('catalog.pack.owned', { n: rows.filter((row) => row.installed).length, total: rows.length });

export function CollectionCards(props: {
  packs: readonly Collection[];
  rows: ToolRow[];
  open: (pack: Collection) => void;
  showAll?: () => void;
}) {
  return <section class="catalog-collections">
    <Show when={props.showAll}>
      <div class="catalog-group-head">
        <h2>{t('catalog.collections')}</h2>
        <Show when={props.packs.length > 3}>
          <button class="btn ghost" onClick={props.showAll}>{t('catalog.pack.all', { n: props.packs.length })}</button>
        </Show>
      </div>
    </Show>
    <div class="collection-grid">
      <For each={props.showAll ? props.packs.slice(0, 3) : props.packs}>{(pack) =>
        <button class="collection-cover" data-collection={pack.id} onClick={() => props.open(pack)}>
          <CatalogArt pack={pack.id} />
          <span class="collection-name">{packName(pack)}</span>
          <span class="catalog-description">{packSummary(pack)}</span>
          <span class="collection-foot">
            <span>{installedCount(members(pack, props.rows))}</span>
            <span>{t('catalog.pack.choose')}</span>
          </span>
        </button>}
      </For>
    </div>
  </section>;
}
