import { createSignal, For, onCleanup, Show } from 'solid-js';
import { api, type Lesson, type LessonChange, type LessonList } from './api.ts';
import { failureText, t } from './i18n.ts';
import type { Key } from './locales/en.ts';
import { useDraft } from './unsent.ts';

// As for a memory entry: two activations in one double-click interval cannot confirm a removal.
const SAME_GESTURE = 500;

/** What Faber learned in this project (R607): each lesson with its evidence, and the person's four moves on it (say yes,
 * turn off or on, reword, remove). A lesson in use is one of the project's skills (R606); when that skill is off, changed
 * or gone the row says the AIs are not getting it. Read when Memory opens and after each change; no process, timer or watcher. */
export function ProjectLessons(props: { projectId: string }) {
  let alive = true;
  let root!: HTMLDivElement;
  onCleanup(() => { alive = false; });
  const [list, setList] = createSignal<LessonList>();
  const [unread, setUnread] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [editing, setEditing] = createSignal<string>();
  const [draft, setDraft] = createSignal({ say: '', when: '', how: '' });
  const [confirm, setConfirm] = createSignal<string>();
  let armedAt = 0;
  // As Delete in Memory: a key held down since the first press cannot be the confirming one.
  let keyDown = false;
  let needsRelease = false;
  useDraft(() => editing() !== undefined || busy());
  const read = async () => {
    try {
      const next = await api.projectLessons(props.projectId);
      if (alive) { setList(next); setUnread(false); }
    } catch { if (alive) setUnread(true); }
  };
  void read();
  const change = async (lesson: Lesson, to: LessonChange) => {
    setBusy(true);
    setError('');
    try {
      await api.changeLesson(props.projectId, lesson.id, to);
      // Another row's open edit is not this change's to close.
      if (alive) { if (editing() === lesson.id) setEditing(undefined); setConfirm(undefined); await read(); }
    } catch (err) { if (alive) setError(failureText(err)); }
    finally { if (alive) setBusy(false); }
    // The rows were drawn again and the buttons are enabled only now: focus stays on the lesson, or on the list when it left.
    if (alive) (root.querySelector<HTMLElement>(`[data-lesson="${lesson.id}"] button`) ?? root.querySelector<HTMLElement>('h3'))?.focus();
  };
  const remove = (lesson: Lesson) => {
    if (confirm() !== lesson.id) {
      armedAt = performance.now();
      needsRelease = keyDown;
      return setConfirm(lesson.id);
    }
    if (needsRelease || performance.now() - armedAt < SAME_GESTURE) return;
    void change(lesson, { state: 'gone' });
  };
  // A lesson that waits has no evidence yet: nothing was checked and nobody said yes.
  const evidence = (lesson: Lesson) => lesson.state === 'asked' ? ''
    : lesson.checked.kind === 'person' ? t('memory.lessons.checked.person')
    : t(`memory.lessons.checked.${lesson.checked.kind}` as Key, { value: lesson.checked.value });
  const edit = (lesson: Lesson) => {
    setConfirm(undefined);
    setDraft({ say: lesson.say, when: lesson.when, how: lesson.how.join('\n') });
    setEditing(lesson.id);
  };
  const save = (lesson: Lesson) => void change(lesson, {
    say: draft().say,
    when: draft().when,
    how: draft().how.split('\n').map((line) => line.trim()).filter(Boolean),
  });
  return (
    <div class="memory-lessons" aria-busy={busy()} ref={root}>
      <h3 tabindex="-1">{t('memory.lessons.title')}</h3>
      <p class="hint">{t('memory.lessons.summary')}</p>
      <Show when={unread()}><p class="hint" role="status">{t('memory.lessons.unread')}</p></Show>
      <Show when={error()}><p class="note err" role="alert">{error()}</p></Show>
      <Show when={list() && !list()!.lessons.length}><p class="hint">{t('memory.lessons.empty')}</p></Show>
      <Show when={list()?.lessons.length}><ul class="memory-entries">
        <For each={list()?.lessons ?? []}>{(lesson) => (
          <li class="memory-entry lesson-row" data-lesson={lesson.id} data-state={lesson.state}>
            <div class="memory-from">
              <span class="memory-flag" classList={{ ask: lesson.state === 'asked' }}>{t(`memory.lessons.state.${lesson.state}` as Key)}</span>
              <Show when={evidence(lesson)}>{' · '}{evidence(lesson)}</Show>
              <Show when={lesson.uses > 0}>{' · '}{t('memory.lessons.uses', { n: lesson.uses })}</Show>
            </div>
            <Show when={editing() === lesson.id} fallback={<>
              <p class="memory-text">{lesson.say}</p>
              <Show when={lesson.failed}><p class="hint">{t('memory.lessons.failed')}</p></Show>
              <Show when={lesson.state === 'kept' && list()?.blocked?.[lesson.id]}>{(skill) => <p class="hint lesson-blocked">{t('memory.lessons.blocked', { skill: skill() })}</p>}</Show>
              <Show when={list()?.offered === lesson.id}><p class="hint">{t('memory.lessons.offered', { cap: list()!.cap })}</p></Show>
              <p class="hint lesson-reads">{t('memory.lessons.reads')}</p>
              <p class="memory-text lesson-how">{[lesson.when, ...lesson.how.map((line) => `• ${line}`)].join('\n')}</p>
              <div class="memory-actions">
                <Show when={lesson.state === 'asked'}>
                  <button type="button" class="btn ghost" disabled={busy()} onClick={() => void change(lesson, { state: 'kept' })}>{t('lesson.card.yes')}</button>
                  <button type="button" class="btn ghost" disabled={busy()} onClick={() => void change(lesson, { state: 'gone' })}>{t('lesson.card.no')}</button>
                </Show>
                <Show when={lesson.state === 'kept'}>
                  <button type="button" class="btn ghost" disabled={busy()} onClick={() => void change(lesson, { state: 'off' })}>{t('memory.lessons.turnOff')}</button>
                </Show>
                <Show when={lesson.state === 'off'}>
                  <button type="button" class="btn ghost" disabled={busy()} onClick={() => void change(lesson, { state: 'kept' })}>{t('memory.lessons.turnOn')}</button>
                </Show>
                <button type="button" class="btn ghost" disabled={busy()} onClick={() => edit(lesson)}>{t('memory.edit')}</button>
                <button type="button" class="btn ghost danger" disabled={busy()}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    if (event.repeat) event.preventDefault();
                    else keyDown = true;
                  }}
                  onKeyUp={(event) => { if (event.key === 'Enter' || event.key === ' ') keyDown = needsRelease = false; }}
                  onFocusOut={() => { keyDown = needsRelease = false; if (confirm() === lesson.id) setConfirm(undefined); }}
                  onClick={() => remove(lesson)}>
                  {t(confirm() === lesson.id ? 'memory.lessons.confirmRemove' : 'memory.lessons.remove')}
                </button>
                <Show when={confirm() === lesson.id}><button type="button" class="btn ghost" disabled={busy()} onClick={() => setConfirm(undefined)}>{t('memory.cancel')}</button></Show>
              </div>
            </>}>
              <form
                class="lesson-edit"
                onSubmit={(event) => { event.preventDefault(); if (!busy()) save(lesson); }}
                onKeyDown={(event) => { if (event.key === 'Escape' && !event.isComposing && !busy()) { event.preventDefault(); event.stopPropagation(); setEditing(undefined); } }}
              >
                <label>{t('memory.lessons.edit.say')}
                  <input class="field" value={draft().say} disabled={busy()} onInput={(event) => setDraft({ ...draft(), say: event.currentTarget.value })} ref={(el) => queueMicrotask(() => el.focus())} />
                </label>
                <label>{t('memory.lessons.edit.when')}
                  <input class="field" value={draft().when} disabled={busy()} onInput={(event) => setDraft({ ...draft(), when: event.currentTarget.value })} />
                </label>
                <label>{t('memory.lessons.edit.how')}
                  <textarea class="field" value={draft().how} disabled={busy()} onInput={(event) => setDraft({ ...draft(), how: event.currentTarget.value })} />
                </label>
                <div class="memory-actions">
                  <button type="submit" class="btn ghost" disabled={busy() || !draft().say.trim() || !draft().when.trim() || !draft().how.trim()}>{t('memory.save')}</button>
                  <button type="button" class="btn ghost" disabled={busy()} onClick={() => setEditing(undefined)}>{t('memory.cancel')}</button>
                </div>
              </form>
            </Show>
          </li>
        )}</For>
      </ul></Show>
    </div>
  );
}
