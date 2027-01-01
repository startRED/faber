// Settings, Instructions (docs/design/settings.md): what the models the person picked follow in every conversation, the page that
// writes one and the two ways to begin.
import { createSignal, For, onMount, Show } from 'solid-js';
import { api, type LocalChoice, type ModelInstruction, type Vendor } from './api.ts';
import { Icon, VendorMark } from './Glyphs.tsx';
import { amount, compact, failureText, percent, t } from './i18n.ts';
import {
  changeDraft, type Draft, draft, draftChanged, editDraft, follows, instructions, keyOf, loadInstructions, newDraft, optionOf,
  removeInstruction, roughTokens, ruleCount, saveInstruction, setDraft, setFollows,
} from './instructions.ts';
import { type Option, prettyModel, vendorName } from './models.ts';
import { land } from './focus.ts';
import './instructions.css';

const VENDORS: Vendor[] = ['local', 'claude', 'codex', 'gemini'];
/** The engine's own limit (`src/core/model_instructions.ts`), said while the person writes. */
const MAX_RULES = 600;
const MAX_TEXT = 20_000;
/** Past this part of a model's conversation, the text takes the room its work needs. */
const HEAVY = 0.1;
const EXAMPLES = ['test', 'research', 'short'] as const;

const vendorOf = (key: string) => key.slice(0, key.indexOf(':')) as Vendor;
const modelOf = (key: string) => key.slice(key.indexOf(':') + 1);
const nameOf = (options: readonly Option[], key: string) => optionOf(options, key)?.label ?? prettyModel(modelOf(key));
const excerpt = ({ text, rules }: ModelInstruction) => (text.trim() ? text : rules).split('\n').filter((line) => line.trim() && !line.startsWith('#')).join(' ').slice(0, 300);

/** How long it is and how many rules go with every message. */
export const weightLine = (one: ModelInstruction) =>
  [t('ins.about', { n: compact(roughTokens(one)) }), ruleCount(one.rules) && t('ins.rules.count', { n: ruleCount(one.rules) })].filter(Boolean).join(' · ');

/** A switch that shows a change at once and goes back when it was refused. */
export function FollowSwitch(props: { label: string; on: boolean; change: (on: boolean) => Promise<unknown>; onError: (error: unknown) => void }) {
  return <input class="sw2" type="checkbox" role="switch" aria-label={props.label} checked={props.on} onChange={async (e) => {
    const box = e.currentTarget;
    try { await props.change(box.checked); } catch (error) { box.checked = props.on; props.onError(error); }
  }} />;
}

/** The instructions as one model sees them: each with its switch, for that model alone. */
export function ModelInstructions(props: { model: string; name: string; onOpen: (one: ModelInstruction) => void; onError: (error: unknown) => void }) {
  return <For each={instructions()?.map((one) => one.id)}>{(id) => {
    const one = () => instructions()?.find((o) => o.id === id);
    return <Show when={one()}>{(it) => (
      <div class="ins-model" data-instruction={id}>
        <Icon name="sheet" small />
        <span class="st-text">
          <span class="st-name">{it().name}</span>
          <span class="st-hint">{weightLine(it())}<Show when={!it().on}> · {t('ins.paused')}</Show></span>
        </span>
        <FollowSwitch label={t('ins.followOf', { model: props.name, name: it().name })} on={follows(it(), props.model)} change={(on) => setFollows(it(), props.model, on)} onError={props.onError} />
        <button type="button" class="ins-go" aria-label={t('ins.editOf', { name: it().name })} onClick={() => props.onOpen(it())}><Icon name="right" small /></button>
      </div>
    )}</Show>;
  }}</For>;
}

export function InstructionsSection(props: { options: Option[]; locals?: LocalChoice[] }) {
  const [problem, setProblem] = createSignal<string>();
  const [said, setSaid] = createSignal<string>();
  const fail = (error: unknown) => setProblem(failureText(error));
  const start = (go: () => void) => { setProblem(undefined); setSaid(undefined); go(); };
  let page: HTMLDivElement | undefined;
  onMount(() => void loadInstructions().catch(fail));
  const bring = async () => {
    start(() => {});
    try {
      const file = await api.readInstructionFile();
      if (file) newDraft(file);
    } catch (error) { fail(error); }
  };
  const close = (line?: string, id?: string) => {
    setDraft(undefined);
    setProblem(undefined);
    setSaid(line);
    queueMicrotask(() => land((id && page?.querySelector<HTMLElement>(`[data-instruction="${id}"] .ins-open`)) || page?.querySelector<HTMLElement>('.s-title')));
  };
  const example = (name: (typeof EXAMPLES)[number]) => start(() => newDraft({ name: t(`ins.example.${name}`), text: t(`ins.example.${name}.text`), rules: t(`ins.example.${name}.rules`) }));

  const row = (id: string, one: () => ModelInstruction) => (
    <li class="ins-row" classList={{ off: !one().on }} data-instruction={id}>
      <button type="button" class="ins-open" onClick={() => start(() => editDraft(one()))}>
        <span class="ins-name">{one().name}</span>
        <span class="ins-excerpt">{excerpt(one())}</span>
        <span class="ins-weight">{weightLine(one())}</span>
      </button>
      <ul class="ins-who" aria-label={t('ins.who')}>
        <For each={one().models} fallback={<li class="ins-nobody">{t('ins.nobody')}</li>}>
          {(key) => <li><VendorMark vendor={vendorOf(key)} /><span>{nameOf(props.options, key)}</span></li>}
        </For>
      </ul>
      <span class="ins-switch">
        <span aria-hidden="true">{t(one().on ? 'ins.on' : 'ins.off')}</span>
        <FollowSwitch label={t('ins.onOf', { name: one().name })} on={one().on} change={(on) => { setSaid(undefined); return saveInstruction({ ...one(), on }); }} onError={fail} />
      </span>
      <Icon name="right" small />
    </li>
  );

  return (
    <div class="set-page ins-page" classList={{ 'ins-editing': !!draft() }} ref={(el) => { page = el; }}>
      <Show when={draft()?.now.id} keyed fallback={<>
        <header class="set-head">
          <h1 class="display s-title">{t('set.nav.instructions')}</h1>
          <Show when={instructions()?.length}>
            <button type="button" class="btn ghost" onClick={() => void bring()}>{t('ins.bring')}</button>
            <button type="button" class="btn primary" onClick={() => start(newDraft)}><Icon name="plus" small />{t('ins.new')}</button>
          </Show>
        </header>
        <p class="set-lead">{t(instructions()?.length === 0 ? 'ins.lead.empty' : 'ins.lead')}</p>
        <Show when={problem()}><p class="set-said set-problem" role="alert">{problem()}</p></Show>
        <Show when={said()}><p class="set-said" role="status">{said()}</p></Show>
        <Show when={instructions()?.length}>
          <div class="ins-heads" aria-hidden="true"><span>{t('ins.one')}</span><span>{t('ins.who')}</span></div>
          <ul class="ins-list">
            <For each={instructions()?.map((one) => one.id)}>{(id) => <Show when={instructions()?.find((o) => o.id === id)}>{(one) => row(id, one)}</Show>}</For>
          </ul>
        </Show>
        <Show when={instructions()?.length === 0}>
          <div class="ins-ways">
            <section>
              <h2><Icon name="edit" />{t('ins.write')}</h2>
              <p>{t('ins.write.line')}</p>
              <button type="button" class="btn primary" onClick={() => start(newDraft)}><Icon name="plus" small />{t('ins.new')}</button>
            </section>
            <section>
              <h2><Icon name="file" />{t('ins.file')}</h2>
              <p>{t('ins.file.line')}</p>
              <button type="button" class="btn" onClick={() => void bring()}>{t('ins.file.choose')}</button>
            </section>
          </div>
          <h2 class="set-h2">{t('ins.examples')}</h2>
          <For each={EXAMPLES}>{(name) => (
            <button type="button" class="ins-example" onClick={() => example(name)}>
              <span>{t(`ins.example.${name}`)}</span><span>{t(`ins.example.${name}.text`)}</span><Icon name="right" small />
            </button>
          )}</For>
        </Show>
      </>}>
        <Editor options={props.options} locals={props.locals ?? []} draft={() => draft()!} close={close} />
      </Show>
    </div>
  );
}

function Editor(props: { options: Option[]; locals: LocalChoice[]; draft: () => Draft; close: (said?: string, id?: string) => void }) {
  const now = () => props.draft().now;
  const isNew = () => !props.draft().saved;
  const changed = () => draftChanged(props.draft());
  const [problem, setProblem] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  const [leaving, setLeaving] = createSignal(!!props.draft().held);
  const [sure, setSure] = createSignal(false);
  const [brought, setBrought] = createSignal<{ name: string; before: string }>();
  let title: HTMLInputElement | undefined;
  onMount(() => title?.focus({ preventScroll: true }));
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(undefined);
    try { await work(); } catch (error) { setProblem(failureText(error)); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    const { id, name, on, models } = now();
    await saveInstruction({ ...now() });
    props.close(t(on && models.length ? 'ins.saved' : 'ins.savedIdle', { name: name.trim() }), id);
  });
  const replace = () => run(async () => {
    const file = await api.readInstructionFile();
    if (!file) return;
    setBrought({ name: file.name, before: now().text });
    changeDraft({ text: file.text });
  });
  const toggle = (key: string, on: boolean) => changeDraft({ models: on ? [...now().models, key] : now().models.filter((one) => one !== key) });
  const size = (text: string) => [...text].length;
  const over = (text: string, max: number) => size(text) > max;
  const counter = (text: string, max: number) => <span class="ins-count" classList={{ 'set-problem': over(text, max) }}>{t('ins.countOf', { n: amount(size(text), 0), max: amount(max, 0) })}</span>;
  /** The model of this PC with the least room among the ones that follow it: the one the text weighs on. */
  const tight = () => props.locals.filter((m) => m.context && now().models.includes(`local:${m.id}`)).sort((a, b) => a.context! - b.context!)[0];
  const share = () => roughTokens(now()) / (tight()?.context ?? Infinity);

  const who = (vendor: Vendor) => {
    const offered = () => props.options.filter((o) => o.choice.vendor === vendor);
    const current = () => offered().filter((o) => o.current !== false || now().models.includes(keyOf(o.choice))).map((o) => keyOf(o.choice));
    const older = () => offered().map((o) => keyOf(o.choice)).filter((key) => !current().includes(key));
    // One it follows that no account offers now stays in view: only the person takes it off.
    const gone = () => now().models.filter((key) => vendorOf(key) === vendor && !optionOf(props.options, key));
    const box = (key: string) => (
      <label class="ins-check">
        <input type="checkbox" checked={now().models.includes(key)} onChange={(e) => toggle(key, e.currentTarget.checked)} />
        <span>{nameOf(props.options, key).replace(/^Claude /, '')}</span>
      </label>
    );
    return (
      <Show when={current().length + older().length + gone().length}>
        <fieldset>
          <legend><VendorMark vendor={vendor} />{vendorName(vendor)}</legend>
          <For each={[...current(), ...gone()]}>{box}</For>
          <Show when={older().length}><details><summary>{t('model.older')}</summary><For each={older()}>{box}</For></details></Show>
          <Show when={vendor === 'gemini' && now().models.some((key) => vendorOf(key) === vendor)}><p class="ins-note">{t('ins.atStart')}</p></Show>
        </fieldset>
      </Show>
    );
  };

  return <>
    <button type="button" class="set-back" onClick={() => (changed() ? setLeaving(true) : props.close(undefined, now().id))}><Icon name="left" small />{t('set.nav.instructions')}</button>
    <header class="set-head">
      <h1 class="display s-title">{t(isNew() ? 'ins.new' : 'ins.edit')}</h1>
      <Show when={changed()}><button type="button" class="btn ghost" disabled={busy()} onClick={() => props.close(undefined, now().id)}>{t('ins.discard')}</button></Show>
      <button type="button" class="btn primary" disabled={busy() || !changed()} onClick={() => void save()}>{t('ins.save')}</button>
    </header>
    <Show when={problem()}><p class="set-said set-problem" role="alert">{problem()}</p></Show>
    <Show when={leaving() && changed()}><p class="set-said set-problem" role="alert">{t('ins.unsaved')}</p></Show>
    <div class="ins-editor">
      <div class="ins-fields">
        <label class="ins-label" for="ins-name">{t('ins.name')}</label>
        <input id="ins-name" ref={(el) => { title = el; }} class="field" maxLength={60} autocomplete="off" value={now().name} onInput={(e) => changeDraft({ name: e.currentTarget.value })} />
        <div class="ins-line">
          <label class="ins-label" for="ins-text">{t('ins.text')}</label>
          <Show when={over(now().text, MAX_TEXT)}>{counter(now().text, MAX_TEXT)}</Show>
          <button type="button" class="ins-swap" disabled={busy()} onClick={() => void replace()}><Icon name="file" small />{t(now().text.trim() ? 'ins.replace' : 'ins.bring')}</button>
        </div>
        <Show when={brought()}>{(file) => (
          <p class="ins-note" role="status">{t('ins.brought', { name: file().name })}<Show when={file().before.trim()}> <button type="button" class="ins-undo" onClick={() => { changeDraft({ text: file().before }); setBrought(undefined); }}>{t('ins.undo')}</button></Show></p>
        )}</Show>
        <textarea id="ins-text" class="field ins-text" value={now().text} placeholder={t('ins.text.hint')} onInput={(e) => changeDraft({ text: e.currentTarget.value })} />
        <div class="ins-line">
          <label class="ins-label" for="ins-rules">{t('ins.rules')}</label>
          {counter(now().rules, MAX_RULES)}
        </div>
        <p class="ins-note" id="ins-rules-line">{t('ins.rules.line')}</p>
        <textarea id="ins-rules" class="field" rows={4} aria-describedby="ins-rules-line" placeholder={t('ins.rules.hint')} value={now().rules} onInput={(e) => changeDraft({ rules: e.currentTarget.value })} />
        <Show when={!isNew()}>
          <button type="button" class="btn ins-delete" classList={{ danger: sure() }} disabled={busy()} onBlur={() => setSure(false)} onClick={() => {
            if (!sure()) { setSure(true); return; }
            void run(async () => { const { name, id } = now(); await removeInstruction(id); props.close(t('ins.deleted', { name })); });
          }}>{t(sure() ? 'ins.deleteSure' : 'ins.delete')}</button>
        </Show>
      </div>
      <aside class="ins-models" aria-labelledby="ins-who">
        <h2 id="ins-who">{t('ins.who')}</h2>
        <Show when={!now().models.length}><p class="ins-note">{t('ins.pick')}</p></Show>
        <For each={VENDORS}>{who}</For>
        <div class="ins-size">
          <span>{t('ins.about', { n: compact(roughTokens(now())) })}</span>
          <Show when={tight()}>{(model) => <span classList={{ 'set-problem': share() > HEAVY }}>{t(share() > HEAVY ? 'ins.heavy' : 'ins.share', { share: percent(share(), 1), name: model().name })}</span>}</Show>
        </div>
      </aside>
    </div>
  </>;
}
