import { createResource, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { api, type Choice, type Project } from './api.ts';
import { failureText, t } from './i18n.ts';

export type RequestWorkView = { id: string; request: string } | { id: string; sourceMessage: string };

export function RequestWork(props: {
  view: RequestWorkView;
  projects: Project[];
  choice: Choice;
  onClose: () => void;
  onFile: (path: string) => void;
  onContinue: (projectId: string, id: string) => void;
}) {
  const [summary, setSummary] = createSignal('');
  const [projectId, setProjectId] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<unknown>();
  const [rows] = createResource(async () => {
    const view = props.view;
    if (!('request' in view)) return;
    try {
      return await api.requestDeliveries(view.id, view.request);
    } catch (err) {
      setError(err);
    }
  });
  let dialog: HTMLDialogElement | undefined;
  const close = () => { if (!busy()) props.onClose(); };
  onMount(() => {
    const before = document.activeElement;
    dialog?.showModal();
    onCleanup(() => {
      dialog?.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    });
  });
  const canSend = () => !busy() && !!projectId() && !!summary().trim() && new TextEncoder().encode(summary().trim()).length <= 4000 && !summary().trimStart().startsWith('/');
  const send = async () => {
    if (!canSend() || !('sourceMessage' in props.view)) return;
    setBusy(true);
    setError(undefined);
    const project = projectId();
    try {
      const id = await api.continueProjectSummary(props.view.id, props.view.sourceMessage, project, summary(), props.choice);
      props.onContinue(project, id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const deliveries = () => 'request' in props.view;
  const formatTime = (time: number) => new Date(time).toLocaleString();

  return <Portal>
    <dialog ref={(element) => { dialog = element; }} class="rewind-confirm" aria-labelledby="request-work-title" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); close(); }}>
      <h2 id="request-work-title">{t(deliveries() ? 'requestWork.files' : 'requestWork.continue')}</h2>
      <Show when={error()}>{(err) => <p role="alert">{failureText(err())}</p>}</Show>
      <Show when={deliveries()} fallback={
        <form class="request-work-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label>{t('requestWork.destination')}
            <select class="field" value={projectId()} onChange={(e) => setProjectId(e.currentTarget.value)} disabled={busy()}>
              <option value="">&nbsp;</option>
              <For each={props.projects}>{(project) => <option value={project.id}>{project.name}</option>}</For>
            </select>
          </label>
          <label>{t('requestWork.summary')}
            <textarea rows={5} maxlength={4000} value={summary()} onInput={(e) => setSummary(e.currentTarget.value)} disabled={busy()} required />
          </label>
          <div class="rewind-actions">
            <button type="submit" class="btn primary" disabled={!canSend()}>{t('requestWork.send')}</button>
            <button type="button" class="btn" disabled={busy()} onClick={close}>{t('rewind.cancel')}</button>
          </div>
        </form>
      }>
        <Show when={rows.loading}><p role="status">{t('requestWork.loading')}</p></Show>
        <Show when={rows()?.length === 0}><p>{t('requestWork.empty')}</p></Show>
        <ul class="request-work-files">
          <For each={rows()}>{(row) => <li>
            <Show when={row.state === 'current' || row.state === 'superseded'} fallback={<span>{row.path}</span>}>
              <button type="button" class="btn" onClick={() => { props.onFile(row.path); close(); }}>
                {row.path}{row.state === 'superseded' ? ' · ' + t('requestWork.state.current') : ''}
              </button>
            </Show>
            <p>{t(`requestWork.state.${row.state}`)}{row.newerAt != null ? ' · ' + formatTime(row.newerAt) : ''}</p>
            <Show when={row.proof} fallback={<Show when={row.state === 'current' || row.state === 'superseded'}><p class="side-meta">{t('requestWork.noProof')}</p></Show>}>
              {(proof) => <p class="side-meta">{t(`requestWork.proof.${proof().kind}`)} · {formatTime(proof().ended)}</p>}
            </Show>
          </li>}</For>
        </ul>
        <div class="rewind-actions"><button type="button" class="btn" onClick={close}>{t('requestWork.close')}</button></div>
      </Show>
    </dialog>
  </Portal>;
}
