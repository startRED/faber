import { createSignal } from 'solid-js';
import type { LocalDownload, LocalMeasured, LocalStatus } from './api.ts';
import { amount, bytes, t } from './i18n.ts';

/** What the model on this PC is doing now (R622), as the engine last said it. */
export const [localStatus, setLocalStatus] = createSignal<LocalStatus>();
/** The last word on each model, or the engine, that is being downloaded, by its id: two that speak at once are both heard. */
export const [localDownloads, setLocalDownloads] = createSignal<Record<string, LocalDownload>>({});
export const heardLocalDownload = (d: LocalDownload) => setLocalDownloads((now) => ({ ...now, [d.id]: d }));

/** Tokens a second, with a decimal while it is slow enough for one to matter. */
export const localSpeed = (speed: number) => t('local.speed', { n: amount(speed, speed < 10 ? 1 : 0) });

const percent = (share: number | undefined) => Math.round((share ?? 0) * 100);

/** The line under a reply that waits for this model: loading and reading take minutes on a home PC, so they say how far they are. */
export function localWaitLine(id: string | undefined): string {
  const status = localStatus();
  if (!status || status.id !== id) return '';
  if (status.state === 'loading') return t('local.wait.loading');
  if (status.state !== 'reading') return '';
  const line = t('local.wait.reading', { n: percent(status.progress) });
  return status.read ? `${line} · ${localSpeed(status.read)}` : line;
}

/** The state beside a model's name in Settings. */
export function localStateLine(status: LocalStatus | undefined): string {
  switch (status?.state) {
    case 'loading': return t('local.state.loading');
    case 'ready': return t('local.state.ready');
    case 'reading': return t('local.state.reading', { n: percent(status.progress) });
    case 'writing': return t('local.state.writing');
    case 'failed': return t('local.state.failed');
    default: return t('local.state.off');
  }
}

/** The few words for it in the top bar of a conversation: how fast it writes, unless it is loading or reading. None when it is not
 * loaded. */
export function localFace(status: LocalStatus | undefined): string {
  switch (status?.state) {
    case 'loading': return t('local.face.loading');
    case 'reading': return t('local.face.reading', { n: percent(status.progress) });
    case 'ready':
    case 'writing': return status.write ? localSpeed(status.write) : t(status.state === 'ready' ? 'local.face.ready' : 'local.state.writing');
    default: return '';
  }
}

/** One step of an agent reads about 2,000 tokens and writes about 500: past 40 seconds a person waits, and past 2 minutes a task
 * of ten steps takes the whole evening. */
const paceOf = (measured: LocalMeasured) => {
  const step = 2000 / Math.max(measured.read, 0.01) + 500 / Math.max(measured.write, 0.01);
  return step <= 40 ? 'good' : step <= 120 ? 'slow' : 'tooSlow';
};
/** What the test says about a model here. */
export function localVerdict(measured: LocalMeasured | null | undefined): { line: string; warn: boolean } {
  if (!measured) return { line: t('local.untested'), warn: false };
  const pace = paceOf(measured);
  const line = t(`local.verdict.${pace}`, { read: Math.round(measured.read), write: Math.round(measured.write) });
  return { line: measured.tools ? line : `${line} ${t('local.verdict.noTools')}`, warn: !measured.tools || pace === 'tooSlow' };
}

/** The same verdict in the few words of a line that already says other things. */
export function localPace(measured: LocalMeasured | null | undefined): { line: string; warn: boolean } {
  if (!measured) return { line: t('local.short.untested'), warn: false };
  if (!measured.tools) return { line: t('local.short.noTools'), warn: true };
  const pace = paceOf(measured);
  return { line: t(`local.short.${pace}`), warn: pace === 'tooSlow' };
}

/** How far a download is, or why it stopped. */
export function localDownloadLine(d: LocalDownload): string {
  const far = { done: bytes(d.done), size: bytes(d.size) };
  switch (d.state) {
    case 'waiting': return t('local.get.waiting');
    case 'checking': return t('local.get.checking');
    case 'installing': return t('local.get.installing');
    case 'running': return d.speed ? t('local.get.runningAt', { ...far, speed: bytes(d.speed) }) : t('local.get.running', far);
    default: return t('local.get.paused', far);
  }
}
