import { currentWindow } from './shell.ts';
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';

// macOS keeps its own traffic lights over the top bar; Windows and Linux draw these instead of a system title bar.
export const mac = navigator.userAgent.includes('Mac');

// The boards' three drawings at the sizes they use: minimize 14, maximize 12, close 14.
export function WindowControls() {
  const win = currentWindow();
  const [maximized, setMaximized] = createSignal(false);
  onMount(() => {
    const sync = async () => setMaximized(await win.isMaximized());
    void sync();
    const off = win.onResized(() => void sync());
    onCleanup(() => void off.then((stop) => stop()));
  });
  return (
    <Show when={!mac}>
      <div class="caption">
        <button aria-label={t('window.minimize')} title={t('window.minimize')} onClick={() => void win.minimize()}>
          <Icon name="min" small />
        </button>
        <button
          aria-label={t(maximized() ? 'window.restore' : 'window.maximize')}
          title={t(maximized() ? 'window.restore' : 'window.maximize')}
          onClick={() => void win.toggleMaximize()}
        >
          <Icon name={maximized() ? 'restore' : 'max'} class="twelve" />
        </button>
        <button class="close" aria-label={t('window.close')} title={t('window.close')} onClick={() => void win.close()}>
          <Icon name="close" small />
        </button>
      </div>
    </Show>
  );
}
