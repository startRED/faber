import { createSignal, For, onCleanup, Show } from 'solid-js';
import { api, type SiteExtension } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';

// contract-request: `missing` belongs in `SiteExtension` (src/shared/screen.ts).
type Row = SiteExtension & { missing?: string[] };

/** Extension developer mode as the screen has it (R616): whether it is on, and how the panel's switch turns it off. App sets it
 * from the saved settings; while it is off the browser's bar has no Extensions button. */
export const [extensionMode, setExtensionMode] = createSignal<{ on: boolean; save: (on: boolean) => Promise<boolean> }>({
  on: false,
  save: async () => false,
});

const words = (key: string | null | undefined): string => t(key && key in en ? (key as Key) : 'error.extension.folder');

/** The browser bar's Extensions button (board F17), only while developer mode is on. */
export function ExtensionsButton(props: { open: boolean; onToggle: () => void }) {
  return (
    <Show when={extensionMode().on}>
      <button class="iconbtn site-extensions" aria-pressed={props.open} aria-label={t('site.extensions')} title={t('site.extensions')} onClick={() => props.onToggle()}>
        <Icon name="puzzle" />
      </button>
    </Show>
  );
}

/** The Extensions panel under the bar: developer mode's switch, "Load folder", and a row per folder the person picked with its
 * name, version (and "reloaded" once a save reloaded it), its switch and Remove, and under it what it asks for that Faber's
 * browser has not, so an extension that half works does not look broken. It sits in the column's flow, as the page's
 * errors do: the page is a native view, and nothing may lie over it. */
export function ExtensionsPanel() {
  const [rows, setRows] = createSignal<Row[]>([]);
  const [error, setError] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  let reading = 0;
  const read = () => {
    const turn = ++reading;
    void api.siteExtensions().then((list) => turn === reading && setRows(Array.isArray(list) ? list : []), () => {});
  };
  read();
  const stop = api.onSiteExtensions(read).catch(() => () => {});
  onCleanup(() => {
    reading++;
    void stop.then((unlisten) => unlisten());
  });
  const run = async (work: () => Promise<unknown>) => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError(typeof e === 'string' ? e : 'error.extension.folder');
    } finally {
      setBusy(false);
      read();
    }
  };
  return (
    <div class="site-preview site-extensions-panel" role="region" aria-label={t('site.extensions')}>
      <label class="site-extensions-mode">
        <input type="checkbox" role="switch" class="sw2" checked={extensionMode().on} onChange={(e) => void extensionMode().save(e.currentTarget.checked)} />
        <span>{t('site.extensions.devMode')}</span>
      </label>
      <button class="btn site-extensions-load" disabled={busy()} onClick={() => void run(() => api.siteExtensionAdd())}>
        <Icon name="folder" />
        {t('site.extensions.load')}
      </button>
      <Show when={error()}>{(key) => <p class="bad" role="alert">{words(key())}</p>}</Show>
      <Show when={rows().length} fallback={<p class="site-extensions-none">{t('site.extensions.none')}</p>}>
        <ul class="site-extensions-list">
          <For each={rows()}>
            {(row) => {
              const name = () => row.name ?? row.folder.split(/[\\/]/).pop() ?? row.folder;
              return (
                <li>
                  <div class="site-extension-row">
                    <span class="site-extension-name" title={row.folder}>{name()}</span>
                    <span class="site-extension-meta" classList={{ bad: !!row.error }}>
                      {row.error ? words(row.error) : t(row.reloaded ? 'site.extensions.reloaded' : 'site.extensions.version', { version: row.version ?? '' })}
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      class="sw2"
                      aria-label={name()}
                      checked={row.enabled}
                      disabled={busy()}
                      onChange={(e) => void run(() => api.siteExtensionSet(row.folder, e.currentTarget.checked ? 'on' : 'off'))}
                    />
                    <button class="iconbtn" aria-label={t('site.extensions.remove', { name: name() })} title={t('site.extensions.remove', { name: name() })} disabled={busy()} onClick={() => void run(() => api.siteExtensionSet(row.folder, 'remove'))}>
                      <Icon name="close" />
                    </button>
                  </div>
                  <Show when={row.missing?.length}>
                    <p class="site-extension-missing">{t('site.extensions.missing', { list: row.missing!.join(', ') })}</p>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </div>
  );
}
