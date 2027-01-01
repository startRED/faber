// Settings, Local models (docs/design/local-models.md): the models of this PC, how each one runs here, the ones to download and
// the engine that runs them.
import { createEffect, createResource, createSignal, For, type JSX, on, onMount, Show } from 'solid-js';
import { api, type Effort, type LocalChoice, type LocalModel, type LocalModelsView } from './api.ts';
import { Collapse, Opt, Segmented, Toggle } from './controls.tsx';
import { Icon } from './Glyphs.tsx';
import { bytes, compact, failureText, t } from './i18n.ts';
import { land } from './focus.ts';
import { ModelInstructions } from './Instructions.tsx';
import { editDraft, follows, instructions, loadInstructions, newDraft, openDraft } from './instructions.ts';
import { LocalDownloads } from './LocalDownloads.tsx';
import { LocalUseFigures } from './LocalUse.tsx';
import { localDownloads, localPace, localSpeed, localStateLine, localStatus, localVerdict, setLocalStatus } from './local-model.ts';
import type { Key } from './locales/en.ts';
import './local-models.css';

type NumberField = { [K in keyof LocalModel]-?: NonNullable<LocalModel[K]> extends number ? K : never }[keyof LocalModel];
/** One number: its limits are the engine's (`LocalModel::checked`), and left empty it is the engine's own choice. */
type Row = readonly [field: NumberField, min: number, max: number, step?: number];

/** What the person chooses instead of a number: how much conversation the model holds, which is what costs memory and time. */
const PACES: [number, Key][] = [[32_768, 'local.pace.faster'], [65_536, 'local.pace.balanced'], [131_072, 'local.pace.longer']];
const SPEED: Row[] = [['context', 16_384, 1_048_576, 1024], ['thinking', 0, 1_000_000], ['parallel', 1, 8], ['threads', 1, 256], ['batch', 32, 8192], ['gpuLayers', 0, 999], ['cpuExperts', 0, 999], ['checkpoints', 0, 128], ['draft', 0, 16]];
const WORDS: Row[] = [['temperature', 0, 2, 0.05], ['topP', 0, 1, 0.01], ['topK', 0, 1000], ['minP', 0, 1, 0.01], ['repeatPenalty', 0.5, 2, 0.01]];
const CACHE = ['cacheK', 'cacheV'] as const;
const CACHE_TYPES = ['f32', 'f16', 'bf16', 'q8_0', 'q4_0'];
/** Minutes without a message; 0 keeps it loaded. */
const IDLE = [0, 5, 10, 30, 60];
/** Fields the model always has a number for: they never count as the person's own choice. */
const SET = new Set<string>(['context', 'parallel']);
/** What a `.basalt` file's engine decides by itself. */
const NOT_IN_PACKS = new Set<string>(['threads', 'batch', 'gpuLayers', 'cpuExperts', 'checkpoints', 'cacheV']);
const isPack = (file: string) => file.toLowerCase().endsWith('.basalt');
/** Fields that always hold a number: emptied, they go back to what was saved. */
const NEEDED = new Set<NumberField>(['context', 'parallel']);

const label = (field: string) => t(`local.${field}` as Key);
const hint = (field: string) => t(`local.${field}.line` as Key);
const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
/** A repository's files often share the original model's name: its folder tells them apart. */
const folderName = (path: string) => path.split(/[\\/]/).at(-2) ?? '';
/** A size of conversation as people say it: 131,072 tokens are 128K. */
const room = (tokens: number) => t('local.tokens', { n: compact(Math.round(tokens / 1024) * 1000) });
/** What the engine takes. The arrows' step is only a help: any number inside the limits is fine. */
const fits = (input: HTMLInputElement, step = 1) => {
  const { badInput, rangeUnderflow, rangeOverflow } = input.validity;
  return !badInput && !rangeUnderflow && !rangeOverflow && (step < 1 || Number.isInteger(Number(input.value)));
};

/** One of the three folded groups of the engine's own settings: its line says what the person set without opening it. */
function Advanced(props: { id: string; title: string; line: string; children: JSX.Element }) {
  const [shown, setShown] = createSignal(false);
  return (
    <div class="local-fold" data-fold={props.id}>
      <button type="button" id={props.id} aria-expanded={shown()} aria-controls={`${props.id}-body`} onClick={() => setShown(!shown())}>
        <span>{props.title}</span><span>{props.line}</span><Icon name={shown() ? 'down' : 'right'} small />
      </button>
      <Collapse open={shown()}><div class="local-fields" id={`${props.id}-body`}>{props.children}</div></Collapse>
    </div>
  );
}

export function LocalModelsSection(props: { locals?: LocalChoice[]; onInstructions?: () => void }) {
  const [problem, setProblem] = createSignal<string>();
  // A read that failed says why and leaves the page usable, with what it knew before.
  const [view, { mutate, refetch }] = createResource<LocalModelsView | undefined>((_, { value }) => api.localModels().catch((error) => {
    setProblem(failureText(error));
    return value as LocalModelsView | undefined;
  }));
  const read = () => view.latest;
  const [busy, setBusy] = createSignal<string>();
  const [said, setSaid] = createSignal<string>();
  /** The model whose own page is open. */
  const [open, setOpen] = createSignal<string>();
  const [naming, setNaming] = createSignal(false);
  const [programs, setPrograms] = createSignal(false);
  const fail = (error: unknown) => setProblem(failureText(error));
  let page: HTMLDivElement | undefined;
  onMount(() => void loadInstructions().catch(fail));
  const focus = (selector: string) => queueMicrotask(() => land(page?.querySelector<HTMLElement>(selector)));
  const show = (id: string | undefined) => {
    const before = open();
    setNaming(false);
    setProblem(undefined);
    setSaid(undefined);
    setOpen(id);
    page?.closest('.s-main')?.scrollTo(0, 0);
    focus(id ? '.s-title' : `[data-model="${before}"] [data-adjust]`);
  };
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
  /** Whose engine runs the `.gguf` files. */
  const engine = () => {
    const now = read();
    if (!now) return t('local.looking');
    if (!now.engine) return t('local.noEngine');
    return now.chosen ? now.engine : t(now.ownEngine?.used ? 'local.engine.own' : 'local.engine.studio');
  };
  const packs = () => !!read()?.basalt || !!read()?.models.some((m) => isPack(m.file));
  const ready = () => [read()?.basalt && 'Basalt (.basalt)', read()?.engine && 'llama.cpp (.gguf)'].filter(Boolean).join(', ');
  /** A model on the list whose program is missing, or no program at all: what to do about it is never folded away. */
  const lacking = () => !!read() && (!ready() || read()!.models.some((m) => !(isPack(m.file) ? read()!.basalt : read()!.engine)));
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
  const pick = (model: () => LocalModel, field: (typeof CACHE)[number], options: readonly (readonly [value: string, name: string])[]) => (
    <Opt id={`local-${field}`} label={label(field)} hint={hint(field)} htmlFor={`local-${field}-${model().id}`}>
      <select id={`local-${field}-${model().id}`} class="pill" value={model()[field] ?? ''} onChange={(e) => void save(model().id, { [field]: e.currentTarget.value || null })}>
        <option value="">{t('local.automatic')}</option>
        <For each={options}>{([value, name]) => <option value={value}>{name}</option>}</For>
      </select>
    </Opt>
  );
  const extra = (model: () => LocalModel) => (
    <Opt id="local-extra" label={label('extra')} hint={t(isPack(model().file) ? 'local.extra.pack' : 'local.extra.line')} htmlFor={`local-extra-${model().id}`}>
      <input id={`local-extra-${model().id}`} class="field" type="text" maxLength={2000} spellcheck={false} autocomplete="off" value={model().extra}
        onChange={async (e) => {
          const input = e.currentTarget;
          if (input.value !== model().extra && !(await save(model().id, { extra: input.value }))) input.value = model().extra;
        }}
      />
    </Opt>
  );

  const canTest = (model: LocalModel) => !still() && !!(isPack(model.file) ? read()?.basalt : read()?.engine);
  const stopTest = () => <button type="button" class="btn" onClick={() => void api.stopLocalModel().catch(fail)}>{t('local.testStop')}</button>;
  const unload = (id: string) => <button type="button" class="btn ghost" disabled={still()} onClick={() => void run(id, () => api.stopLocalModel())}>{t('local.unload')}</button>;
  const levels = (id: string) => props.locals?.find((one) => one.id === id)?.efforts ?? [];
  const effort = (model: LocalModel): Effort | undefined => {
    const now = props.locals?.find((one) => one.id === model.id);
    return now?.efforts?.find((level) => level === model.effort) ?? now?.effort;
  };
  const following = (id: string) => instructions()?.filter((one) => follows(one, `local:${id}`)).length ?? 0;
  const state = (id: string, model: () => LocalModel) => (
    <Show when={testing() === id} fallback={
      <span class="local-state" classList={{ 'local-problem': status(id)?.state === 'failed' || localPace(model().measured).warn }}>
        <Show when={loaded(id)}><i class="local-dot" aria-hidden="true" /></Show>
        <span>{[status(id) && status(id)!.state !== 'off' ? localStateLine(status(id)) : t('local.out'), localPace(model().measured).line].join(' · ')}</span>
      </span>
    }>
      <span class="local-state" role="status"><i class="local-dot busy" aria-hidden="true" /><span>{t('local.testing', { state: status(id) ? localStateLine(status(id)) : '' })}</span></span>
    </Show>
  );
  const actions = (id: string, model: () => LocalModel, quiet: boolean) => (
    <Show when={testing() !== id} fallback={stopTest()}>
      <Show when={loaded(id)}>{unload(id)}</Show>
      <button type="button" class="btn" disabled={!canTest(model())} aria-label={t('local.testOf', { name: model().name })} onClick={() => void test(id)}>{t('local.test')}</button>
      <button type="button" class="btn" classList={{ ghost: quiet }} data-adjust aria-label={t('local.adjustOf', { name: model().name })} onClick={() => show(id)}>{t('local.adjust')}</button>
    </Show>
  );
  /** A model at work here, being tested or that stopped by itself has the panel; the others are one line each. */
  const atWork = (id: string) => loaded(id) || testing() === id || status(id)?.state === 'failed';
  const row = (id: string, model: () => LocalModel) => (
    <Show when={atWork(id)} fallback={
      <div class="local-row" data-model={id}>
        <span class="st-text">
          <span class="st-name" title={model().file}>{model().name}</span>
          <span class="st-hint">{[t('local.out'), size(id) && bytes(size(id)!), t('local.upTo', { size: room(model().context) }), localPace(model().measured).line].filter(Boolean).join(' · ')}</span>
        </span>
        {actions(id, model, true)}
      </div>
    }>
      <section class="local-now" data-model={id} aria-label={model().name}>
        <header>
          <span class="st-text"><span class="local-title" title={model().file}>{model().name}</span>{state(id, model)}</span>
          {actions(id, model, false)}
        </header>
        <Show when={loaded(id)}><LocalUseFigures id={id} wide measured={model().measured} /></Show>
        <Show when={status(id)?.state === 'failed' && status(id)?.detail}>{(detail) => <pre class="local-log">{detail()}</pre>}</Show>
        <footer>
          <Show when={effort(model())}>{(level) => <span>{t('effort.label')} <b>{t(`effort.${level()}`)}</b></span>}</Show>
          <span>{t('local.holds')} <b>{room(model().context)}</b></span>
          <Show when={following(id)}><span>{t('local.follows')} <b>{t('ins.count', { n: following(id) })}</b></span></Show>
          <Show when={size(id)}>{(all) => <span class="local-size">{bytes(all())}</span>}</Show>
        </footer>
      </section>
    </Show>
  );

  const chosen = (model: LocalModel, fields: readonly (keyof LocalModel)[]) => {
    const n = fields.filter((field) => !SET.has(field) && model[field] !== undefined && model[field] !== null && model[field] !== '' && model[field] !== false).length;
    return n ? t('local.own', { n }) : undefined;
  };
  const speedFields = (model: LocalModel) => SPEED.filter(([field]) => !isPack(model.file) || !NOT_IN_PACKS.has(field));
  const caches = (model: LocalModel) => CACHE.filter((field) => !isPack(model.file) || !NOT_IN_PACKS.has(field));

  const own = (id: string, model: () => LocalModel) => {
    const rename = async (name: string) => {
      if (name.trim() === model().name || (await save(id, { name }))) { setNaming(false); focus('[data-rename]'); }
    };
    const idle = () => [...new Set([...IDLE, model().idleMinutes])].sort((a, b) => (a || Infinity) - (b || Infinity));
    return <>
      <button type="button" class="set-back" onClick={() => show(undefined)}><Icon name="left" small />{t('set.nav.local')}</button>
      <header class="set-head">
        <Show when={naming()} fallback={<>
          <h1 class="display s-title" title={model().file}>{model().name}</h1>
          <button type="button" class="local-quiet" data-rename onClick={() => { setNaming(true); focus('#local-name'); }}>{t('local.rename')}</button>
        </>}>
          <form class="local-naming" onSubmit={(e) => { e.preventDefault(); void rename(e.currentTarget.querySelector('input')!.value); }}>
            <input id="local-name" class="field" type="text" aria-label={t('local.name')} maxLength={60} spellcheck={false} autocomplete="off" value={model().name}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNaming(false); focus('[data-rename]'); } }} />
            <button type="submit" class="btn">{t('ins.save')}</button>
          </form>
        </Show>
        <span class="local-gap" />
        <Show when={testing() !== id} fallback={stopTest()}>
          <button type="button" class="btn primary" disabled={!canTest(model())} onClick={() => void test(id)}><Icon name="play" small />{t('local.test')}</button>
        </Show>
      </header>
      <div class="local-under">
        {state(id, model)}
        <Show when={status(id)?.write ?? model().measured?.write}>{(speed) => <span>{localSpeed(speed())}</span>}</Show>
        <Show when={size(id)}>{(all) => <span>{bytes(all())}</span>}</Show>
      </div>
      {messages()}
      <Show when={testing() !== id && localVerdict(model().measured).warn}><p class="set-said set-problem">{localVerdict(model().measured).line}</p></Show>
      <div class="local-form">
        <Opt id="local-effort" label={t('effort.label')} hint={t(levels(id).length ? 'local.effort.line' : model().thinking === 0 ? 'local.effort.off' : 'local.effort.unknown')}>
          <Show when={levels(id).length}>
            <Segmented bare id={`local-effort-${id}`} label={t('effort.label')} value={effort(model())} options={levels(id).map((level) => [level, t(`effort.${level}`)])} onPick={(level) => save(id, { effort: level })} />
          </Show>
        </Opt>
        <Show when={paces(id).length > 1}>
          <Opt id="local-pace" label={t('local.pace')} hint={t('local.pace.line')}>
            <div class="seg-ctl" id={`local-pace-${id}`} role="group" aria-label={t('local.pace')}>
              <For each={paces(id)}>{([context, key]) => <button type="button" aria-pressed={model().context === context} onClick={() => void save(id, { context })}>{t(key)} <small>{compact(Math.round(context / 1024) * 1000)}</small></button>}</For>
            </div>
          </Opt>
        </Show>
        <Opt id="local-idle" label={t('local.unload')} hint={t('local.idle.line')} htmlFor={`local-idleMinutes-${id}`}>
          <select id={`local-idleMinutes-${id}`} class="pill" value={model().idleMinutes} onChange={async (e) => {
            const box = e.currentTarget;
            if (!(await save(id, { idleMinutes: Number(box.value) }))) box.value = String(model().idleMinutes);
          }}>
            <For each={idle()}>{(n) => <option value={n}>{n ? t('local.idle.after', { n }) : t('local.idle.never')}</option>}</For>
          </select>
        </Opt>
      </div>
      <div class="local-h">
        <h2>{t('local.instructions')}</h2>
        <button type="button" class="local-quiet" onClick={() => { openDraft(() => newDraft({ models: [`local:${id}`] })); props.onInstructions?.(); }}><Icon name="plus" small />{t('ins.newShort')}</button>
      </div>
      <Show when={instructions()?.length} fallback={<p class="set-said local-line">{t('local.instructions.none')}</p>}>
        <ModelInstructions model={`local:${id}`} name={model().name} onError={fail} onOpen={(one) => { openDraft(() => editDraft(one)); props.onInstructions?.(); }} />
      </Show>
      <div class="local-h"><h2>{t('local.helping')}</h2></div>
      <div class="local-form flat"><Toggle id={`local-request-${id}`} label={t('local.request')} hint={t('local.request.line')} checked={!model().briefOnly} onChange={(send) => save(id, { briefOnly: !send })} /></div>
      <div class="local-h"><h2>{t('local.advanced')}</h2></div>
      <Advanced id="local-advanced" title={t('local.advanced.speed')} line={chosen(model(), [...speedFields(model()).map(([field]) => field), 'expertCache', ...caches(model())]) ?? t('local.automatic')}>
        <For each={speedFields(model())}>{(field) => number(model, field)}</For>
        <Show when={read()?.about[id]?.experts}>
          <Toggle id={`local-expertCache-${id}`} label={t('local.expertCache')} hint={t('local.expertCache.line')} checked={model().expertCache ?? false} onChange={(expertCache) => save(id, { expertCache })} />
        </Show>
        <For each={caches(model())}>{(field) => pick(model, field, CACHE_TYPES.map((kind) => [kind, kind]))}</For>
      </Advanced>
      <Advanced id="local-words" title={t('local.advanced.words')} line={chosen(model(), WORDS.map(([field]) => field)) ?? t('local.advanced.itsOwn')}>
        <For each={WORDS}>{(field) => number(model, field)}</For>
      </Advanced>
      <Advanced id="local-options" title={t('local.advanced.other')} line={model().extra || t('local.advanced.none')}>{extra(model)}</Advanced>
      <div class="local-leave">
        <button type="button" class="btn" disabled={still()} onClick={() => void run(id, () => api.removeLocalModel(id)).then((went) => { if (went) { setOpen(undefined); focus('.s-title'); } })}>{t('local.remove')}</button>
        <span>{t('local.remove.line')}</span>
      </div>
    </>;
  };
  const messages = () => <>
    <Show when={problem()}><p class="set-said set-problem" role="alert">{problem()}</p></Show>
    <Show when={said()}><p class="set-said" role="status">{said()}</p></Show>
    <Show when={read()?.driver === false}><p class="set-said set-problem" role="note">{t('local.noDriver')}</p></Show>
  </>;
  const engineRows = () => (
    <div class="local-form local-programs" id="local-programs">
      <Opt id="local-engine" label={t('local.engineProgram')} hint={engine()} more={t('local.engine.more')}>
        <Show when={read()?.ownEngine && !read()!.downloads.some((d) => d.engine) && (!read()!.ownEngine!.here || read()!.ownEngine!.old)}>
          <button type="button" class="btn" classList={{ primary: !ready() }} disabled={still()} onClick={() => void run('engine', () => api.installLocalEngine())}>
            {t(read()!.ownEngine!.old ? 'local.engine.update' : 'local.engine.install', { size: bytes(read()!.ownEngine!.size) })}
          </button>
        </Show>
        <Show when={read()?.chosen}>
          <button type="button" class="btn ghost" disabled={still()} onClick={() => void run('engine', () => api.chooseLocalEngine(true))}>{t('local.engineFound')}</button>
        </Show>
        <button type="button" class="btn ghost" disabled={still()} onClick={() => void run('engine', () => api.chooseLocalEngine(false))}>{t('local.choose')}</button>
      </Opt>
      <Show when={packs()}>
        <Opt id="local-basalt" label={t('local.basalt')} hint={read()?.basalt ?? t('local.basalt.line')}>
          <button type="button" class="btn ghost" disabled={still()} onClick={() => void run('engine', () => api.chooseLocalEngine(false))}>{t('local.choose')}</button>
        </Opt>
      </Show>
    </div>
  );
  const ids = () => [...(read()?.models ?? [])].sort((a, b) => Number(atWork(b.id)) - Number(atWork(a.id))).map((model) => model.id);
  const modelOf = (id: string) => read()?.models.find((m) => m.id === id);

  return (
    <div class="set-page local-models" ref={(el) => { page = el; }}>
      <Show when={open() !== undefined && modelOf(open()!) ? open() : undefined} keyed fallback={<>
        <header class="set-head" data-opt="set-local-add">
          <h1 class="display s-title">{t('set.nav.local')}</h1>
          <button type="button" class="btn" disabled={still()} title={t('local.file.line')} onClick={() => void add()}><Icon name="plus" small />{t('local.file')}</button>
        </header>
        <p class="set-lead">{t('local.lead')}</p>
        {messages()}
        <div class="local-list">
          <Show when={!read() && !problem()}><p class="set-said" role="status">{t('local.looking')}</p></Show>
          <Show when={read() && !read()!.models.length}><p class="set-said">{t('local.none')}</p></Show>
          <For each={ids()}>{(id) => <Show when={modelOf(id)}>{(model) => row(id, model)}</Show>}</For>
        </div>
        {/* A test takes minutes: a download goes on beside it and can be paused. */}
        <LocalDownloads view={read()} busy={busy() !== undefined && testing() === undefined} run={run} />
        <div class="local-foot">
          <div data-opt="set-local-folder"><span>{t('local.folder')}</span><span title={read()?.folder}>{read()?.folder}</span>
            <button type="button" disabled={busy() !== undefined && testing() === undefined} aria-label={t('local.folderChange')} onClick={() => void run('folder', () => api.chooseLocalFolder())}>{t('local.change')}</button></div>
          <div data-opt="set-local-engine"><span>{t('local.programs')}</span><span>{read() && (ready() || t('local.programs.none'))}</span>
            <Show when={!lacking()}><button type="button" aria-label={t('local.programs.change')} aria-expanded={programs()} aria-controls="local-programs" onClick={() => setPrograms(!programs())}>{t(programs() ? 'local.close' : 'local.change')}</button></Show></div>
          <Show when={lacking() || programs()}>{engineRows()}</Show>
          <For each={read()?.found}>
            {(file, at) => (
              <div data-found={file}><span>{at() ? '' : t('local.found')}</span><span title={file}>{fileName(file)} · {folderName(file)}</span>
                <button type="button" disabled={still()} aria-label={t('local.addOf', { name: fileName(file) })} onClick={() => void add(file)}>{t('local.add')}</button></div>
            )}
          </For>
        </div>
        <p class="local-private">{t('local.private')}</p>
      </>}>
        {(id) => own(id, () => modelOf(id)!)}
      </Show>
    </div>
  );
}
