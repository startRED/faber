import { createEffect, createSignal, Show } from 'solid-js';
import { api, type UpdateStatus } from './api.ts';
import { Collapse } from './controls.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { fromEngine, t } from './i18n.ts';

/** The words for where the install is: the download adds how far it is, a whole percent or, with no size, the megabytes. */
export function updateText(status: UpdateStatus): string {
  switch (status.phase) {
    case 'checking':
      return t('update.checking');
    case 'downloading':
      if (status.percent !== undefined) return t('update.downloadingPercent', { percent: status.percent });
      if (status.mb !== undefined) return t('update.downloadingSize', { mb: status.mb });
      return t('update.downloading');
    case 'installing':
      return t('update.installing');
    default:
      return '';
  }
}

/** The sidebar's calm line while an update downloads or installs. Looking for one says nothing: it is over in a moment. */
export function UpdateLine(props: { status: UpdateStatus }) {
  const visible = () => props.status.phase === 'downloading' || props.status.phase === 'installing';
  // The line grows in and shrinks away, so the rows under it never jump; it keeps its last words while it leaves.
  const [held, setHeld] = createSignal('');
  createEffect(() => {
    if (visible()) setHeld(updateText(props.status));
  });
  return (
    <Collapse open={visible()}>
      <div class="upd busy" role="status">
        <StateGlyph state="working" small />
        {held()}
      </div>
    </Collapse>
  );
}

const FAILED = { space: 'update.failedSpace', blocked: 'update.failedBlocked', open: 'update.failedOpen', other: 'update.failedOther' } as const;

/** What the last install left when it did not happen: which version, why, and that this one goes on working. With no
 * update downloaded, Try again looks for it and downloads it; restarting stays the person's own press, on the control below. */
export function UpdateFailed(props: { status: UpdateStatus; version: string }) {
  const visible = () => !!props.status.failed && props.status.phase !== 'installing';
  const [held, setHeld] = createSignal('');
  createEffect(() => {
    const failed = props.status.failed;
    if (failed && visible()) setHeld(`${t(FAILED[failed.reason], { version: failed.version })} ${t('update.failedStill', { version: props.version })}`);
  });
  const [lookFailed, setLookFailed] = createSignal<string>();
  const look = () => {
    setLookFailed(undefined);
    api.updateCheck().catch((error) => setLookFailed(fromEngine(String(error))));
  };
  return (
    <Collapse open={visible()}>
      <div class="upd failed" role="status">{held()}</div>
      <Show when={props.status.phase === 'none' || props.status.phase === 'checking'}>
        <Show when={props.status.phase === 'none' && lookFailed()}>{(words) => <div class="upd" role="alert">{words()}</div>}</Show>
        <button type="button" class="upd act" disabled={props.status.phase === 'checking'} onClick={look}>
          {t(props.status.phase === 'checking' ? 'update.checking' : 'update.failedRetry')}
        </button>
      </Show>
    </Collapse>
  );
}
