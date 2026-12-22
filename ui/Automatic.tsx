// What Faber does by itself, each with a switch: the person turns off what they would rather ask for. The names are the
// engine's (`engine-core/src/automations.rs`); only the ones turned off are saved.
import { For } from 'solid-js';
import { Group, Toggle } from './controls.tsx';
import { t } from './i18n.ts';

export const AUTOMATIONS = [
  ['set.automatic.before', ['askFirst', 'readDraft']],
  ['set.automatic.during', ['carryOn', 'watch']],
  ['set.automatic.after', ['checks', 'conclude', 'offers']],
  ['set.automatic.around', ['title', 'lessons', 'foldNotes', 'archive']],
] as const;

export function Automatic(props: { off?: string[]; onChange: (off: string[]) => void | Promise<boolean> }) {
  const off = () => props.off ?? [];
  const turn = (name: string, on: boolean) => props.onChange(on ? off().filter((n) => n !== name) : [...off(), name]);
  return (
    <>
      <p class="hint st-note">{t('set.automatic.intro')}</p>
      <For each={AUTOMATIONS}>
        {([title, names]) => (
          <Group title={t(title)}>
            <For each={names}>
              {(name) => (
                <Toggle
                  id={`set-automatic-${name}`}
                  label={t(`set.automatic.${name}`)}
                  hint={t(`set.automatic.${name}Hint`)}
                  checked={!off().includes(name)}
                  onChange={(on) => turn(name, on)}
                />
              )}
            </For>
          </Group>
        )}
      </For>
    </>
  );
}
