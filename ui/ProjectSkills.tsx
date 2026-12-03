import { createSignal, For, onCleanup, Show } from 'solid-js';
import { api, type ProjectSkill, type ProjectSkillList } from './api.ts';
import { t } from './i18n.ts';
import type { Key } from './locales/en.ts';

// Match ProjectMemory: two activations in one double-click interval cannot confirm a removal.
const SAME_GESTURE = 500;

/** The project's own skills (`.agents/skills`), read on opening and refresh; no process or watcher. */
export function ProjectSkills(props: { projectId: string }) {
  let alive = true;
  onCleanup(() => { alive = false; });
  const [list, setList] = createSignal<ProjectSkillList>();
  const [loading, setLoading] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [notice, setNotice] = createSignal('');
  const [confirm, setConfirm] = createSignal<string>();
  let armedAt = 0;
  // A held key repeats: one press arms, and only a new press after it confirms (as in ProjectMemory).
  let keyDown = false;
  let needsRelease = false;
  const message = (err: unknown, fallback: Key) => {
    const key = String(err);
    return t((key.startsWith('error.skills.') ? key : fallback) as Key);
  };
  const read = async () => {
    try { const next = await api.projectSkills(props.projectId); if (alive) setList(next); }
    catch (err) { if (alive) setError(message(err, 'error.skills.read')); }
    finally { if (alive) setLoading(false); }
  };
  void read();
  // The engine answers before the list changes: turning a skill on is a decision about the files it just read again.
  const act = async (done: Key, work: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice(''); setConfirm(undefined);
    try { await work(); if (alive) setNotice(t(done)); }
    catch (err) { if (alive) setError(message(err, 'error.skills.write')); }
    await read();
    if (alive) setBusy(false);
  };
  const turn = (skill: ProjectSkill, on: boolean) =>
    void act(on ? 'skills.turnedOn' : 'skills.turnedOff', () => api.setProjectSkill(props.projectId, skill.name, on, skill.revision));
  const remove = (skill: ProjectSkill) => {
    if (confirm() !== skill.name) { armedAt = performance.now(); needsRelease = keyDown; return setConfirm(skill.name); }
    if (needsRelease || performance.now() - armedAt < SAME_GESTURE) return;
    void act('skills.removed', () => api.removeProjectSkill(props.projectId, skill.name));
  };
  return (
    <div class="memory-body project-skills" aria-busy={busy() || loading()}>
      {/* Not role="status": the instruction files below keep the fold's one status line. */}
      <p class="sr-only" aria-live="polite">{notice()}</p>
      <h3 class="skills-title">{t('skills.title')}</h3>
      <p class="hint">{t('skills.scope')}</p>
      <Show when={loading()}><p role="status">{t('skills.loading')}</p></Show>
      <Show when={error()}><p class="note err" role="alert">{error()}</p></Show>
      <Show when={list() && !list()!.skills.length}><p class="hint">{t('skills.empty')}</p></Show>
      <Show when={list() && list()!.cost > list()!.target}><p class="hint" role="status">{t('skills.overTarget', { size: list()!.cost, target: list()!.target })}</p></Show>
      <Show when={list()?.limited}><p class="hint" role="status">{t('skills.limited')}</p></Show>
      <ul class="memory-entries">
        <For each={list()?.skills ?? []}>{(skill) => (
          <li class="memory-entry" data-skill={skill.name}>
            <div class="memory-from"><span class="skills-name">{skill.name}</span> · <span class="memory-flag" classList={{ ask: skill.state !== 'inUse' }}>{t(`skills.state.${skill.state}`)}</span></div>
            <Show when={skill.description}><p class="memory-text">{skill.description}</p></Show>
            <Show when={skill.state === 'refused'}><p class="hint">{t('skills.refusedWhy')}</p></Show>
            <Show when={skill.state === 'changed'}><p class="hint">{t('skills.changedWhy')}</p></Show>
            <div class="memory-actions">
              <Show when={skill.state === 'inUse'}><button type="button" class="btn ghost" disabled={busy()} onClick={() => turn(skill, false)}>{t('skills.turnOff')}</button></Show>
              <Show when={skill.state === 'off' || skill.state === 'changed'}><button type="button" class="btn ghost" disabled={busy()} onClick={() => turn(skill, true)}>{t('skills.turnOn')}</button></Show>
              <button type="button" class="btn ghost danger" disabled={busy()}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  if (event.repeat) event.preventDefault();
                  else keyDown = true;
                }}
                onKeyUp={(event) => { if (event.key === 'Enter' || event.key === ' ') keyDown = needsRelease = false; }}
                onFocusOut={() => { keyDown = needsRelease = false; if (confirm() === skill.name) setConfirm(undefined); }}
                onClick={() => remove(skill)}>{t(confirm() === skill.name ? 'skills.confirmRemove' : 'skills.remove')}</button>
              <Show when={confirm() === skill.name}><button type="button" class="btn ghost" disabled={busy()} onClick={() => setConfirm(undefined)}>{t('memory.cancel')}</button></Show>
            </div>
          </li>
        )}</For>
      </ul>
    </div>
  );
}
