// Settings, Local models (docs/design/local-models.md): the models of this PC, how each one runs here, the ones to download and
// the engine that runs them.
import { createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { api, type LocalModel, type LocalModelsView } from './api.ts';
import { Fold, Group, Opt, Segmented, Toggle } from './controls.tsx';
import { bytes, compact, failureText, t } from './i18n.ts';
import { LocalDownloads } from './LocalDownloads.tsx';
import { LocalUseFigures } from './LocalUse.tsx';
import { localDownloads, localStateLine, localStatus, localVerdict, setLocalStatus } from './local-model.ts';
import type { Key } from './locales/en.ts';
import './local-models.css';

type NumberField = { [K in keyof LocalModel]-?: NonNullable<LocalModel[K]> extends number ? K : never }[keyof LocalModel];
/** One number: its limits are the engine's (`LocalModel::checked`), and left empty it is the engine's own choice. */
type Row = readonly [field: NumberField, min: number, max: number, step?: number];

/** What the person chooses instead of a number: how much conversation the model holds, which is what costs memory and time. */
const PACES: [number, Key][] = [[32_768, 'local.pace.faster'], [65_536, 'local.pace.balanced'], [131_072, 'local.pace.longer']];
const SPEED: Row[] = [['context', 16_384, 1_048_576, 1024], ['thinking', 0, 1_000_000], ['idleMinutes', 0, 1440], ['parallel', 1, 8], ['threads', 1, 256], ['batch', 32, 8192], ['gpuLayers', 0, 999], ['cpuExperts', 0, 999], ['checkpoints', 0, 128], ['draft', 0, 16]];
const WORDS: Row[] = [['temperature', 0, 2, 0.05], ['topP', 0, 1, 0.01], ['topK', 0, 1000], ['minP', 0, 1, 0.01], ['repeatPenalty', 0.5, 2, 0.01]];
const CACHE = ['cacheK', 'cacheV'] as const;
const CACHE_TYPES = ['f32', 'f16', 'bf16', 'q8_0', 'q4_0'];
const EFFORTS = ['low', 'high', 'xhigh'] as const;
/** What a `.basalt` file's engine decides by itself. */
const NOT_IN_PACKS = new Set<string>(['threads', 'batch', 'gpuLayers', 'cpuExperts', 'checkpoints', 'cacheV']);
const isPack = (file: string) => file.toLowerCase().endsWith('.basalt');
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
  const [started, setStarted] = createSignal<string>();
  const testing = () => started() ?? read()?.testing ?? undefined;
  const still = () => busy() !== undefined || testing() !== undefined;
  createEffect(on(read, (now) => { if (now) setLocalStatus(now.status ?? undefined); }));
  // A test this page did not start ends without telling it, except by what the model does.
  createEffect(on(localStatus, () => { if (read()?.testing && !started()) void refetch(); }, { defer: true }));
  createEffect(on(localDownloads, (now, before) => {
    if (!before) return;
    const ended = Object.values(now).filter((d) => ['done', 'gone'].includes(d.state) && before[d.id]?.state !== d.state);
    const model = ended.find((d) => d.state === 'done' && !d.engine);
    if (model) setSaid(t('local.arrived', { name: model.name }));
    if (ended.length) void refetch();
  }));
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
    setSaid(t(added.imported ? 'local.addedWith' : 'local.added', { name: added.model.name }));
  });
  const test = async (id: string) => {
    setStarted(id);
    setOpen(undefined);
    await run(id, async () => {
      const { model, faster, smaller, plain } = await api.testLocalModel(id);
      const kept = faster ? 'local.tested.faster' : smaller ? 'local.tested.smaller' : plain ? 'local.tested.plain' : 'local.tested.same';
      setSaid(t(kept, { name: model.name, n: compact(model.context) }));
    });
    setStarted(undefined);
  };
  const status = (id: string) => (localStatus()?.id === id ? localStatus() : undefined);
  const loaded = (id: string) => !['off', 'failed', undefined].includes(status(id)?.state);
  const size = (id: string) => read()?.about[id]?.size;
  /** The most the model was made for; more than that is never offered. */
  const paces = (id: string) => PACES.filter(([context]) => context <= (read()?.about[id]?.context ?? Infinity));
  /** Whose engine runs the models. */
  const engine = () => {
    const now = read();
    if (!now) return t('local.looking');
    if (!now.engine) return t('local.noEngine');
    return now.chosen ? now.engine : t(now.ownEngine?.used ? 'local.engine.own' : 'local.engine.studio');
  };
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
  const pick = (model: () => LocalModel, field: 'effort' | (typeof CACHE)[number], options: readonly (readonly [value: string, name: string])[]) => (
    <Opt id={`local-${field}`} label={label(field)} hint={hint(field)} htmlFor={`local-${field}-${model().id}`}>
      <select id={`local-${field}-${model().id}`} class="pill" value={model()[field] ?? ''} onChange={(e) => void save(model().id, { [field]: e.currentTarget.value || null })}>
        <option value="">{t('local.automatic')}</option>
        <For each={options}>{([value, name]) => <option value={value}>{name}</option>}</For>
      </select>
    </Opt>
  );
  const words = (model: () => LocalModel, field: 'name' | 'extra') => (
    <Opt id={`local-${field}`} label={label(field)} hint={field === 'extra' ? t(isPack(model().file) ? 'local.extra.pack' : 'local.extra.line') : undefined} htmlFor={`local-${field}-${model().id}`}>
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

  const row = (id: string, model: () => LocalModel) => {
    const verdict = () => localVerdict(model().measured);
    return (
      <div class="local-model" data-model={id}>
        <div class="local-head">
          <span class="st-text">
            <span class="st-name">{model().name}</span>
            <span class="st-hint" title={model().file}>{size(id) ? `${fileName(model().file)} · ${bytes(size(id)!)}` : fileName(model().file)}</span>
            <Show when={testing() === id} fallback={<>
              <span class="st-hint local-verdict" classList={{ 'local-problem': verdict().warn }}>{verdict().line}</span>
              <Show when={status(id) && status(id)!.state !== 'off'}>
                <span class="st-hint" classList={{ 'local-problem': status(id)?.state === 'failed' }}>{localStateLine(status(id))}</span>
              </Show>
            </>}>
              <span class="st-hint local-verdict" role="status">{t('local.testing', { state: status(id) ? localStateLine(status(id)) : '' })}</span>
            </Show>
          </span>
          <Show when={testing() === id} fallback={<>
            <Show when={loaded(id)}>
              <button type="button" class="btn ghost" disabled={still()} onClick={() => void run(id, () => api.stopLocalModel())}>{t('local.unload')}</button>
            </Show>
            <button type="button" class="btn" disabled={still() || !(isPack(model().file) ? read()?.basalt : read()?.engine)} aria-label={t('local.testOf', { name: model().name })} onClick={() => void test(id)}>{t('local.test')}</button>
            <button type="button" class="btn" disabled={testing() !== undefined} aria-expanded={open() === id} aria-label={t('local.adjustOf', { name: model().name })} onClick={() => setOpen(open() === id ? undefined : id)}>
              {t(open() === id ? 'local.close' : 'local.adjust')}
            </button>
          </>}>
            <button type="button" class="btn" onClick={() => void api.stopLocalModel().catch((error) => setProblem(failureText(error)))}>{t('local.testStop')}</button>
          </Show>
        </div>
        <Show when={loaded(id)}><LocalUseFigures id={id} /></Show>
        <Show when={status(id)?.state === 'failed' && status(id)?.detail}>{(detail) => <pre class="local-log">{detail()}</pre>}</Show>
        <Show when={open() === id}>
          <div class="local-form">
            {words(model, 'name')}
            <Show when={paces(id).length > 1}>
              <Opt id="local-pace" label={t('local.pace')} hint={t('local.pace.line', { n: compact(model().context) })}>
                <Segmented bare id={`local-pace-${id}`} label={t('local.pace')} value={model().context} options={paces(id).map(([context, key]) => [context, t(key)])} onPick={(context) => save(id, { context })} />
              </Opt>
            </Show>
            <Toggle id={`local-request-${id}`} label={t('local.request')} hint={t('local.request.line')} checked={!model().briefOnly} onChange={(send) => save(id, { briefOnly: !send })} />
            <Fold id="local-advanced" title={t('local.advanced')} hint={t('local.advanced.line')}>
              <For each={SPEED.filter(([field]) => !isPack(model().file) || !NOT_IN_PACKS.has(field))}>{(field) => <>
                {number(model, field)}
                <Show when={field[0] === 'thinking' && isPack(model().file)}>{pick(model, 'effort', EFFORTS.map((level) => [level, t(`effort.${level}`)]))}</Show>
              </>}</For>
              <Show when={read()?.about[id]?.experts}>
                <Toggle id={`local-expertCache-${id}`} label={t('local.expertCache')} hint={t('local.expertCache.line')} checked={model().expertCache ?? false} onChange={(expertCache) => save(id, { expertCache })} />
              </Show>
              <For each={CACHE.filter((field) => !isPack(model().file) || !NOT_IN_PACKS.has(field))}>
                {(field) => pick(model, field, CACHE_TYPES.map((kind) => [kind, kind]))}
              </For>
              <For each={WORDS}>{(field) => number(model, field)}</For>
              {words(model, 'extra')}
            </Fold>
            <Opt id="local-remove" label={t('local.remove')} hint={t('local.remove.line')}>
              <button type="button" class="btn danger" disabled={still()} onClick={() => void run(id, () => api.removeLocalModel(id))}>{t('local.removeDo')}</button>
            </Opt>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <div class="local-models">
      <p class="hint">{t('local.lead')}</p>
      <Show when={problem()}><p class="hint local-problem" role="alert">{problem()}</p></Show>
      <Show when={said()}><p class="hint" role="status">{said()}</p></Show>
      <Show when={read()?.driver === false}><p class="hint local-problem" role="note">{t('local.noDriver')}</p></Show>
      <Group title={t('local.models')}>
        <Show when={read() && !read()!.models.length}><p class="hint local-empty">{t('local.none')}</p></Show>
        <For each={read()?.models.map((model) => model.id)}>
          {(id) => <Show when={read()?.models.some((m) => m.id === id)}>{row(id, () => read()!.models.find((m) => m.id === id)!)}</Show>}
        </For>
        <For each={read()?.found}>
          {(file) => (
            <div class="local-model local-head">
              <span class="st-text">
                <span class="st-name">{fileName(file)}</span>
                <span class="st-hint" title={file}>{t('local.found')} · {folderName(file)}</span>
              </span>
              <button type="button" class="btn" disabled={still()} aria-label={t('local.addOf', { name: fileName(file) })} onClick={() => void add(file)}>{t('local.add')}</button>
            </div>
          )}
        </For>
        <Opt id="set-local-add" label={t('local.file')} hint={t('local.file.line')}>
          <button type="button" class="btn" disabled={still()} onClick={() => void add()}>{t('local.choose')}</button>
        </Opt>
      </Group>
      {/* A test takes minutes: a download goes on beside it and can be paused. */}
      <LocalDownloads view={read()} busy={busy() !== undefined && testing() === undefined} run={run} />
      <Group title={t('local.engine')}>
        <Opt id="set-local-engine" label={t('local.engineProgram')} hint={engine()} more={t('local.engine.more')}>
          <Show when={read()?.ownEngine && !read()!.downloads.some((d) => d.engine) && (!read()!.ownEngine!.here || read()!.ownEngine!.old)}>
            <button type="button" class="btn" classList={{ primary: !read()!.engine }} disabled={still()} onClick={() => void run('engine', () => api.installLocalEngine())}>
              {t(read()!.ownEngine!.old ? 'local.engine.update' : 'local.engine.install', { size: bytes(read()!.ownEngine!.size) })}
            </button>
          </Show>
          <Show when={read()?.chosen}>
            <button type="button" class="btn ghost" disabled={still()} onClick={() => void run('engine', () => api.chooseLocalEngine(true))}>{t('local.engineFound')}</button>
          </Show>
          <button type="button" class="btn ghost" disabled={still()} onClick={() => void run('engine', () => api.chooseLocalEngine(false))}>{t('local.choose')}</button>
        </Opt>
        <Show when={read()?.basalt || read()?.models.some((m) => isPack(m.file))}>
          <Opt id="set-local-basalt" label={t('local.basalt')} hint={read()?.basalt ?? t('local.basalt.line')}>
            <button type="button" class="btn ghost" disabled={still()} onClick={() => void run('engine', () => api.chooseLocalEngine(false))}>{t('local.choose')}</button>
          </Opt>
        </Show>
      </Group>
    </div>
  );
}
