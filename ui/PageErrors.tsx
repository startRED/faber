import { createEffect, createSignal, createUniqueId, For, on, onCleanup, Show } from 'solid-js';
import { api, type PageError } from './api.ts';
import { PAGE_PICK, type PagePick } from './Composer.tsx';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';

const key = (e: PageError) => `${e.network}|${e.text}|${e.at}`;

/** The page's errors as the composer of conversation `owner` takes them, the way a pick comes in: one chip, its words a
 * labelled block of JSON with each message and its file and line. Answers whether a composer took them. */
export function sendErrors(owner: string, errors: PageError[]): boolean {
  const list = errors.map((e) => (e.network ? { request: e.text, status: e.at } : { error: e.text, at: e.at }));
  // The page's words are data, framed as such: quotes and backticks cannot end the block.
  const fields = JSON.stringify(list, null, 2).replace(/`/g, '\\u0060');
  const detail: PagePick = {
    conversationId: owner,
    name: t('site.errors.count', { n: errors.length }),
    block: [t('site.errors.heading'), '```json', fields, '```'].join('\n'),
  };
  document.dispatchEvent(new CustomEvent(PAGE_PICK, { detail }));
  return detail.taken === true;
}

/** What went wrong on the page in Faber's browser (board F19): a count under the bar that opens a short list, and a button
 * that hands every error to the AI through the composer. Read again when the page or conversation changes and whenever the
 * shell says the list changed. It sits in the column's flow: the page is a native view, and nothing may lie over it. */
export function PageErrors(props: { conversation: string; page: string }) {
  const [errors, setErrors] = createSignal<PageError[]>([]);
  const [open, setOpen] = createSignal(false);
  const [sent, setSent] = createSignal<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = createSignal(false);
  const listId = createUniqueId();
  let reading = 0;
  const read = () => {
    const turn = ++reading;
    void api.siteErrors(props.conversation).then((list) => turn === reading && setErrors(Array.isArray(list) ? list : []), () => {});
  };
  createEffect(on([() => props.conversation, () => props.page], () => (setSent(new Set<string>()), setRefused(false), read())));
  const stop = api.onSiteErrors(read).catch(() => () => {});
  onCleanup(() => {
    reading++;
    void stop.then((unlisten) => unlisten());
  });
  const ask = () => {
    const list = errors();
    const taken = sendErrors(props.conversation, list);
    setRefused(!taken);
    if (taken) setSent(new Set(list.map(key)));
  };
  return (
    <>
    {/* Always in the page, so the first count is read out too. */}
    <span class="sr-only site-errors-status" role="status" aria-live="polite">{errors().length ? t('site.errors.count', { n: errors().length }) : ''}</span>
    <Show when={errors().length}>
      <div class="site-preview site-errors">
        <button class="btn site-errors-count" aria-expanded={open()} aria-controls={listId} onClick={() => setOpen(!open())}>
          <Icon name="bug" />
          <span>{t('site.errors.count', { n: errors().length })}</span>
        </button>
        <button class="btn site-errors-fix" onClick={ask}>{t('site.errors.fix')}</button>
        <Show when={open()}>
          <ul id={listId} class="site-errors-list" tabindex="0" aria-label={t('site.errors.list')}>
            <For each={errors()}>
              {(e) => (
                <li>
                  <span class="site-error-text">{e.network ? t('site.errors.request', { what: e.text, why: e.at }) : e.text}</span>
                  <span class="site-error-at" title={e.network ? undefined : e.at}>{e.network ? t('site.errors.network') : e.at.split('/').pop()}</span>
                  <Show when={sent().has(key(e))}>
                    <span class="site-error-sent"><Icon name="check" />{t('site.errors.attached')}</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={refused()}>
          <p class="bad" role="alert">{t('site.pick.noComposer')}</p>
        </Show>
      </div>
    </Show>
    </>
  );
}
