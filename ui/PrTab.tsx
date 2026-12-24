import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { api, type Follow, type PrView } from './api.ts';
import { Delta } from './AgentChat.tsx';
import { Icon } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';
import { attempt } from './refused.ts';
import { everyWhileShown } from './idle.ts';
import { elapsed } from './running.ts';

type Check = PrView['checks'][number];
type Comment = PrView['comments'][number];

/** How long a check ran, or how long ago a comment was written, in the screen's short time words. */
const span = (from: number, to: number) => { const e = elapsed(from, to); return t(e.key, { n: e.n }); };
const quote = (text: string) => text.slice(0, 1000).split('\n').map((line) => `> ${line}`).join('\n');

/** Why "Merge" is off, in one line. */
export function blockedWords(view: PrView): string {
  const blocked = view.blocked;
  if (!blocked) return '';
  if (blocked.why === 'failing') return t('pr.blocked.failing', { checks: blocked.checks.join(', ') });
  return t(`pr.blocked.${blocked.why}`, { base: view.base });
}

/** The words a failed check or a comment puts in the conversation's box: a request the person reads and sends. */
export function fixRequest(view: PrView, check: Check): string {
  const details = [check.said, check.link].filter(Boolean).join(' ') || t('pr.noDetails');
  return t('pr.fixRequest', { name: check.name, number: view.number, details });
}
export function replyRequest(view: PrView, comment: Comment): string {
  return t('pr.replyRequest', { author: comment.author, number: view.number, quote: quote(comment.body) });
}

/** The PR tab (board 5-17): the pull request a project conversation follows, as the person's own gh read it. Its checks and
 * comments become requests in the conversation's box with one click; merging is the person's click alone, open only when every
 * check passed and GitHub says it merges, and it says why when it is not. Every text is GitHub's and is shown as plain text. */
export function PrTab(props: { id: string; follow: Follow; onAsk: (text: string) => void; onChanges?: () => void }) {
  const [view, setView] = createSignal<PrView>();
  const [error, setError] = createSignal('');
  const [confirming, setConfirming] = createSignal(false);
  const [merging, setMerging] = createSignal(false);
  const [result, setResult] = createSignal<{ ok: boolean; text: string }>();
  const [now, setNow] = createSignal(Date.now());
  let turn = 0;
  // GitHub often answers "not known yet" for mergeability right after a change: one more read a little later, once per view.
  let again: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(again));
  const load = async (fresh: boolean, retry = false) => {
    const mine = ++turn;
    try {
      const read = await api.prView(props.id, fresh);
      if (mine !== turn) return;
      setView(read); setError('');
      clearTimeout(again);
      again = read.blocked?.why === 'unknown' && !retry ? setTimeout(() => void load(true, true), 5_000) : undefined;
    } catch (reason) { if (mine === turn) setError(failureText(reason)); }
  };
  // Read now when the tab opens, again each minute while the window is shown and the tab open, and when following's line moves.
  everyWhileShown(60_000, () => { setNow(Date.now()); void load(true); });
  createEffect(on(() => props.id, () => { setView(undefined); setConfirming(false); setResult(undefined); void load(true); }));
  createEffect(on(() => `${props.follow.state}\0${props.follow.head ?? ''}\0${props.follow.since}`, () => void load(true), { defer: true }));
  let mergeButton: HTMLButtonElement | undefined;
  let resultLine: HTMLParagraphElement | undefined;
  const backToMerge = () => queueMicrotask(() => mergeButton?.focus());
  const merge = async (v: PrView) => {
    setMerging(true); setResult(undefined);
    try {
      await api.prMerge(props.id, v.headOid, v.method ?? '');
      setResult({ ok: true, text: t('pr.merged', { base: v.base }) });
      setMerging(false); setConfirming(false);
      // Merge goes away with the open pull request: focus goes to the line that says it merged.
      queueMicrotask(() => resultLine?.focus());
      void load(true);
    } catch (reason) {
      setResult({ ok: false, text: failureText(reason) });
      setMerging(false); setConfirming(false); backToMerge();
      // The engine read it again before refusing: the kept view says why now.
      void load(false);
    }
  };
  return (
    <div class="rc-body pr-view" aria-busy={!view() && !error()}>
      <h2 id="running-title" class="sr-only">{t('pr.tab')}</h2>
      <Show when={error() && !view()}><p class="commit-error" role="alert">{error()}</p></Show>
      <Show when={view()} fallback={<Show when={!error()}><p class="side-meta" role="status">{t('pr.reading')}</p></Show>}>{(v) => <>
        <header class="pr-head">
          <p class="side-meta pr-repo">{props.follow.repo}</p>
          <p class="pr-title"><b class="num">#{v().number}</b> <span class="pr-state" data-state={v().draft && v().state === 'open' ? 'draft' : v().state}>{t(v().draft && v().state === 'open' ? 'pr.state.draft' : `pr.state.${v().state}`)}</span> <span>{v().title}</span></p>
          <p class="side-meta pr-branches"><Icon name="branch" small /> {t('pr.branches', { head: v().head, base: v().base, commits: t('pr.commits', { n: v().commits }), files: t('pr.files', { n: v().files }) })}</p>
        </header>
        <section aria-labelledby="pr-checks">
          <h3 id="pr-checks" class="term-label">{t('pr.checks')}<Show when={v().failing}>{' '}<span class="pane-count">{v().failing}</span></Show></h3>
          <Show when={v().checks.length} fallback={<p class="side-meta">{t('pr.noChecks')}</p>}>
            <ul class="pr-checks">
              <For each={v().checks}>{(check) => (
                <li class="pr-check" data-state={check.state}>
                  <span class="term-mark" data-state={check.state === 'passing' ? 'passed' : check.state === 'failing' ? 'failed' : 'running'} aria-hidden="true">
                    {check.state === 'passing' ? <Icon name="check" small /> : check.state === 'failing' ? <Icon name="close" small /> : <i />}
                  </span>
                  <span class="pr-check-text">
                    <b>{check.name}</b>
                    <span class="side-meta">{t(`pr.check.${check.state}`)}<Show when={check.seconds !== undefined}>{` · ${span(0, (check.seconds ?? 0) * 1000)}`}</Show></span>
                    <Show when={check.said}><span class="side-meta">{check.said}</span></Show>
                  </span>
                  <Show when={check.state === 'failing'}>
                    <button type="button" class="btn secondary" onClick={() => props.onAsk(fixRequest(v(), check))}>{t('pr.fix')}</button>
                  </Show>
                </li>
              )}</For>
            </ul>
          </Show>
        </section>
        <Show when={v().comments.length}>
          <section aria-labelledby="pr-comments">
            <h3 id="pr-comments" class="term-label">{t('pr.comments')}</h3>
            <ul class="pr-comments">
              <For each={v().comments}>{(comment) => (
                <li class="pr-comment">
                  <p class="pr-comment-head"><b>{comment.author}</b>
                    <span class="side-meta">{[comment.review ? t('pr.review') : '', comment.at ? t('pr.ago', { time: span(comment.at, now()) }) : ''].filter(Boolean).join(' · ')}</span></p>
                  <p class="pr-text">{comment.body}</p>
                  <button type="button" class="btn ghost" onClick={() => props.onAsk(replyRequest(v(), comment))}>{t('pr.reply')}</button>
                </li>
              )}</For>
            </ul>
          </section>
        </Show>
        <Show when={v().body}>
          <section aria-labelledby="pr-body">
            <h3 id="pr-body" class="term-label">{t('pr.description')}</h3>
            <p class="pr-text pr-body">{v().body}</p>
          </section>
        </Show>
        <div class="pr-files">
          <span>{t('pr.files', { n: v().files })}</span>
          <Delta change={{ added: v().additions, removed: v().deletions }} />
          <Show when={props.onChanges}><button type="button" class="btn ghost" onClick={() => props.onChanges?.()}>{t('pr.viewChanges')}</button></Show>
          <button type="button" class="btn ghost" onClick={() => attempt(() => api.openLink(props.follow.url))}>{t('pr.openSite')}</button>
        </div>
        <Show when={v().state === 'open'}>
          <div class="pr-merge commit-foot">
            <Show when={v().blocked}><p class="side-meta pr-why" role="status">{blockedWords(v())}</p></Show>
            <Show when={confirming()} fallback={
              <button type="button" class="btn primary" ref={(el) => (mergeButton = el)} disabled={!!v().blocked || !v().method || merging()}
                onClick={() => { setResult(undefined); setConfirming(true); }}>{t('pr.merge', { base: v().base })}</button>
            }>
              <div class="pr-confirm" role="group" aria-label={t('pr.merge', { base: v().base })}>
                <p>{t('pr.confirm', { number: v().number, repo: props.follow.repo, base: v().base, method: t(`pr.method.${v().method ?? 'merge'}`) })}</p>
                <div class="term-actions">
                  <button type="button" class="btn primary" ref={(el) => queueMicrotask(() => el.focus())} disabled={merging()} onClick={() => void merge(v())}>{t(merging() ? 'pr.merging' : 'pr.confirmYes')}</button>
                  <button type="button" class="btn ghost" disabled={merging()} onClick={() => { setConfirming(false); backToMerge(); }}>{t('pr.cancel')}</button>
                </div>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={result()}>{(r) => <p class={r().ok ? 'side-meta pr-result' : 'commit-error pr-result'} tabindex="-1" ref={(el) => (resultLine = el)} role={r().ok ? 'status' : 'alert'}>{r().text}</p>}</Show>
        <Show when={error()}><p class="commit-error" role="alert">{error()}</p></Show>
      </>}</Show>
    </div>
  );
}
