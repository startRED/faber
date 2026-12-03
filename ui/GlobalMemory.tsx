import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { api, errorText, type GlobalMemoryCategory, type GlobalMemoryView } from './api.ts';
import { Fold, Opt } from './controls.tsx';
import { fromEngine, t } from './i18n.ts';
import type { Key } from './locales/en.ts';

const CATEGORIES: GlobalMemoryCategory[] = ['language', 'taste', 'stack', 'lesson'];
const CAT_KEYS: Record<GlobalMemoryCategory, Key> = {
  language: 'set.globalMemory.cat.language',
  taste: 'set.globalMemory.cat.taste',
  stack: 'set.globalMemory.cat.stack',
  lesson: 'set.globalMemory.cat.lesson',
};

/** Closed fold under Settings > General > You: reads on open and keeps zero DOM mounted while closed (R125). */
export function GlobalMemoryFold() {
  return (
    <Fold id="set-global-memory" title={t('set.globalMemory')} hint={t('set.globalMemoryHint')}>
      <GlobalMemoryBody />
    </Fold>
  );
}

function GlobalMemoryBody() {
  const [view, setView] = createSignal<GlobalMemoryView>();
  const [loaded, setLoaded] = createSignal(false);
  const [category, setCategory] = createSignal<GlobalMemoryCategory>('taste');
  const [draft, setDraft] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let field: HTMLInputElement | undefined;
  let gone = false;
  let seq = 0;
  onCleanup(() => { gone = true; });

  onMount(() => {
    const id = ++seq;
    api.globalMemoryList().then(
      (next) => {
        if (!gone && seq === id) {
          setView(next);
          setLoaded(true);
        }
      },
      (err) => {
        if (!gone && seq === id) {
          setError(errorText(err));
          setLoaded(true);
        }
      },
    );
  });

  const run = async (work: () => Promise<GlobalMemoryView>, clearDraft = false) => {
    if (busy()) return;
    const id = ++seq;
    setBusy(true);
    setError(undefined);
    let ok = false;
    try {
      const next = await work();
      if (!gone && seq === id) {
        setView(next);
        setLoaded(true);
        if (clearDraft) setDraft('');
        ok = true;
      }
    } catch (err) {
      if (!gone && seq === id) setError(errorText(err));
    } finally {
      if (!gone) setBusy(false);
    }
    if (ok && field?.isConnected) field.focus();
  };

  const catLabel = (c: GlobalMemoryCategory) => t(CAT_KEYS[c]);

  return (
    <div data-testid="global-memory">
      <Show when={error()}>
        <p class="st-extra note err" role="alert">{fromEngine(error())}</p>
      </Show>
      <Show when={(view()?.readyPromotions.length ?? 0) > 0}>
        <p class="st-extra hint">{t('set.globalMemory.promotions')}</p>
        <ul class="st-extra blocked-hosts">
          <For each={view()?.readyPromotions ?? []}>
            {(cand) => (
              <li>
                <span>[{catLabel(cand.category)}] {cand.text}</span>
                <span>
                  <button
                    type="button"
                    class="btn"
                    disabled={busy()}
                    aria-label={`${t('set.globalMemory.keep')}: ${cand.text}`}
                    onClick={() => void run(() => api.globalMemoryPromote(cand.id))}
                  >
                    {t('set.globalMemory.keep')}
                  </button>{' '}
                  <button
                    type="button"
                    class="btn"
                    disabled={busy()}
                    aria-label={`${t('set.globalMemory.dismiss')}: ${cand.text}`}
                    onClick={() => void run(() => api.globalMemoryDismiss(cand.id))}
                  >
                    {t('set.globalMemory.dismiss')}
                  </button>
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show
        when={(view()?.items.length ?? 0) > 0}
        fallback={
          <Show when={!error()}>
            <p class="st-extra hint">{loaded() ? t('set.globalMemory.empty') : t('projects.status.reading')}</p>
          </Show>
        }
      >
        <ul class="st-extra blocked-hosts">
          <For each={view()?.items ?? []}>
            {(item) => (
              <li>
                <span>[{catLabel(item.category)}] {item.text}</span>
                <button
                  type="button"
                  class="btn"
                  disabled={busy()}
                  aria-label={`${t('set.blockedHostsRemoveButton')}: ${item.text}`}
                  onClick={() => void run(() => api.globalMemoryRemove(item.id))}
                >
                  {t('set.blockedHostsRemoveButton')}
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Opt id="set-global-memory-cat" label={t('set.globalMemory.category')} htmlFor="global-memory-cat">
        <select
          id="global-memory-cat"
          class="pill"
          aria-label={t('set.globalMemory.category')}
          value={category()}
          disabled={busy()}
          onChange={(e) => setCategory(e.currentTarget.value as GlobalMemoryCategory)}
        >
          <For each={CATEGORIES}>{(c) => <option value={c}>{catLabel(c)}</option>}</For>
        </select>
      </Opt>
      <Opt id="set-global-memory-add" label={t('set.globalMemory.addLabel')} htmlFor="global-memory-text">
        <form
          class="blocked-host-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft().trim()) void run(() => api.globalMemoryAdd(category(), draft().trim()), true);
          }}
        >
          <input
            ref={(el) => { field = el; }}
            id="global-memory-text"
            class="field"
            type="text"
            maxLength={200}
            value={draft()}
            placeholder={t('set.globalMemory.placeholder')}
            disabled={busy()}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <button type="submit" class="btn" disabled={busy() || !draft().trim()}>
            {t('set.blockedHostsAdd')}
          </button>
        </form>
      </Opt>
    </div>
  );
}
