import { createEffect, createSignal } from 'solid-js';
import type { UpdateStatus } from './api.ts';
import { Collapse } from './controls.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { t } from './i18n.ts';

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
