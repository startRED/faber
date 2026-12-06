import { createSignal, Show } from 'solid-js';
import { api, failureOf } from './api.ts';
import { Delta } from './AgentChat.tsx';
import { failureText, t } from './i18n.ts';

/** The footer of the Changes tab: what the commit takes, and the box where the person reads the message the AI drafted, edits it
 * and saves a commit on the conversation's own branch. Nothing is sent anywhere. */
export function CommitBox(props: { id: string; paths: string[]; totals: { added: number; removed: number }; anyOpen: boolean; readError?: string; branch?: string; onOpen: () => void; onSaved: (line: string) => void }) {
  const [open, setOpen] = createSignal(false);
  const [subject, setSubject] = createSignal('');
  const [body, setBody] = createSignal('');
  // The words as the AI wrote them: the tag stays only while they are the person's to read as written.
  const [drafted, setDrafted] = createSignal('');
  const [writing, setWriting] = createSignal(false);
  const [noAi, setNoAi] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  let turn = 0;
  const message = () => (body().trim() ? `${subject().trim()}\n\n${body().trim()}` : subject().trim());
  const byAi = () => !!drafted() && message() === drafted();
  const canSave = () => open() && props.paths.length > 0 && !!subject().trim() && !saving();

  // Asked only when the box opens (and again when the person asks), for the files ticked now. A draft never replaces words the
  // person already typed, unless they asked for it to be written again.
  const write = async (again: boolean) => {
    const mine = ++turn;
    setWriting(true); setNoAi(false); setError('');
    try {
      const text = await api.commitMessage(props.id, props.paths);
      if (mine !== turn) return;
      if (again || !message()) {
        const [first, ...rest] = text.trim().split('\n');
        setSubject(first ?? ''); setBody(rest.join('\n').trim()); setDrafted(message());
      }
    } catch (reason) {
      if (mine !== turn) return;
      if (failureOf(reason).key === 'error.commit.noAi') setNoAi(true); else setError(failureText(reason));
    } finally { if (mine === turn) setWriting(false); }
  };
  const show = () => { props.onOpen(); setOpen(true); if (!message()) void write(false); };
  const save = async () => {
    if (!canSave()) return;
    setSaving(true); setError('');
    try {
      const done = await api.commitLocal(props.id, props.paths, message());
      turn++;
      setSubject(''); setBody(''); setDrafted(''); setWriting(false); setOpen(false);
      props.onSaved(t('commit.saved', { commit: done.commit, branch: props.branch ?? '' }));
    } catch (reason) { setError(failureText(reason)); }
    finally { setSaving(false); }
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    void save();
  };
  return (
    <section class="commit-foot" aria-label={t('commit.title')}>
      <p class="commit-included" role="status">
        <span>{t('changes.included', { n: props.paths.length })}</span>
        <Show when={props.paths.length}><Delta change={props.totals} /></Show>
      </p>
      <Show when={props.readError}><p class="commit-error" role="alert">{t('commit.readFailed')} {props.readError?.trim()}</p></Show>
      <Show when={!props.anyOpen && !props.readError}><p class="side-meta" role="status">{t('changes.nothingToCommit')}</p></Show>
      <Show when={props.anyOpen && !open()}>
        <button class="btn primary" disabled={!props.paths.length} onClick={show}>{t('commit.open')}</button>
      </Show>
      <Show when={open()}>
        <div class="commit-box">
          <div class="commit-head">
            <h3>{t('commit.title')}</h3>
            <Show when={byAi()}><span class="commit-ai">{t('commit.byAi')}</span></Show>
            <button class="btn ghost" disabled={writing() || saving() || !props.paths.length} onClick={() => void write(true)}>{t('commit.again')}</button>
          </div>
          <input class="field" aria-label={t('commit.subject')} value={subject()} onInput={(event) => setSubject(event.currentTarget.value)} onKeyDown={keys} />
          <textarea class="field" rows="3" aria-label={t('commit.body')} value={body()} onInput={(event) => setBody(event.currentTarget.value)} onKeyDown={keys} />
          <Show when={writing()}><p class="side-meta" role="status">{t('commit.writing')}</p></Show>
          <Show when={noAi()}><p class="side-meta" role="status">{t('commit.noAi')}</p></Show>
          <Show when={error()}><p class="commit-error" role="alert">{error()}</p></Show>
          <div class="commit-actions">
            <span>{t('commit.local', { n: props.paths.length })} <span class="side-meta">{t('commit.onlyHere')}</span></span>
            <button class="btn primary" disabled={!canSave()} title={t('commit.shortcut')} onClick={() => void save()}>{t(saving() ? 'commit.saving' : 'commit.save')}</button>
          </div>
        </div>
      </Show>
    </section>
  );
}
