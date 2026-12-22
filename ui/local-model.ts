import { createSignal } from 'solid-js';
import type { LocalStatus } from './api.ts';
import { t } from './i18n.ts';

/** What the model on this PC is doing now (R622), as the engine last said it. */
export const [localStatus, setLocalStatus] = createSignal<LocalStatus>();

const percent = (share: number | undefined) => Math.round((share ?? 0) * 100);

/** The line under a reply that waits for this model: loading and reading take minutes on a home PC, so they say how far they are. */
export function localWaitLine(id: string | undefined): string {
  const status = localStatus();
  if (!status || status.id !== id) return '';
  if (status.state === 'loading') return t('local.wait.loading');
  return status.state === 'reading' ? t('local.wait.reading', { n: percent(status.progress) }) : '';
}

/** The state beside a model's name in Settings. */
export function localStateLine(status: LocalStatus | undefined): string {
  const speed = status?.speed ? Math.round(status.speed) : undefined;
  switch (status?.state) {
    case 'loading': return t('local.state.loading');
    case 'ready': return t('local.state.ready');
    case 'reading': return t('local.state.reading', { n: percent(status.progress) });
    case 'writing': return speed ? t('local.state.writingAt', { n: speed }) : t('local.state.writing');
    case 'failed': return t('local.state.failed');
    default: return t('local.state.off');
  }
}
