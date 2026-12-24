// What voice input shows in the message box (docs/design/voice.md): the microphone button, the strip while it listens (level,
// time, cancel, done) and the line under the box for a result that needs a word (nothing heard, a refusal, a file name to offer).
import { createEffect, createSignal, Show } from 'solid-js';
import { api, type DictationStatus, failureOf } from './api.ts';
import { MAX_SECONDS, WARN_SECONDS, type Recogniser, type Voice } from './dictation.ts';
import { Icon } from './Glyphs.tsx';
import { bytes, failureText, lang, t } from './i18n.ts';
import { keysOf } from './keys.ts';
import type { Key } from './locales/en.ts';
import './voice.css';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function MicButton(props: { voice: Voice; disabled?: boolean }) {
  const on = () => props.voice.active();
  return (
    <button
      type="button"
      class="iconbtn voice-btn"
      classList={{ on: on() }}
      disabled={props.disabled && !on()}
      aria-pressed={on()}
      aria-label={t(on() ? 'voice.done' : 'voice.start')}
      title={`${t(on() ? 'voice.done' : 'voice.start')} (${keysOf('dictate')})`}
      // The box keeps its caret: the words land where it is.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => props.voice.toggle()}
    >
      <Icon name="mic" small />
    </button>
  );
}

export function VoiceStrip(props: { voice: Voice }) {
  const v = props.voice;
  const word = (): Key => (v.state() === 'starting' ? 'voice.starting' : v.state() === 'finishing' ? 'voice.finishing' : v.loading() ? 'voice.loading' : 'voice.listening');
  return (
    <Show when={v.active()}>
      <div class="voice-strip" data-voice={v.state()}>
        {/* One announcement per state, never one per level or per second. */}
        <span class="voice-say" role="status" aria-live="polite">{t(word())}</span>
        <span class="voice-meter" aria-hidden="true"><span class="voice-level" style={{ transform: `scaleX(${v.state() === 'recording' ? Math.max(0.04, v.level()) : 0.04})` }} /></span>
        <span class="voice-time" aria-hidden="true">{clock(v.seconds())}</span>
        <Show when={v.warning()}>
          <span class="voice-warn" role="status">{t('voice.warn', { n: MAX_SECONDS - Math.min(MAX_SECONDS, Math.max(WARN_SECONDS, v.seconds())) })}</span>
        </Show>
        <button type="button" class="btn" onMouseDown={(e) => e.preventDefault()} onClick={() => v.cancel()}>{t('voice.cancel')}</button>
        <button type="button" class="btn primary" disabled={v.state() === 'finishing'} onMouseDown={(e) => e.preventDefault()} onClick={() => v.toggle()}>{t('voice.done')}</button>
      </div>
    </Show>
  );
}

/** Faber does not install uv (docs/design/audio-runtimes.md): the way forward is its own install page. */
export const openUvPage = () => api.openLink('https://docs.astral.sh/uv/getting-started/installation/');

/** The sentence for the person's next step after a refusal, with the size of the install when that is the step. */
export function VoiceNotice(props: { voice: Voice; offer?: { name: string; path: string }; onOffer: () => void; onDismissOffer: () => void }) {
  const v = props.voice;
  // `null`: the status could not be read, so Install is offered and says why it fails.
  const [kit, setKit] = createSignal<DictationStatus['kit'] | null>();
  const [stillNoUv, setStillNoUv] = createSignal(false);
  const [checking, setChecking] = createSignal(false);
  const [installing, setInstalling] = createSignal(false);
  const [failed, setFailed] = createSignal<string>();
  const install = async () => {
    setInstalling(true);
    setFailed(undefined);
    try {
      await api.toolsInstall('faster-whisper');
      v.dismiss();
    } catch (error) {
      setFailed(failureText(failureOf(error)));
    } finally {
      setInstalling(false);
    }
  };
  const read = () => api.dictationStatus(lang()).then((s) => s.kit, () => null).then((found) => (setKit(found), found));
  // Read anew each time the notice asks for the install: the person may have installed uv since.
  createEffect(() => {
    if (v.notice()?.kind !== 'install') return;
    setKit(undefined);
    setFailed(undefined);
    setStillNoUv(false);
    void read();
  });
  const needsUv = () => kit()?.uv === false && !kit()?.installed;
  const recheck = async () => {
    setChecking(true);
    setFailed(undefined);
    setStillNoUv((await read())?.uv === false);
    setChecking(false);
  };
  const size = () => (kit()?.size ? bytes(kit()!.size) : '…');
  return (
    <>
      <Show when={v.notice()} keyed>
        {(notice) => (
          <p class="voice-note" role="status" data-voice-notice={notice.kind}>
            <Show when={notice.kind === 'nothing'}>{t('voice.nothing')}</Show>
            <Show when={notice.kind === 'long'}>{t('voice.long')}</Show>
            <Show when={notice.kind === 'better'}>{t('voice.better')}</Show>
            <Show when={notice.kind === 'problem' ? notice : undefined} keyed>{(n) => <>{failureText({ key: n.key })}</>}</Show>
            <Show when={notice.kind === 'install'}>
              {failed() ?? (needsUv() ? t(stillNoUv() ? 'voice.uvStill' : 'voice.uv') : t('voice.install', { size: size() }))}
              <Show when={needsUv()}>
                <button type="button" class="btn" onMouseDown={(e) => e.preventDefault()} onClick={() => void openUvPage().catch((error) => setFailed(failureText(failureOf(error))))}>{t('catalog.getUv')}</button>
                <button type="button" class="btn" disabled={checking()} onMouseDown={(e) => e.preventDefault()} onClick={() => void recheck()}>{t('setup.checkAgain')}</button>
              </Show>
              <Show when={kit() !== undefined && !needsUv()}>
                <button type="button" class="btn" disabled={installing()} onMouseDown={(e) => e.preventDefault()} onClick={() => void install()}>
                  {t(installing() ? 'voice.installing' : 'voice.installNow')}
                </button>
              </Show>
            </Show>
            <button type="button" class="iconbtn" aria-label={t('voice.dismiss')} onMouseDown={(e) => e.preventDefault()} onClick={() => v.dismiss()}><Icon name="close" small /></button>
          </p>
        )}
      </Show>
      <Show when={props.offer} keyed>
        {(offer) => (
          <p class="voice-note" role="status" data-voice-notice="file">
            {t('voice.file', { name: offer.path })}
            <button type="button" class="btn" onMouseDown={(e) => e.preventDefault()} onClick={() => props.onOffer()}>{t('voice.fileYes')}</button>
            <button type="button" class="iconbtn" aria-label={t('voice.dismiss')} onMouseDown={(e) => e.preventDefault()} onClick={() => props.onDismissOffer()}><Icon name="close" small /></button>
          </p>
        )}
      </Show>
    </>
  );
}

/** The microphone the person picked in Settings, read once when the first message box opens and kept up to date by Settings. */
const [device, setDevice] = createSignal<string>();
let primed = false;
export const voiceDevice = device;
export const setVoiceDevice = setDevice;
export function primeVoice() {
  if (primed) return;
  primed = true;
  void api.dictationStatus(lang()).then((s) => setDevice(s.device), () => { primed = false; });
}

/** 16-bit samples as base64 of their little-endian bytes (every system Faber runs on is little-endian). */
export function pcmBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** The recogniser behind the engine's commands (docs/design/voice.md). */
export const engineRecogniser: Recogniser = {
  start: (hints) => api.dictationStart(lang(), hints).then((s) => ({ session: s.session, better: s.better })),
  piece: (session, seq, pcm) => api.dictationPiece(session, seq, pcmBase64(pcm)).then((p) => ({ text: p.text, heard: p.heard })),
  end: (session, release) => api.dictationEnd(session, release),
};
