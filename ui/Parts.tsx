import { createResource, For, Match, Switch } from 'solid-js';
import { api, type Part } from './api.ts';
import { t } from './i18n.ts';
import { openViewer } from './Viewer.tsx';

/** A picture a tool returned. Its bytes are read while the step is open and let go with it. */
function Picture(props: { conversationId: string; call: string; n: number; part: Extract<Part, { type: 'image' }> }) {
  const [data] = createResource(() => props.part.stored, (stored) => api.toolImage(props.conversationId, props.call, props.n, stored.pages, stored.bytes, stored.hash).catch(() => null));
  return (
    <Switch fallback={<p class="note">{t('step.picture.gone')}</p>}>
      <Match when={data.loading}>{null}</Match>
      <Match when={data()}>{(base64) => (
        <button type="button" class="step-picture" aria-label={t('viewer.open', { name: t('step.picture') })} onClick={(e) => openViewer(e.currentTarget.firstElementChild as HTMLImageElement)}>
          <img data-view alt={t('step.picture')} src={`data:${props.part.mime};base64,${base64()}`} />
        </button>
      )}</Match>
    </Switch>
  );
}

/** What a result held besides words (`Part`), in an opened step. Its words are the step's output, so text is not repeated. */
export function ResultParts(props: { conversationId: string; call: string; parts: Part[] }) {
  return (
    <For each={props.parts}>{(part, n) => (
      <Switch>
        <Match when={part.type === 'image' && part}>{(image) => <Picture conversationId={props.conversationId} call={props.call} n={n()} part={image()} />}</Match>
        <Match when={part.type === 'json' && part}>{(json) => <pre class="step-out">{JSON.stringify(json().value, null, 2)}</pre>}</Match>
        <Match when={(part.type === 'resource' || part.type === 'ui') && part}>{(resource) => (
          <>
            <code class="step-what">{resource().uri}</code>
            <Switch>
              <Match when={(resource() as { text?: string }).text}>{(text) => <pre class="step-out">{text()}</pre>}</Match>
            </Switch>
          </>
        )}</Match>
      </Switch>
    )}</For>
  );
}
