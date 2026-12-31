import { For } from 'solid-js';
import type { Settings as Saved } from './api.ts';
import { Group, Opt } from './controls.tsx';
import { amount, t } from './i18n.ts';
import { shellName } from './terminal-runs.ts';

const SHELLS_WINDOWS = ['auto', 'pwsh', 'powershell', 'cmd'] as const;
const SHELLS_OTHER = ['auto', 'bash', 'zsh', 'fish', 'sh'] as const;
// Every size the engine keeps (it clamps to 10..24), and the scrollbacks offered (it clamps to 200..20,000).
const SIZES = Array.from({ length: 15 }, (_, i) => 10 + i);
const SCROLLBACKS = [1000, 5000, 10000, 20000];

/** A select that saves at once and shows the saved value again when the save is refused. */
function Pick(props: { id: string; value: string; options: [string, string][]; onPick: (v: string) => Promise<boolean> | void }) {
  return (
    <select
      id={props.id}
      class="pill"
      value={props.value}
      onChange={async (e) => {
        const list = e.currentTarget;
        if ((await props.onPick(list.value)) === false) list.value = props.value;
      }}
    >
      <For each={props.options}>{([v, text]) => <option value={v} selected={v === props.value}>{text}</option>}</For>
    </select>
  );
}

/** Settings > Terminal (board 6-25): the shell the Terminal tab opens, and the emulator's text size and scrollback. The shell is
 * one of a fixed list, never a path: the engine finds it outside the project folder. */
export function TerminalSection(props: { saved: Saved; windows: boolean; onSave: (patch: Saved) => Promise<boolean> | void }) {
  const shells = () => (props.windows ? SHELLS_WINDOWS : SHELLS_OTHER);
  const shell = () => props.saved.terminalShell ?? 'auto';
  // A scrollback saved before this list (any value from 200) stays shown as itself.
  const scrollbacks = () => [...new Set([...SCROLLBACKS, props.saved.terminalScrollback ?? 5000])].sort((a, b) => a - b);
  return (
    <Group title={t('terminal.set.group')}>
      <Opt id="set-terminal-shell" label={t('terminal.set.shell')} hint={t('terminal.set.shellHint')} more={t('terminal.set.shellMore')} htmlFor="set-terminal-shell-pick">
        <Pick id="set-terminal-shell-pick" value={shell()} options={shells().map((choice): [string, string] => [choice, choice === 'auto' ? t('terminal.shell.auto') : shellName(choice, props.windows)])} onPick={(terminalShell) => props.onSave({ terminalShell })} />
      </Opt>
      <Opt id="set-terminal-size" label={t('terminal.set.fontSize')} hint={t('terminal.set.fontSizeHint')} htmlFor="set-terminal-size-pick">
        <Pick id="set-terminal-size-pick" value={String(props.saved.terminalFontSize ?? 13)} options={SIZES.map((n): [string, string] => [String(n), String(n)])} onPick={(n) => props.onSave({ terminalFontSize: Number(n) })} />
      </Opt>
      <Opt id="set-terminal-scrollback" label={t('terminal.set.scrollback')} hint={t('terminal.set.scrollbackHint')} htmlFor="set-terminal-scrollback-pick">
        <Pick id="set-terminal-scrollback-pick" value={String(props.saved.terminalScrollback ?? 5000)} options={scrollbacks().map((n): [string, string] => [String(n), t('terminal.set.lines', { n: amount(n, 0) })])} onPick={(n) => props.onSave({ terminalScrollback: Number(n) })} />
      </Opt>
    </Group>
  );
}
