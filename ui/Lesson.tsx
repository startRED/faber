import { createSignal, Show } from 'solid-js';
import { api, type LessonNote } from './api.ts';
import { failureText, fromEngine, t } from './i18n.ts';

/** What Faber learned from a finished project answer (R607). Kept by itself it is one quiet line with Undo; anything the
 * person should decide is a card with one sentence, an example from this task, what the AI will read and two buttons,
 * and stays out of every session until they say yes. The engine changes the note; nothing here keeps a copy of it. */
/** What the AI will read, as written, under the sentence the person reads: a yes is never to a sentence alone. */
function Reads(props: { note: LessonNote }) {
  const text = () => [props.note.when, ...(props.note.how ?? []).map((line) => `• ${line}`)].filter(Boolean).join('\n');
  return <p class="lesson-how">{text()}</p>;
}
const reads = (note: LessonNote) => !!note.when || !!note.how?.length;

export function LessonUnder(props: { conversationId: string; note: LessonNote }) {
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal('');
  const answer = async (keep: boolean) => {
    setBusy(true);
    setProblem('');
    try { await api.answerLesson(props.conversationId, props.note.id, keep); }
    catch (err) { setProblem(failureText(err)); }
    finally { setBusy(false); }
  };
  return (
    <Show
      when={props.note.state === 'asking'}
      fallback={
        <>
          <p class="pace lesson" data-state={props.note.state} role="status">
            <span>{props.note.state === 'undone' ? t('lesson.undone') : t('lesson.learned', { say: props.note.say })}</span>
            <Show when={props.note.state === 'learned'}>
              <button type="button" class="btn" disabled={busy()} onClick={() => void answer(false)}>{t('lesson.undo')}</button>
            </Show>
          </p>
          <Show when={props.note.state === 'learned' && reads(props.note)}>
            <details class="lesson-more"><summary>{t('memory.lessons.reads')}</summary><Reads note={props.note} /></details>
          </Show>
          <Show when={problem()}><div class="note err" role="alert">{problem()}</div></Show>
        </>
      }
    >
      <section class="wrap-up lesson-card" role="group" aria-label={t('lesson.card.label')}>
        <p class="hint">{t('lesson.card.title')}</p>
        <p class="q">{props.note.say}</p>
        <Show when={props.note.example}><p class="lesson-example">{t('lesson.card.example', { example: props.note.example! })}</p></Show>
        <Show when={reads(props.note)}><p class="hint lesson-reads">{t('memory.lessons.reads')}</p><Reads note={props.note} /></Show>
        <div class="wrap-actions">
          <button type="button" class="btn primary" disabled={busy()} onClick={() => void answer(true)}>{t('lesson.card.yes')}</button>
          <button type="button" class="btn secondary" disabled={busy()} onClick={() => void answer(false)}>{t('lesson.card.no')}</button>
        </div>
        <Show when={problem()}><div class="note err" role="alert">{problem()}</div></Show>
      </section>
    </Show>
  );
}

/** "Do it this way next time": the button of a finished project answer's row, and the line that says what came of it when
 * nothing was kept. A kept or waiting lesson arrives on the answer itself (`LessonUnder`). */
export function useLearn(conversationId: () => string, messageId: () => string) {
  const [busy, setBusy] = createSignal(false);
  const [said, setSaid] = createSignal('');
  const learn = async () => {
    setBusy(true);
    setSaid('');
    try {
      const outcome = await api.learnFromAnswer(conversationId(), messageId());
      if (outcome.result === 'refused' || outcome.result === 'failed') setSaid(fromEngine(outcome.reason ?? 'reason.lesson.shape'));
      else if (outcome.result === 'nothing') setSaid(t('lesson.nothing'));
      else if (outcome.result === 'known') setSaid(t('lesson.known'));
    } catch (err) { setSaid(failureText(err)); }
    finally { setBusy(false); }
  };
  return { busy, said, learn };
}
