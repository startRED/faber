import { createResource, createSignal, Index, Show } from 'solid-js';
import { api, type SentPart } from './api.ts';
import { failureText, t } from './i18n.ts';

const known = <T extends string>(list: readonly T[], value: string): value is T => (list as readonly string[]).includes(value);
const MODES = ['ask', 'acceptEdits', 'plan', 'auto', 'dontAsk'] as const;
const TOOLS = ['helpers', 'browser', 'conversations', 'checks', 'plan', 'commands', 'views'] as const;

function label(part: SentPart): string {
  const name = part.name ?? '';
  if (part.kind === 'server') return t('sent.kind.server', { name });
  if (part.kind === 'skills') return name ? t('sent.kind.skillList', { list: name }) : t('sent.kind.skills');
  if (part.kind === 'faberTools') return t('sent.kind.faberTools', { list: name.split(',').map((tool) => known(TOOLS, tool) ? t(`sent.tool.${tool}`) : tool).join(', ') });
  if (part.kind === 'mode') return t('sent.kind.mode', { name: known(MODES, name) ? t(`set.permissions.${name}`) : name });
  return t(`sent.kind.${part.kind}`);
}

/** A part's text is read only once it is opened. */
function Part(props: { conversationId: string; part: SentPart }) {
  const [open, setOpen] = createSignal(false);
  const [text] = createResource(() => open() ? props.part.text : undefined, (id) => api.sentText(props.conversationId, id).catch((err: unknown) => failureText(err)));
  return (
    <Show when={props.part.text} fallback={<p class="sent-line">{label(props.part)}</p>}>
      <details class="disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{label(props.part)}</summary>
        <Show when={open()}>
          <pre class="command-output sent-text">{text()}</pre>
          <Show when={props.part.cut}><p class="note sent-cut">{t('sent.cut')}</p></Show>
        </Show>
      </details>
    </Show>
  );
}

/** What Faber gave the AI for one reply beyond the person's own words, by plain names. */
export function SentList(props: { conversationId: string; parts: SentPart[] }) {
  return (
    <div class="sent-list" data-testid="sent-list" role="group" aria-label={t('sent.title')}>
      <p class="note">{t('sent.note')}</p>
      <Index each={props.parts}>{(part) => <Part conversationId={props.conversationId} part={part()} />}</Index>
    </div>
  );
}
