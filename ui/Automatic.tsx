// What Faber does by itself, each with a switch: the person turns off what they would rather ask for. The names are the
// engine's (`engine-core/src/automations.rs`); only the ones turned off are saved.
import { For } from 'solid-js';
import { Group, Toggle } from './controls.tsx';
import { t } from './i18n.ts';
import type { Vendor } from './api.ts';

/** Faber's own small jobs (reading a request first, a title, a lesson, a quick question) need a session of their own,
 * which the engine can open only with these two (`open_aux`). */
export const runsSmallJobs = (vendors: Vendor[]) => vendors.includes('claude') || vendors.includes('codex');

/** The switches whose work is one of those small jobs: with nobody to run it, they say so instead of looking on. */
const SMALL_JOBS = new Set<string>(['askFirst', 'readDraft', 'title', 'lessons']);

export const AUTOMATIONS = [
  ['set.automatic.before', ['askFirst', 'readDraft']],
  ['set.automatic.during', ['carryOn', 'watch']],
  ['set.automatic.after', ['checks', 'conclude', 'offers']],
  ['set.automatic.around', ['title', 'lessons', 'foldNotes', 'archive']],
] as const;

export function Automatic(props: { vendors: Vendor[]; off?: string[]; onChange: (off: string[]) => void | Promise<boolean> }) {
  const off = () => props.off ?? [];
  const turn = (name: string, on: boolean) => props.onChange(on ? off().filter((n) => n !== name) : [...off(), name]);
  // Shown off while it cannot run; what the person saved stays as it was.
  const idle = (name: string) => SMALL_JOBS.has(name) && !runsSmallJobs(props.vendors);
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
                  hint={t(idle(name) ? 'ai.needsClaudeOrCodex' : `set.automatic.${name}Hint`)}
                  checked={!idle(name) && !off().includes(name)}
                  disabled={idle(name)}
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
