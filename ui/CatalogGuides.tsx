import { createResource, createSignal, For, Show } from 'solid-js';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import type { Key } from './locales/en.ts';
import { findWords } from './find-words.ts';
import { asks, CREATE, keepSkill, keptSkill, NEW } from './skill-draft.ts';

// Only Faber's own shipped guides. Load the instructions when a person opens one.
const files = import.meta.glob<string>('../src/projects/guide/skills/*/SKILL.md', { query: '?raw', import: 'default' });
const guides = Object.entries(files).map(([path, read]) => ({ id: path.split('/').at(-2)!, read }));
guides.push({ id: 'guide', read: async () => (await import('../src/projects/guide/guide.md?raw')).default });
type Guide = typeof guides[number];
const title = (guide: Guide) => t(`catalog.guide.${guide.id}` as Key);
const about = (guide: Guide) => t(`catalog.guideAbout.${guide.id}` as Key);
export const matchingGuides = (query: string) => findWords(guides, query, (guide) => `${title(guide)} ${about(guide)} ${guide.id} Faber`);

type Open = (page: 'create' | 'edit:' | 'ready', button: HTMLElement) => void;
function Instructions(props: { guide: Guide; open: Open }) {
  const [read, { refetch }] = createResource(async () => {
    try {
      const text = (await props.guide.read()).replace(/\r\n/g, '\n');
      const body = text.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
      return { body, use: text.match(/^description: (.+)$/m)?.[1] ?? title(props.guide) };
    } catch { return undefined; }
  });
  const [started, setStarted] = createSignal(false);
  const pending = () => asks[CREATE]?.state === 'working' || asks[CREATE]?.state === 'ready';
  const copy = (button: HTMLElement) => {
    if (pending()) return;
    if (keptSkill(NEW)) { setStarted(true); return; }
    const name = `${title(props.guide)} (${t('brand.name')})`;
    // A failed disk write still leaves the draft in the editor's in-memory store.
    keepSkill(NEW, { name, ...read()!, files: {}, base: null });
    props.open('edit:', button);
  };
  return <Show when={!read.loading} fallback={<p role="status">{t('skill.reading')}</p>}>
    <Show when={read()} fallback={<p role="alert">{t('error.tools.own.read')} <button class="link" onClick={() => void refetch()}>{t('catalog.retry')}</button></p>}>
      <div class="catalog-actions"><button type="button" class="btn secondary" data-guide-copy disabled={pending()} onClick={(e) => copy(e.currentTarget)}>{t('catalog.guideCopy')}</button>
        <Show when={started()}><span role="alert">{t('skill.started.first')}</span></Show>
        <Show when={started() || pending()}><button type="button" class="link" data-guide-resume onClick={(e) => props.open(asks[CREATE]?.state === 'ready' ? 'ready' : 'create', e.currentTarget)}>{t(asks[CREATE]?.state === 'ready' ? 'skill.create.read' : pending() ? 'skill.create.title' : 'skill.started.go')}</button></Show>
      </div>
      <pre class="catalog-instructions" tabindex="0" lang="en">{read()?.use}{'\n\n'}{read()?.body}</pre>
    </Show>
  </Show>;
}

export function CatalogGuides(props: { guides: readonly Guide[]; open: Open }) {
  return <section class="catalog-section catalog-guides" data-catalog-guides>
    <h2>{t('catalog.guides')}</h2><p class="hint">{t('catalog.guideNote')}</p>
    <div class="catalog-guide-list"><For each={props.guides}>{(guide) => {
      const [open, setOpen] = createSignal(false);
      return <details class="catalog-fold" data-catalog-guide={guide.id} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary><Icon name="right" small /><span>{title(guide)}</span><span class="hint">{about(guide)}</span></summary>
        <Show when={open()}><Instructions guide={guide} open={props.open} /></Show>
      </details>;
    }}</For></div>
  </section>;
}
