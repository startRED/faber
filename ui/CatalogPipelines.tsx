import { createSignal, For, Show } from 'solid-js';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { matches } from './sidebar.ts';

const pipelines = [
  { id: 'concept', icon: 'dice' },
  { id: 'production', icon: 'gamepad' },
  { id: 'art3d', icon: 'layers' },
  { id: 'playtest', icon: 'flask' },
  { id: 'launch', icon: 'megaphone' },
] as const;
type Pipeline = typeof pipelines[number];

export const catalogPipeline = (selection: string | undefined) => pipelines.find((pipeline) => `pipeline:${pipeline.id}` === selection);
const title = (pipeline: Pipeline) => t(`catalog.pipeline.${pipeline.id}.title`);
const summary = (pipeline: Pipeline) => t(`catalog.pipeline.${pipeline.id}.summary`);
const request = (pipeline: Pipeline) => t(`catalog.pipeline.${pipeline.id}.prompt`);
export const matchingPipelines = (search: string) => pipelines.filter((pipeline) => matches(`${title(pipeline)} ${summary(pipeline)} ${request(pipeline)}`, search));

export function CatalogPipelineRows(props: { visible: readonly Pipeline[]; open: (id: string, button: HTMLButtonElement) => void }) {
  return <section class="catalog-section" data-pipelines>
    <h2>{t('catalog.pipelines')}</h2><p class="hint">{t('catalog.pipelinesNote')}</p>
    <ul class="catalog-rows"><For each={props.visible}>{(pipeline) => <li class="catalog-row">
      <button type="button" class="catalog-card" data-catalog-pipeline={pipeline.id} onClick={(e) => props.open(`pipeline:${pipeline.id}`, e.currentTarget)}>
        <span class="catalog-icon"><Icon name={pipeline.icon} small /></span>
        <span class="catalog-identity"><span class="catalog-name">{title(pipeline)}</span><span class="catalog-credit">{t('brand.name')}</span></span><span class="catalog-description">{summary(pipeline)}</span>
      </button><Icon name="right" small />
    </li>}</For></ul>
  </section>;
}

export function CatalogPipelineDetail(props: { pipeline: Pipeline; back: () => void; backTo: string; use?: (text: string) => void; heading: (element: HTMLHeadingElement) => void }) {
  const [copyState, setCopyState] = createSignal<'copying' | 'copied' | 'failed'>();
  const prompt = () => request(props.pipeline);
  let field: HTMLTextAreaElement | undefined;
  const copy = async () => {
    if (copyState() === 'copying') return;
    setCopyState('copying');
    try {
      await navigator.clipboard.writeText(prompt());
      setCopyState('copied');
    } catch {
      setCopyState('failed');
      if (field?.isConnected) { field.focus(); field.select(); }
    }
  };
  return <article class="catalog-page" data-pipeline-detail>
    <div class="catalog-return"><button type="button" class="btn ghost" onClick={() => props.back()}><Icon name="left" small />{props.backTo}</button></div>
    <header class="catalog-hero">
      <Icon name={props.pipeline.icon} />
      <div class="catalog-hero-text"><h1 class="display" ref={props.heading} tabindex="-1">{title(props.pipeline)}</h1><p class="catalog-meta">{t('catalog.pipelines')} · {t('brand.name')}</p></div>
    </header>
    <p class="catalog-lead">{summary(props.pipeline)}</p>
    <h2>{t('catalog.pipeline.promptLabel')}</h2>
    <p class="hint">{t('catalog.pipeline.use')}</p>
    <textarea class="field catalog-prompt" data-pipeline-prompt ref={(el) => (field = el)} readOnly value={prompt()} aria-label={t('catalog.pipeline.promptLabel')} />
    <div class="catalog-actions">
      <Show when={props.use}><button type="button" class="btn primary" data-pipeline-use onClick={() => props.use!(prompt())}><Icon name="chat" small />{t('catalog.use')}</button></Show>
      <button type="button" class="btn secondary" data-pipeline-copy disabled={copyState() === 'copying'} onClick={() => void copy()}>
        <Icon name="copy" small />{t('catalog.pipeline.copy')}
      </button>
      <Show when={copyState() === 'copied' || copyState() === 'failed'}>
        <span role="status" data-pipeline-copy-state>{t(copyState() === 'copied' ? 'answer.copied' : 'catalog.pipeline.copyFailed')}</span>
      </Show>
    </div>
  </article>;
}
