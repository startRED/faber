import { createEffect, createSignal, on, Show } from 'solid-js';
import { api, failureOf } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';

/** The footer of the Changes tab (board 5-19): the message the AI drafted, which the person reads and edits, a local commit on the
 * conversation's own branch, and the send to GitHub beside it. Saving a commit sends nothing anywhere. */
export function CommitBox(props: {
  id: string; paths: string[]; totals: { added: number; removed: number }; anyOpen: boolean; readError?: string; branch?: string;
  /** The project's folder name and the branch the pull request merges into, named on the GitHub side. */
  repo?: string; base?: string;
  onOpen: () => void; onSaved: (line: string) => void;
  /** "Revisar envio ao GitHub": asks the conversation's AI to prepare the pull request, and waits for the person. */
  onSend?: () => void;
}) {
  const [subject, setSubject] = createSignal('');
  const [body, setBody] = createSignal('');
  // The words as the AI wrote them: the tag stays only while they are the person's to read as written.
  const [drafted, setDrafted] = createSignal('');
  const [writing, setWriting] = createSignal(false);
  const [noAi, setNoAi] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  let turn = 0;
  // Words in either field are a message: git takes the first line written as the title.
  const message = () => [subject().trim(), body().trim()].filter(Boolean).join('\n\n');
  const byAi = () => !!drafted() && message() === drafted();
  const canSave = () => props.paths.length > 0 && !!message() && !saving();

  // Asked when the box shows (and again when the person asks), for the files ticked now. A draft never replaces words the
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
  // The box is created with the commit setup, before the file list is read: the draft is asked once, when the box first shows.
  let drafted0 = false;
  createEffect(on(() => props.anyOpen, (open) => {
    if (!open || drafted0) return;
    drafted0 = true;
    props.onOpen();
    if (props.paths.length) void write(false);
  }));
  const save = async () => {
    if (!canSave()) return;
    setSaving(true); setError('');
    try {
      const done = await api.commitLocal(props.id, props.paths, message());
      turn++;
      setSubject(''); setBody(''); setDrafted(''); setWriting(false);
      props.onSaved(t('commit.saved', { commit: done.commit, branch: props.branch ?? '' }));
    } catch (reason) { setError(failureText(reason)); }
    finally { setSaving(false); }
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (props.onSend) props.onSend();
    else void save();
  };
  return (
    <section class="commit-foot" aria-label={t('commit.title')}>
      <Show when={props.readError}><p class="commit-error" role="alert">{t('commit.readFailed')} {props.readError?.trim()}</p></Show>
      <Show when={!props.anyOpen && !props.readError}><p class="side-meta" role="status">{t('changes.nothingToCommit')}</p></Show>
      <Show when={props.anyOpen}>
        <div class="commit-box">
          <div class="commit-head">
            <h3>{t('commit.title')}</h3>
            <Show when={byAi()}><span class="commit-ai">{t('commit.byAi')}</span></Show>
            <button class="btn ghost" disabled={writing() || saving() || !props.paths.length} onClick={() => void write(true)}>{t('commit.again')}</button>
          </div>
          <div class="commit-message">
            <input class="commit-subject" aria-label={t('commit.subject')} value={subject()} onInput={(event) => setSubject(event.currentTarget.value)} onKeyDown={keys} />
            <textarea class="commit-body" rows="2" aria-label={t('commit.body')} value={body()} onInput={(event) => setBody(event.currentTarget.value)} onKeyDown={keys} />
          </div>
          <Show when={writing()}><p class="side-meta" role="status">{t('commit.writing')}</p></Show>
          <Show when={noAi()}><p class="side-meta" role="status">{t('commit.noAi')}</p></Show>
          <Show when={error()}><p class="commit-error" role="alert">{error()}</p></Show>
          <div class="commit-actions">
            <div class="commit-local">
              <h4>{t('commit.local', { n: props.paths.length })}</h4>
              <p class="side-meta">{t('commit.onlyHere')}</p>
              <button class="btn outline" disabled={!canSave()} title={props.onSend ? undefined : t('commit.shortcut')} onClick={() => void save()}>
                <Icon name="commit" small />{t(saving() ? 'commit.saving' : 'commit.save')}
              </button>
            </div>
            <div class="commit-github">
              <h4>{t('commit.github', { repo: props.repo ?? '', base: props.base ?? 'main' })}</h4>
              <p class="side-meta">{t('commit.fromBranch', { n: props.paths.length })} <code>{props.branch ?? ''}</code></p>
              <button class="btn primary" disabled={!props.onSend || !props.paths.length} onClick={() => props.onSend?.()}>
                <Icon name="pr" small />{t('commit.sendGitHub')}<kbd>{t('commit.sendKey')}</kbd>
              </button>
            </div>
          </div>
        </div>
      </Show>
    </section>
  );
}
