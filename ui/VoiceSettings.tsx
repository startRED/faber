// Settings, Voice (docs/design/voice.md): the speech tool, the language, the model, the microphone and the person's own words.
import { createResource, createSignal, For, onMount, Show } from 'solid-js';
import { api, type DictationPrefs, type Settings as Saved } from './api.ts';
import { microphones } from './capture.ts';
import { Group, Opt } from './controls.tsx';
import { bytes, failureText, LANGUAGES, lang, t } from './i18n.ts';
import { keysOf } from './keys.ts';
import type { Key } from './locales/en.ts';
import { openUvPage, setVoiceDevice } from './Voice.tsx';
import './voice.css';

const MODELS = ['tiny', 'base', 'small', 'medium'] as const;
// What `dictation_start` knows: the language codes of the screen's own languages, plus detection.
const SPOKEN = ['en', 'pt', 'es', 'fr', 'de'] as const;
const WORDS = 60;

export function VoiceSettings(props: { saved: Saved; onSave: (patch: Saved) => Promise<boolean>; onError?: (error: unknown) => void }) {
  const [status, { refetch }] = createResource(() => api.dictationStatus(lang()));
  const [mics, setMics] = createSignal<{ id: string; label: string }[]>([]);
  const [busy, setBusy] = createSignal<string>();
  const [problem, setProblem] = createSignal<string>();
  const [word, setWord] = createSignal('');
  const prefs = (): DictationPrefs => props.saved.dictation ?? {};
  const save = async (patch: Partial<DictationPrefs>): Promise<boolean> => {
    try {
      const ok = await props.onSave({ dictation: { ...prefs(), ...patch } });
      if ('device' in patch) setVoiceDevice(patch.device);
      return ok;
    } catch (error) {
      props.onError?.(error);
      return false;
    }
  };
  onMount(() => void microphones().then(setMics, () => undefined));
  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setProblem(undefined);
    try {
      await work();
    } catch (error) {
      setProblem(failureText(error));
    } finally {
      setBusy(undefined);
      await refetch();
    }
  };
  const needsUv = () => {
    const kit = status()?.kit;
    return !!kit && kit.available && !kit.installed && !kit.uv;
  };
  const [rechecked, setRechecked] = createSignal(false);
  const model = (id: string) => status()?.models.find((m) => m.id === id);
  const words = () => prefs().words ?? [];
  const languageName = (code: string) => LANGUAGES.find((l) => l.code === code || l.code.startsWith(`${code}-`))?.name ?? code;
  return (
    <>
      <Group title={t('set.voice.kit')}>
        <Show when={status()} fallback={<p class="st-extra st-hint" role="status">{t('set.voice.loading')}</p>}>
          {(s) => (
            <Opt id="set-voice-kit" label={t(s().kit.installed ? 'set.voice.kitReady' : 'set.voice.kitMissing')}
              hint={!s().kit.available ? t('set.voice.kitNo') : needsUv() ? t(rechecked() ? 'voice.uvStill' : 'voice.uv') : t('set.voice.shortcut', { keys: keysOf('dictate') })}>
              <Show when={needsUv()}>
                <button type="button" class="btn" onClick={() => { setProblem(undefined); void openUvPage().catch((error) => setProblem(failureText(error))); }}>{t('catalog.getUv')}</button>
                <button type="button" class="btn" disabled={busy() === 'uv'} onClick={() => void run('uv', async () => {}).then(() => setRechecked(true))}>{t('setup.checkAgain')}</button>
              </Show>
              <Show when={!s().kit.installed && s().kit.available && s().kit.uv}>
                <button type="button" class="btn" disabled={busy() === 'kit'} onClick={() => void run('kit', () => api.toolsInstall('faster-whisper'))}>
                  {busy() === 'kit' ? t('set.voice.installing') : t('set.voice.install', { size: bytes(s().kit.size) })}
                </button>
              </Show>
            </Opt>
          )}
        </Show>
        <Show when={problem()}><p class="st-extra st-hint" role="alert">{problem()}</p></Show>
      </Group>
      <Group title={t('set.voice.how')}>
        <Opt id="set-voice-language" label={t('set.voice.language')} hint={t('set.voice.languageHint')} htmlFor="voice-language">
          <select id="voice-language" class="pill" value={prefs().language ?? ''} onChange={(e) => void save({ language: e.currentTarget.value || undefined })}>
            <option value="">{t('set.voice.languageApp')}</option>
            <option value="auto">{t('set.voice.languageAuto')}</option>
            <For each={SPOKEN}>{(code) => <option value={code}>{languageName(code)}</option>}</For>
          </select>
        </Opt>
        <Opt id="set-voice-mic" label={t('set.voice.mic')} hint={t('set.voice.micHint')} htmlFor="voice-mic">
          <select id="voice-mic" class="pill" value={prefs().device ?? ''} onChange={(e) => void save({ device: e.currentTarget.value || undefined })}>
            <option value="">{t('set.voice.micDefault')}</option>
            <For each={mics()}>{(m) => <option value={m.id} selected={m.id === prefs().device}>{m.label}</option>}</For>
          </select>
        </Opt>
      </Group>
      <Group title={t('set.voice.models')}>
        <Opt id="set-voice-model" label={t('set.voice.model')} hint={t('set.voice.modelHint')} htmlFor="voice-model">
          <select id="voice-model" class="pill" value={prefs().model ?? ''} onChange={(e) => void save({ model: e.currentTarget.value || undefined })}>
            <option value="">{t('set.voice.modelAuto')}</option>
            <For each={MODELS.filter((id) => model(id)?.installed)}>{(id) => <option value={id} selected={id === prefs().model}>{t(`set.voice.model.${id}` as Key)}</option>}</For>
          </select>
        </Opt>
        <For each={MODELS}>
          {(id) => (
            <Show when={model(id)}>
              {(m) => (
                <div class="voice-model" data-model={id}>
                  <span class="voice-model-name">
                    <span class="st-name">{m().recommended ? `${t(`set.voice.model.${id}` as Key)} · ${t('set.voice.modelRecommended')}` : t(`set.voice.model.${id}` as Key)}</span>
                    <span class="st-hint">{t(`set.voice.model.${id}.line` as Key)}</span>
                  </span>
                  <Show when={m().installed} fallback={
                    // The smallest model has no file of its own: it arrives with the speech tool.
                    id === 'tiny' ? <span class="st-hint">{t('set.voice.modelWithKit')}</span> : <button type="button" class="btn" disabled={busy() !== undefined || !status()?.kit.installed} onClick={() => void run(id, () => api.dictationModelInstall(id))}>
                      {busy() === id ? t('set.voice.installing') : t('set.voice.install', { size: bytes(m().size) })}
                    </button>
                  }>
                    <Show when={id !== 'tiny'} fallback={<span class="st-hint">{t('set.voice.modelHere')}</span>}>
                      <button type="button" class="btn" disabled={busy() !== undefined} onClick={() => void run(id, async () => {
                        await api.dictationModelRemove(id);
                        if (prefs().model === id) await save({ model: undefined });
                      })}>{t('set.voice.remove')}</button>
                    </Show>
                  </Show>
                </div>
              )}
            </Show>
          )}
        </For>
        <p class="st-extra st-hint voice-note">{t('set.voice.modelConsent')}</p>
      </Group>
      <Group title={t('set.voice.words')}>
        <Opt id="set-voice-words" label={t('set.voice.words')} hint={words().length ? t('set.voice.wordsHint') : `${t('set.voice.wordsHint')} ${t('set.voice.wordsEmpty')}`} htmlFor="voice-word">
          <form class="blocked-host-add" onSubmit={(e) => {
            e.preventDefault();
            const next = word().trim();
            if (next && words().length < WORDS) void save({ words: [...words(), next] }).then((ok) => ok && setWord(''));
          }}>
            <input id="voice-word" class="field" value={word()} maxLength={40} spellcheck={false} onInput={(e) => setWord(e.currentTarget.value)} />
            <button type="submit" class="btn" disabled={!word().trim() || words().length >= WORDS}>{t('set.voice.wordsAdd')}</button>
          </form>
        </Opt>
        <Show when={words().length}>
          <ul class="st-extra blocked-hosts" aria-labelledby="set-voice-words-name">
            <For each={words()}>{(entry) => (
              <li>
                <span>{entry}</span>
                <button type="button" class="btn danger" aria-label={t('set.voice.wordsRemove', { word: entry })} onClick={() => void save({ words: words().filter((w) => w !== entry) })}>{t('set.voice.remove')}</button>
              </li>
            )}</For>
          </ul>
        </Show>
      </Group>
    </>
  );
}
