// Settings, Local models (docs/design/local-models.md): the model files on this PC, how each one runs and the engine that runs them.
import { createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { api, type LocalModel, type LocalModelsView } from './api.ts';
import { Fold, Group, Opt } from './controls.tsx';
import { failureText, t } from './i18n.ts';
import { localStateLine, localStatus, setLocalStatus } from './local-model.ts';
import type { Key } from './locales/en.ts';
import './local-models.css';

type NumberField = { [K in keyof LocalModel]-?: NonNullable<LocalModel[K]> extends number ? K : never }[keyof LocalModel];
/** One number: its limits are the engine's (`LocalModel::checked`), and left empty it is the engine's own choice. */
type Row = readonly [field: NumberField, min: number, max: number, step?: number];

const MAIN: Row[] = [['context', 16_384, 1_048_576, 1024], ['thinking', 0, 1_000_000], ['idleMinutes', 0, 1440]];
const SPEED: Row[] = [['parallel', 1, 8], ['threads', 1, 256], ['batch', 32, 8192], ['gpuLayers', 0, 999], ['cpuExperts', 0, 999], ['checkpoints', 0, 128], ['draft', 0, 16]];
const WORDS: Row[] = [['temperature', 0, 2, 0.05], ['topP', 0, 1, 0.01], ['topK', 0, 1000], ['minP', 0, 1, 0.01], ['repeatPenalty', 0.5, 2, 0.01]];
const CACHE = ['cacheK', 'cacheV'] as const;
const CACHE_TYPES = ['f32', 'f16', 'bf16', 'q8_0', 'q4_0'];
/** Fields that always hold a number: emptied, they go back to what was saved. */
const NEEDED = new Set<NumberField>(['context', 'parallel', 'idleMinutes']);

const label = (field: string) => t(`local.${field}` as Key);
const hint = (field: string) => t(`local.${field}.line` as Key);
const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
/** A repository's files often share the original model's name: its folder tells them apart. */
const folderName = (path: string) => path.split(/[\\/]/).at(-2) ?? '';
/** What the engine takes. The arrows' step is only a help: any number inside the limits is fine. */
const fits = (input: HTMLInputElement, step = 1) => {
  const { badInput, rangeUnderflow, rangeOverflow } = input.validity;
  return !badInput && !rangeUnderflow && !rangeOverflow && (step < 1 || Number.isInteger(Number(input.value)));
};

export function LocalModelsSection() {
  const [problem, setProblem] = createSignal<string>();
  // A read that failed says why and leaves the page usable, with what it knew before.
  const [view, { mutate, refetch }] = createResource<LocalModelsView | undefined>((_, { value }) => api.localModels().catch((error) => {
    setProblem(failureText(error));
    return value as LocalModelsView | undefined;
  }));
  const read = () => view.latest;
  const [busy, setBusy] = createSignal<string>();
  const [said, setSaid] = createSignal<string>();
  const [open, setOpen] = createSignal<string>();
  createEffect(on(read, (now) => { if (now) setLocalStatus(now.status ?? undefined); }));
  const run = async (id: string, work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(id);
    setProblem(undefined);
    setSaid(undefined);
    try {
      await work();
      return true;
    } catch (error) {
      setProblem(failureText(error));
      return false;
    } finally {
      setBusy(undefined);
      await refetch();
    }
  };
  const add = (path?: string) => run(path ?? 'add', async () => {
    const added = await api.addLocalModel(path);
    if (!added) return;
    setOpen(added.model.id);
    setSaid(t(added.imported ? 'local.addedWith' : 'local.added', { name: added.model.name }));
  });
  const status = (id: string) => (localStatus()?.id === id ? localStatus() : undefined);
  const loaded = (id: string) => !['off', 'failed', undefined].includes(status(id)?.state);
  // One save at a time, each on what the one before left: two fields changed in a row never undo each other.
  let last: Promise<unknown> = Promise.resolve();
  const save = (id: string, patch: Partial<LocalModel>): Promise<boolean> => {
    const next = last.then(() => run(id, async () => {
      const model = read()?.models.find((m) => m.id === id);
      if (!model) return;
      await api.saveLocalModel({ ...model, ...patch });
      // Kept here too: were the next read to fail, a later save would put the old value back.
      mutate((now) => now && { ...now, models: now.models.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
    }));
    last = next;
    return next;
  };

  const number = (model: () => LocalModel, [field, min, max, step]: Row) => (
    <Opt id={`local-${field}`} label={label(field)} hint={hint(field)} htmlFor={`local-${field}-${model().id}`}>
      <input
        id={`local-${field}-${model().id}`}
        class="field"
        type="number"
        min={min}
        max={max}
        step={step ?? 1}
        placeholder={t('local.automatic')}
        value={model()[field] ?? ''}
        onChange={async (e) => {
          const input = e.currentTarget;
          const old = String(model()[field] ?? '');
          const text = input.value.trim();
          if ((!text && NEEDED.has(field)) || !fits(input, step)) {
            setProblem(t('error.localModel.value'));
            input.value = old;
            return;
          }
          if (text !== old && !(await save(model().id, { [field]: text ? Number(text) : null }))) input.value = old;
        }}
      />
    </Opt>
  );
  const words = (model: () => LocalModel, field: 'name' | 'extra') => (
    <Opt id={`local-${field}`} label={label(field)} hint={field === 'extra' ? hint(field) : undefined} htmlFor={`local-${field}-${model().id}`}>
      <input
        id={`local-${field}-${model().id}`}
        class="field"
        type="text"
        maxLength={field === 'name' ? 60 : 2000}
        spellcheck={false}
        autocomplete="off"
        value={model()[field]}
        onChange={async (e) => {
          const input = e.currentTarget;
          if (input.value !== model()[field] && !(await save(model().id, { [field]: input.value }))) input.value = model()[field];
        }}
      />
    </Opt>
  );

  return (
    <div class="local-models">
      <p class="hint">{t('local.lead')}</p>
      <Show when={problem()}><p class="hint local-problem" role="alert">{problem()}</p></Show>
      <Show when={said()}><p class="hint" role="status">{said()}</p></Show>
      <Show when={read()?.driver === false}><p class="hint local-problem" role="note">{t('local.noDriver')}</p></Show>
      <Group title={t('local.models')}>
        <For each={read()?.models.map((model) => model.id)}>
          {(id) => {
            const model = () => read()!.models.find((m) => m.id === id)!;
            return (
              <Show when={read()?.models.some((m) => m.id === id)}>
                <div class="local-model" data-model={id}>
                  <div class="local-head">
                    <span class="st-text">
                      <span class="st-name">{model().name}</span>
                      <span class="st-hint" title={model().file}>{fileName(model().file)}</span>
                      <span class="st-hint" classList={{ 'local-problem': status(id)?.state === 'failed' }}>{localStateLine(status(id))}</span>
                    </span>
                    <Show when={loaded(id)}>
                      <button type="button" class="btn" disabled={busy() !== undefined} onClick={() => void run(id, () => api.stopLocalModel())}>{t('local.unload')}</button>
                    </Show>
                    <button type="button" class="btn" aria-expanded={open() === id} aria-label={t('local.adjustOf', { name: model().name })} onClick={() => setOpen(open() === id ? undefined : id)}>
                      {t(open() === id ? 'local.close' : 'local.adjust')}
                    </button>
                  </div>
                  <Show when={status(id)?.state === 'failed' && status(id)?.detail}>{(detail) => <pre class="local-log">{detail()}</pre>}</Show>
                  <Show when={open() === id}>
                    <div class="local-form">
                      {words(model, 'name')}
                      <For each={MAIN}>{(row) => number(model, row)}</For>
                      <Fold id="local-speed" title={t('local.speed')} hint={t('local.speed.line')}>
                        <For each={SPEED}>{(row) => number(model, row)}</For>
                        <For each={CACHE}>
                          {(field) => (
                            <Opt id={`local-${field}`} label={label(field)} hint={hint(field)} htmlFor={`local-${field}-${id}`}>
                              <select id={`local-${field}-${id}`} class="pill" value={model()[field] ?? ''} onChange={(e) => void save(id, { [field]: e.currentTarget.value || null })}>
                                <option value="">{t('local.automatic')}</option>
                                <For each={CACHE_TYPES}>{(kind) => <option value={kind}>{kind}</option>}</For>
                              </select>
                            </Opt>
                          )}
                        </For>
                        {words(model, 'extra')}
                      </Fold>
                      <Fold id="local-writing" title={t('local.writing')} hint={t('local.writing.line')}>
                        <For each={WORDS}>{(row) => number(model, row)}</For>
                      </Fold>
                      <Opt id="local-remove" label={t('local.remove')} hint={t('local.remove.line')}>
                        <button type="button" class="btn danger" disabled={busy() !== undefined} onClick={() => void run(id, () => api.removeLocalModel(id))}>{t('local.removeDo')}</button>
                      </Opt>
                    </div>
                  </Show>
                </div>
              </Show>
            );
          }}
        </For>
        <For each={read()?.found}>
          {(file) => (
            <div class="local-model local-head">
              <span class="st-text">
                <span class="st-name">{fileName(file)}</span>
                <span class="st-hint" title={file}>{t('local.found')} · {folderName(file)}</span>
              </span>
              <button type="button" class="btn" disabled={busy() !== undefined} aria-label={t('local.addOf', { name: fileName(file) })} onClick={() => void add(file)}>{t('local.add')}</button>
            </div>
          )}
        </For>
        <Opt id="set-local-add" label={t('local.file')} hint={t('local.file.line')}>
          <button type="button" class="btn" disabled={busy() !== undefined} onClick={() => void add()}>{t('local.choose')}</button>
        </Opt>
      </Group>
      <Group title={t('local.engine')}>
        <Opt id="set-local-engine" label={t('local.engineProgram')} hint={read() ? read()!.engine ?? t('local.noEngine') : t('local.looking')} more={t('local.engine.more')}>
          <Show when={read()?.chosen}>
            <button type="button" class="btn ghost" disabled={busy() !== undefined} onClick={() => void run('engine', () => api.chooseLocalEngine(true))}>{t('local.engineFound')}</button>
          </Show>
          <button type="button" class="btn" disabled={busy() !== undefined} onClick={() => void run('engine', () => api.chooseLocalEngine(false))}>{t('local.choose')}</button>
        </Opt>
      </Group>
    </div>
  );
}
