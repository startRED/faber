import { For } from 'solid-js';
import type { Settings as Saved } from './api.ts';
import { Group, Opt, Segmented } from './controls.tsx';
import { amount, t } from './i18n.ts';
import { shellName } from './terminal-runs.ts';

const SHELLS_WINDOWS = ['auto', 'pwsh', 'powershell', 'cmd'] as const;
const SHELLS_OTHER = ['auto', 'bash', 'zsh', 'fish', 'sh'] as const;

/** Settings > Terminal: the shell the Terminal tab opens, and the emulator's text size and scrollback. The shell is one of a fixed
 * list, never a path: the engine finds it outside the project folder. */
export function TerminalSection(props: { saved: Saved; windows: boolean; onSave: (patch: Saved) => Promise<boolean> | void }) {
  const shells = () => (props.windows ? SHELLS_WINDOWS : SHELLS_OTHER);
  const shell = () => props.saved.terminalShell ?? 'auto';
  return (
    <Group title={t('terminal.title')}>
      <Opt id="set-terminal-shell" label={t('terminal.set.shell')} hint={t('terminal.set.shellHint')} htmlFor="set-terminal-shell-pick">
        <select
          id="set-terminal-shell-pick"
          class="pill"
          value={shell()}
          onChange={async (e) => {
            const list = e.currentTarget;
            if ((await props.onSave({ terminalShell: list.value })) === false) list.value = shell();
          }}
        >
          <For each={shells()}>{(choice) => <option value={choice}>{choice === 'auto' ? t('terminal.shell.auto') : shellName(choice, props.windows)}</option>}</For>
        </select>
      </Opt>
      <Opt id="set-terminal-size" label={t('terminal.set.fontSize')}>
        <Segmented id="set-terminal-size-seg" label={t('terminal.set.fontSize')} bare value={props.saved.terminalFontSize ?? 13}
          options={[11, 13, 15, 18].map((n): [number, string] => [n, String(n)])} onPick={(n) => props.onSave({ terminalFontSize: n })} />
      </Opt>
      <Opt id="set-terminal-scrollback" label={t('terminal.set.scrollback')} hint={t('terminal.set.scrollbackHint')}>
        <Segmented id="set-terminal-scrollback-seg" label={t('terminal.set.scrollback')} bare value={props.saved.terminalScrollback ?? 5000}
          options={[1000, 5000, 10000, 20000].map((n): [number, string] => [n, amount(n, 0)])} onPick={(n) => props.onSave({ terminalScrollback: n })} />
      </Opt>
    </Group>
  );
}
