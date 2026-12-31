import { createEffect, createResource, createSignal, on, Show, type Signal } from 'solid-js';
import { api, failureOf } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';

/** What the person has in a conversation's commit box: kept here because the tab unmounts when another one shows. */
type Kept = {
  subject: string; body: string;
  /** The words as the AI wrote them: the tag stays only while they are the person's to read as written. */
  drafted: string;
  /** What that draft was written from (`from` below), and the call still writing one. */
  draftedFor: string; asking?: { from: string; text: Promise<string> };
  noAi: boolean; failed: string;
  /** The files unticked: a file that appears later starts ticked. */
  left: ReadonlySet<string>;
};
const EMPTY: Kept = { subject: '', body: '', drafted: '', draftedFor: '', noAi: false, failed: '', left: new Set() };
// In memory only and bounded: the conversation looked at longest ago goes first.
const MOST_KEPT = 50;
const boxes = new Map<string, Signal<Kept>>();
export function keptFor(id: string) {
  const signal = boxes.get(id) ?? createSignal(EMPTY);
  boxes.delete(id);
  boxes.set(id, signal);
  if (boxes.size > MOST_KEPT) boxes.delete(boxes.keys().next().value!);
  const [read, set] = signal;
  return [read, (part: Partial<Kept>) => void set((now) => ({ ...now, ...part }))] as const;
}

/** The footer of the Changes tab (board 5-19): the message the AI drafted, which the person reads and edits, a local commit on the
 * conversation's own branch, and the send to GitHub beside it. Saving a commit sends nothing anywhere. */
export function CommitBox(props: {
  id: string; paths: string[];
  /** Changes when the AI has replied or edited since: an untouched draft from before is out of date. */
  version: string; totals: { added: number; removed: number }; anyOpen: boolean; readError?: string; branch?: string;
  /** The project's folder name and the branch the pull request merges into, named on the GitHub side. */
  repo?: string; base?: string;
  onOpen: () => void; onSaved: (line: string) => void;
  /** "Revisar envio ao GitHub": asks the conversation's AI to prepare the pull request, and waits for the person. */
  onSend?: () => void;
  /** Whether there is a GitHub to send to is still being read: the shortcut waits for it. */
  finding?: boolean;
  /** There is no GitHub to send to: what is saved can be brought into the project's folder here. */
  alone?: boolean;
}) {
  const box = () => keptFor(props.id)[0]();
  const keep = (part: Partial<Kept>) => keptFor(props.id)[1](part);
  const writing = () => !!box().asking;
  const [saving, setSaving] = createSignal(false);
  const [bringing, setBringing] = createSignal(false);
  // Asked once nothing is left to save: until then the next step is the save.
  const [waiting, { refetch }] = createResource(
    () => (props.alone && !props.anyOpen && !props.readError ? ([props.id, props.version] as const) : undefined),
    ([id]) => api.commitWaiting(id).then((home) => home && { ...home, id }, () => null),
  );
  const home = () => { const now = waiting(); return props.alone && !props.anyOpen && now?.id === props.id ? now : undefined; };
  const bring = async (to: string) => {
    if (bringing()) return;
    const id = props.id;
    setBringing(true); setError('');
    try {
      const { branch } = await api.commitBring(id, to);
      if (props.id === id) props.onSaved(t('commit.brought', { branch }));
    } catch (reason) { if (props.id === id) setError(failureText(reason)); }
    finally { setBringing(false); void refetch(); }
  };
  const [error, setError] = createSignal('');
  // Words in either field are a message: git takes the first line written as the title.
  const words = (from: Kept) => [from.subject.trim(), from.body.trim()].filter(Boolean).join('\n\n');
  const message = () => words(box());
  const byAi = () => !!box().drafted && message() === box().drafted;
  const canSave = () => props.paths.length > 0 && !!message() && !saving();
  const from = () => [props.version, ...props.paths].join('\n');

  // A draft never replaces words the person typed, unless they asked for it to be written again. It lands in what is kept, so
  // it arrives even when the tab was left while it was being written; a later call, or a save, makes this one stale.
  const write = (again: boolean) => {
    const id = props.id, source = from();
    const asking = { from: source, text: api.commitMessage(id, props.paths) };
    keep({ asking, noAi: false, failed: '' }); setError('');
    const answer = (part: (now: Kept) => Partial<Kept>) => {
      const [now, set] = keptFor(id);
      if (now().asking === asking) set({ ...part(now()), asking: undefined });
    };
    void asking.text.then((text) => answer((now) => {
      if (!again && words(now) && words(now) !== now.drafted) return { draftedFor: source };
      const [first, ...rest] = text.trim().split('\n');
      const next = { subject: first ?? '', body: rest.join('\n').trim() };
      return { ...next, drafted: words({ ...now, ...next }), draftedFor: source };
    }), (reason: unknown) => answer(() => (failureOf(reason).key === 'error.commit.noAi' ? { noAi: true } : { failed: failureText(reason) })));
  };
  // The box is created with the commit setup, before the file list is read: a draft is asked when the box first shows, only
  // where there is no message of the person's and no draft of the AI's for the files ticked and the changes there now.
  let shownFor: string | undefined;
  createEffect(on(() => [props.id, props.anyOpen] as const, ([id, open]) => {
    if (!open || shownFor === id) return;
    shownFor = id;
    setError('');
    props.onOpen();
    const now = from();
    if (!props.paths.length || (message() && !byAi()) || box().draftedFor === now || box().asking?.from === now) return;
    // An outdated draft of the AI's leaves at once, so it cannot be saved while the new one is written.
    keep({ subject: '', body: '', drafted: '' });
    write(false);
  }));
  const save = async () => {
    if (!canSave()) return;
    const id = props.id;
    setSaving(true); setError('');
    try {
      const done = await api.commitLocal(id, props.paths, message());
      keptFor(id)[1](EMPTY);
      props.onSaved(t('commit.saved', { commit: done.commit, branch: props.branch ?? '' }));
    } catch (reason) { setError(failureText(reason)); }
    finally { setSaving(false); }
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (props.finding) return;
    if (props.onSend) props.onSend();
    else void save();
  };
  return (
    <section class="commit-foot" aria-label={t('commit.title')}>
      <Show when={props.readError}><p class="commit-error" role="alert">{t('commit.readFailed')} {props.readError?.trim()}</p></Show>
      <Show when={!props.anyOpen && !props.readError}><p class="side-meta" role="status">{t('changes.nothingToCommit')}</p></Show>
      <Show when={home()}>{(there) => (
        <div class="commit-bring">
          <p class="side-meta">{t('commit.waiting', { n: there().commits, branch: there().branch })}</p>
          <Show when={error()}><p class="commit-error" role="alert">{error()}</p></Show>
          <button class="btn primary" disabled={bringing()} onClick={() => void bring(there().branch)}><Icon name="commit" small />{t(bringing() ? 'commit.bringing' : 'commit.bring')}</button>
        </div>
      )}</Show>
      <Show when={props.anyOpen}>
        <div class="commit-box">
          <div class="commit-head">
            <h3>{t('commit.title')}</h3>
            <Show when={byAi()}><span class="commit-ai">{t('commit.byAi')}</span></Show>
            <button class="btn ghost" disabled={writing() || saving() || !props.paths.length} onClick={() => write(true)}>{t('commit.again')}</button>
          </div>
          <div class="commit-message">
            <input class="commit-subject" aria-label={t('commit.subject')} value={box().subject} onInput={(event) => keep({ subject: event.currentTarget.value })} onKeyDown={keys} />
            <textarea class="commit-body" rows="2" aria-label={t('commit.body')} value={box().body} onInput={(event) => keep({ body: event.currentTarget.value })} onKeyDown={keys} />
          </div>
          <Show when={writing()}><p class="side-meta" role="status">{t('commit.writing')}</p></Show>
          <Show when={box().noAi}><p class="side-meta" role="status">{t('commit.noAi')}</p></Show>
          <Show when={error() || box().failed}><p class="commit-error" role="alert">{error() || box().failed}</p></Show>
          <div class="commit-actions">
            <div class="commit-local">
              <h4>{t('commit.local', { n: props.paths.length })}</h4>
              <p class="side-meta">{t('commit.onlyHere')}</p>
              <button class="btn outline" disabled={!canSave()} title={props.onSend ? undefined : t('commit.shortcut')} onClick={() => void save()}>
                <Icon name="commit" small />{t(saving() ? 'commit.saving' : 'commit.save')}
              </button>
            </div>
            <Show when={props.onSend}><div class="commit-github">
              <h4>{t('commit.github', { repo: props.repo ?? '', base: props.base ?? 'main' })}</h4>
              <p class="side-meta">{t('commit.fromBranch', { n: props.paths.length })} <code>{props.branch ?? ''}</code></p>
              <button class="btn primary" disabled={!props.paths.length} onClick={() => props.onSend?.()}>
                <Icon name="pr" small />{t('commit.sendGitHub')}<kbd>{t('commit.sendKey')}</kbd>
              </button>
            </div></Show>
          </div>
        </div>
      </Show>
    </section>
  );
}
