import { createEffect, createMemo, createSignal, createUniqueId, For, onCleanup, Show, untrack, type Signal } from 'solid-js';
import { PlanList } from './Plan.tsx';
import { accessChoices, api, PERMISSION_MODES, type AgentAsk, type Parked, type Permission, type PermissionMode, type Plan } from './api.ts';
import { PermissionChip } from './Composer.tsx';
import { Markdown, openLinks } from './markdown.tsx';
import { motion } from './appearance.ts';
import { Icon } from './Glyphs.tsx';
import { catalogLicenseNotices, catalogName, fromEngine, t } from './i18n.ts';
import { useDraft } from './unsent.ts';
import { en, type Key } from './locales/en.ts';
import { millis } from './motion.ts';
import { answerOutcome } from './running.ts';
import { PermissionDetails, permissionDescription, visible } from './PermissionDetails.tsx';

/** Faber's own self-change card (the agent installing from the catalog): the engine sends ids and facts, and every word here is the
 * screen's own, from the Catalog's names and purposes, so the agent cannot write any of them. Any other tool is not one. */
const SELF = 'faber'; // not written as one quoted word: the map's check reads that as a browser storage key
function selfInstall(tool: string, input: unknown): { title: string; what: string; effect: string; line: string; code: string } | undefined {
  if (tool === `${SELF}.settings.web_search`) {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const choice = (value: unknown) => value === 'off' || value === 'cached' || value === 'live' ? t(`set.webSearch.${value}`) : '';
    return { title: t('ask.self.webSearch'), what: t('set.webSearch.line'), effect: t('ask.self.webSearchEffect'), line: t('ask.self.webSearchLine', { from: choice(i.from), to: choice(i.to) }), code: '' };
  }
  if (tool === `${SELF}.tools.bring`) {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    return { title: t('ask.self.bring', { name: typeof i.name === 'string' ? i.name : '' }), what: '', effect: t('ask.self.bringEffect'), line: t(i.kind === 'server' ? 'catalog.kind.server' : 'catalog.kind.skill'), code: i.programs === true ? t('ask.self.code') : '' };
  }
  const switching = tool === `${SELF}.tools.switch`;
  const removing = tool === `${SELF}.tools.remove`;
  const updating = tool === `${SELF}.tools.update`;
  const repairing = tool === `${SELF}.tools.repair`;
  const replacing = updating || repairing;
  if (tool !== `${SELF}.tools.install` && !switching && !removing && !replacing) return undefined;
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const id = text(i.id);
  const kind = ['skill', 'plugin', 'server', 'runtime'].includes(text(i.kind)) ? text(i.kind) : 'skill';
  const purpose = `tools.${id}`;
  const notices = catalogLicenseNotices(text(i.license), text((i.runtime as { weights_license?: unknown } | undefined)?.weights_license));
  return {
    title: t(updating ? 'ask.self.update' : repairing ? 'ask.self.repair' : removing ? 'ask.self.remove' : switching ? (i.enabled === true ? 'ask.self.enable' : 'ask.self.disable') : 'ask.self.install', { name: catalogName(id) }),
    what: purpose in en ? t(purpose as Key) : '',
    effect: replacing ? t('ask.self.replaceEffect') : removing ? t('ask.self.removeEffect') : switching ? t('ask.self.newConversations') : '',
    line: [t('ask.self.line', { kind: t(`catalog.kind.${kind}` as Key), version: replacing ? t('ask.self.replaceLine', { from: text(i.from), version: text(i.version) }) : text(i.version), repo: text(i.repo), licence: text(i.license) }), ...notices.map((key) => t(key))].join(' '),
    // A tool server, or a plugin that brings one, runs code on this computer: said once, calmly.
    code: !removing && i.code === true ? t('ask.self.code') : '',
  };
}

interface AskedQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string; preview?: string }[];
  /** A server's form: only a listed option answers, the field may be left empty, or it takes a number. */
  only?: boolean;
  optional?: boolean;
  number?: 'number' | 'integer';
}

/** The questions the assistant put to the person (the `AskUserQuestion` tool), read defensively: anything malformed is dropped. */
export function askedQuestions(input: unknown): AskedQuestion[] {
  const boundary = input && typeof input === 'object' && 'planBoundary' in input;
  const words = (text: string) => boundary && text in en ? t(text as Key) : text;
  const list = (input && typeof input === 'object' ? (input as { questions?: unknown }).questions : undefined) as unknown;
  if (!Array.isArray(list)) return [];
  return list.flatMap((q) => {
    if (!q || typeof q !== 'object' || typeof q.question !== 'string') return [];
    const options = (Array.isArray(q.options) ? q.options : []).flatMap((o: unknown) => {
      const option = o as { label?: unknown; description?: unknown; preview?: unknown };
      if (typeof option?.label !== 'string') return [];
      const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
      return [{ label: words(option.label), description: text(option.description) ? words(text(option.description)!) : undefined, preview: text(option.preview) }];
    });
    return [{ question: words(q.question), header: typeof q.header === 'string' ? words(q.header) : undefined, multiSelect: q.multiSelect === true, options,
      only: q.only === true && options.length > 0, optional: q.optional === true, number: q.number === 'integer' || q.number === 'number' ? q.number : undefined }];
  });
}

// The assistant marks the option it suggests by ending its label with "(Recommended)". The tile shows it as a badge; the label that
// goes back to the assistant stays exactly as it wrote it.
const RECOMMENDED = /\s*\(recommended\)\s*$/i;
const titleOf = (label: string) => label.replace(RECOMMENDED, '') || label;
// A mockup may come fenced as markdown; the panel shows the drawing itself, as plain text.
const previewText = (text: string) => text.replace(/^\s*```[^\n]*\n/, '').replace(/\n```\s*$/, '');

/** The assistant's own questions as a card in its message: one step per question, a tile for each answer (with a preview beside it
 * when the assistant drew one), a quiet way to write another answer, then send. `gone` folds the card away once it is answered. */
function QuestionCard(props: { conversationId: string; turnId: string; permission: Permission; surface?: string; gone?: boolean }) {
  const uid = createUniqueId();
  const questions = () => askedQuestions(props.permission.input);
  // Kept by the question's place in the list, never by its text: the text is the model's, and could be `__proto__`.
  // The card of `offer_bigger` (marked by the engine, never by the model's words) starts on its first tile, the request as asked, so
  // one press of Send does exactly what was asked; every other question starts with nothing picked.
  const asAsked = (props.permission.input as { bigger?: unknown } | null)?.bigger === true ? questions()[0]?.options[0]?.label : undefined;
  const [picked, setPicked] = createSignal<string[][]>(asAsked ? [[asAsked]] : []);
  // One single-choice question with no drawings and no pre-picked tile is answered by the click itself (the board's "click an option to answer").
  const instant = () => { const [q] = questions(); return questions().length === 1 && !!q && !q.multiSelect && !q.optional && !asAsked && !q.options.some((o) => o.preview); };
  const [other, setOther] = createSignal<string[]>([]);
  const [writing, setWriting] = createSignal<boolean[]>([]);
  const [peek, setPeek] = createSignal<(number | undefined)[]>([]);
  const [active, setActive] = createSignal(0);
  // A number field holding something else: it keeps the form from being sent instead of being dropped.
  const [bad, setBad] = createSignal<boolean[]>([]);
  const at = <T,>(list: T[], i: number, value: T) => {
    const next = [...list];
    next[i] = value;
    return next;
  };
  const [dropped, setDropped] = createSignal(false);
  const [sending, setSending] = createSignal(false);
  const [problem, setProblem] = createSignal<string>();
  const chosen = (i: number) => picked()[i] ?? [];
  const written = (i: number) => (other()[i] ?? '').trim();
  const answerOf = (i: number) => [...chosen(i), ...(written(i) ? [written(i)] : [])].join(', ');
  const answered = (i: number) => answerOf(i) !== '';
  const total = () => questions().length;
  const done = () => questions().filter((_, i) => answered(i)).length;
  const ready = () => total() > 0 && questions().every((q, i) => !bad()[i] && (q.optional || answered(i)));
  // Required ones are marked only where some may be left empty.
  const mixed = () => questions().some((q) => q.optional);
  const panels: HTMLElement[] = [];
  const steps: HTMLElement[] = [];
  const fields: HTMLInputElement[] = [];
  let advancing: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(advancing));
  // A single choice is one answer: tapping an option clears what was written, and writing clears the tapped option.
  const toggle = (q: AskedQuestion, i: number, label: string) => {
    const had = chosen(i).includes(label);
    const rest = chosen(i).filter((l) => l !== label);
    setPicked((now) => at(now, i, q.multiSelect ? (had ? rest : [...rest, label]) : had ? [] : [label]));
    if (!q.multiSelect && !had) setOther((now) => at(now, i, ''));
  };
  const choose = (i: number, label: string) => {
    setPicked((now) => at(now, i, [label]));
    setOther((now) => at(now, i, ''));
  };
  const nextOpen = (from: number) => [...questions().keys()].map((k) => (from + 1 + k) % total()).find((j) => j !== from && !answered(j));
  const stay = () => clearTimeout(advancing);
  const show = (j: number) => {
    stay();
    setActive(j);
  };
  const goTo = (j: number) => {
    setActive(j);
    (panels[j]?.querySelector('[tabindex="0"], .q-opt, .q-more') as HTMLElement | null)?.focus({ preventScroll: true });
  };
  const advance = (i: number) => {
    const j = nextOpen(i);
    if (j === undefined || total() < 2) return;
    clearTimeout(advancing);
    // Long enough to see the tile take, short enough not to feel slow.
    advancing = setTimeout(() => active() === i && answered(i) && !writing()[i] && goTo(j), 260);
  };
  // Arrows walk the tiles: a single choice takes the one it lands on (like a radio group), several only move the focus.
  const walk = (e: KeyboardEvent, q: AskedQuestion, i: number, n: number) => {
    stay();
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const to = (n + step + q.options.length) % q.options.length;
    (e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('.q-opt')[to]?.focus();
    if (!q.multiSelect) choose(i, q.options[to].label);
    setPeek((now) => at(now, i, to));
  };
  const onStepKey = (e: KeyboardEvent, i: number) => {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: total() - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const j = (to + total()) % total();
    show(j);
    steps[j]?.focus();
  };
  const tabbable = (q: AskedQuestion, i: number, n: number) =>
    q.multiSelect || (chosen(i).length ? chosen(i).includes(q.options[n].label) : n === 0) ? 0 : -1;
  // The tile the preview panel draws: the one under the pointer or the focus, else the one chosen, else the first that has a drawing.
  const shown = (q: AskedQuestion, i: number) => {
    const by = peek()[i] ?? q.options.findIndex((o) => chosen(i).includes(o.label));
    return q.options[by >= 0 ? by : Math.max(0, q.options.findIndex((o) => o.preview))];
  };
  const openOther = (i: number) => {
    stay();
    const open = !(writing()[i] ?? false);
    setWriting((now) => at(now, i, open));
    if (open) fields[i]?.focus({ preventScroll: true });
  };
  const finish = async (send: () => Promise<void>) => {
    setProblem(undefined);
    setSending(true);
    try {
      await send();
    } catch (err) {
      const outcome = answerOutcome(err);
      if (outcome === 'stale') setDropped(true);
      else setProblem(fromEngine(outcome.problem));
    } finally {
      setSending(false);
    }
  };
  const submit = () =>
    finish(() => api.answerQuestion(props.conversationId, props.turnId, props.permission.requestId, Object.fromEntries(questions().flatMap((q, i) => (answered(i) ? [[q.question, answerOf(i)]] : [])))));
  const skip = () => finish(() => api.answer(props.conversationId, props.turnId, props.permission.requestId, false));
  return (
    <Show when={!dropped()}>
      <div class="ask question" classList={{ gone: props.gone }} data-surface={props.surface} data-testid="question-card" role="group" aria-label={t('ask.question.label')}>
        <div class="q-inner" inert={sending() || props.gone} aria-busy={sending()}>
          <div class="q-body">
            <Show when={total() > 1}>
              <div class="q-steps" role="tablist" aria-label={t('ask.question.steps')}>
                <For each={questions()}>
                  {(q, i) => (
                    <button
                      type="button"
                      ref={(el) => (steps[i()] = el)}
                      class="q-step"
                      role="tab"
                      id={`${uid}-s${i()}`}
                      aria-selected={active() === i()}
                      aria-controls={`${uid}-q${i()}`}
                      tabindex={active() === i() ? 0 : -1}
                      classList={{ done: answered(i()) }}
                      onClick={() => show(i())}
                      onKeyDown={(e) => onStepKey(e, i())}
                    >
                      <span class="q-n" aria-hidden="true">
                        <Show when={answered(i())} fallback={i() + 1}>
                          <Icon name="check" small />
                        </Show>
                      </span>
                      <span class="q-t">{q.header || t('ask.question.step', { n: i() + 1 })}</span>
                      <Show when={answered(i())}>
                        <span class="sr">{t('ask.question.done')}</span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <div class="q-stage">
              <For each={questions()}>
                {(q, i) => (
                  <div
                    class="q"
                    ref={(el) => (panels[i()] = el)}
                    id={`${uid}-q${i()}`}
                    role={total() > 1 ? 'tabpanel' : undefined}
                    aria-labelledby={total() > 1 ? `${uid}-s${i()}` : undefined}
                    data-pos={i() === active() ? 'now' : i() < active() ? 'before' : 'after'}
                    inert={i() !== active()}
                  >
                    <p class="q-text" id={`${uid}-t${i()}`}><Icon name="ask" small />
                      <Show when={q.header && total() < 2}>
                        <span class="q-head">{visible(q.header!)}</span>
                      </Show>
                      {visible(q.question)}
                      <Show when={mixed() && !q.optional}>
                        {' '}<em class="q-rec">{t('ask.question.required')}</em>
                      </Show>
                    </p>
                    <Show when={q.multiSelect}>
                      <span class="note">{t('ask.question.many')}</span>
                    </Show>
                    <Show when={instant()}>
                      <p class="q-hint">{t('ask.question.instant')}</p>
                    </Show>
                    <div class="q-main" classList={{ 'with-preview': q.options.some((o) => o.preview) }}>
                      <div
                        class="q-options"
                        role={q.multiSelect ? 'group' : 'radiogroup'}
                        aria-labelledby={`${uid}-t${i()}`}
                        onMouseLeave={() => setPeek((now) => at(now, i(), undefined))}
                      >
                        <For each={q.options}>
                          {(o, n) => (
                            <button
                              type="button"
                              class="q-opt"
                              classList={{ on: chosen(i()).includes(o.label) }}
                              role={q.multiSelect ? 'checkbox' : 'radio'}
                              aria-checked={chosen(i()).includes(o.label)}
                              tabindex={tabbable(q, i(), n())}
                              onClick={() => {
                                if (instant()) {
                                  choose(i(), o.label);
                                  void submit();
                                  return;
                                }
                                const had = chosen(i()).includes(o.label);
                                toggle(q, i(), o.label);
                                if (!q.multiSelect && !had) advance(i());
                              }}
                              onKeyDown={(e) => walk(e, q, i(), n())}
                              onMouseEnter={() => setPeek((now) => at(now, i(), n()))}
                              onFocus={() => setPeek((now) => at(now, i(), n()))}
                            >
                              <span class="q-mark" aria-hidden="true">
                                <Show when={q.multiSelect && chosen(i()).includes(o.label)} fallback={n() + 1}>
                                  <Icon name="check" small />
                                </Show>
                              </span>
                              <span class="q-txt">
                                <span class="q-label">
                                  {visible(titleOf(o.label))}
                                  <Show when={RECOMMENDED.test(o.label)}>
                                    <em class="q-rec">{t('ask.question.recommended')}</em>
                                  </Show>
                                </span>
                                <Show when={o.description}>
                                  <small title={o.description}>{visible(o.description!)}</small>
                                </Show>
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                      <Show when={q.options.some((o) => o.preview) && shown(q, i())}>
                        {(o) => (
                          <div class="q-preview" tabindex="0" role="region" aria-label={t('ask.question.preview', { name: titleOf(o().label) })}>
                            <Show when={o().preview} keyed fallback={<p class="note">{t('ask.question.noPreview')}</p>}>
                              {(text) => <pre>{previewText(text)}</pre>}
                            </Show>
                          </div>
                        )}
                      </Show>
                    </div>
                    <Show when={!q.only}>
                    <div class="q-other">
                      <button
                        type="button"
                        class="q-more"
                        classList={{ has: written(i()) !== '' }}
                        aria-expanded={writing()[i()] ?? false}
                        aria-controls={`${uid}-o${i()}`}
                        onClick={() => openOther(i())}
                      >
                        <Icon name={written(i()) ? 'check' : 'plus'} small />
                        <span>{written(i()) && !writing()[i()] ? written(i()) : t('ask.question.write')}</span>
                      </button>
                      <div class="fold" classList={{ open: writing()[i()] }} inert={!writing()[i()]} id={`${uid}-o${i()}`}>
                        <div class="fold-inner">
                          <input
                            ref={(el) => (fields[i()] = el)}
                            class="field q-field"
                            type={q.number ? 'number' : 'text'}
                            step={q.number === 'integer' ? '1' : 'any'}
                            aria-invalid={bad()[i()] ?? false}
                            aria-label={t('ask.question.otherPlaceholder')}
                            placeholder={t('ask.question.otherPlaceholder')}
                            value={other()[i()] ?? ''}
                            onInput={(e) => {
                              stay();
                              const text = e.currentTarget.value;
                              setBad((now) => at(now, i(), !e.currentTarget.validity.valid));
                              setOther((now) => at(now, i(), text));
                              if (text && !q.multiSelect) setPicked((now) => at(now, i(), []));
                            }}
                            onKeyDown={(e) => {
                              if (e.key !== 'Enter') return;
                              e.preventDefault();
                              if (ready()) void submit();
                              else if (written(i())) {
                                const j = nextOpen(i());
                                if (j !== undefined) goTo(j);
                              }
                            }}
                          />
                        </div>
                      </div>
                      <Show when={bad()[i()]}>
                        <p class="note err" role="alert">{t(q.number === 'integer' ? 'ask.question.whole' : 'ask.question.number')}</p>
                      </Show>
                    </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>
            <div class="q-foot">
              <Show when={total() > 1}>
                <span class="q-sum" role="status">
                  {t('ask.question.progress', { done: done(), total: total() })}
                </span>
              </Show>
              <button class="btn" onClick={() => void skip()}>
                {t('ask.question.skip')}
              </button>
              <Show when={!instant() || writing()[0] || written(0) !== ''}>
                <button class="btn primary" disabled={!ready()} onClick={() => void submit()}>
                  {t('ask.question.send')}
                </button>
              </Show>
            </div>
            <Show when={problem()}>
              <div class="note err" role="alert">
                {problem()}
              </div>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}

// A plan being rewritten, by conversation and request: the thread and the running column show one draft, and leaving the
// conversation keeps it. Gone once the plan is answered.
const planDrafts = new Map<string, Signal<string | undefined>>();
function planDraft(key: string): Signal<string | undefined> {
  let draft = planDrafts.get(key);
  if (!draft) planDrafts.set(key, (draft = createSignal<string>()));
  return draft;
}

/** The same plan decision in the thread and running column; the engine owns both the mode and the run. */
export function PlanCard(props: { conversationId: string; turnId: string; permission: Permission; surface?: string; plan?: Plan }) {
  // `shown`: the reply above already shows this plan, so the card holds it only for editing.
  const input = () => props.permission.input as { mode?: PermissionMode; plan?: unknown; shown?: boolean };
  const plan = () => typeof input()?.plan === 'string' ? input().plan as string : '';
  const draftKey = `${props.conversationId}/${props.permission.requestId}`;
  const [edited, setEdited] = planDraft(draftKey);
  let area: HTMLTextAreaElement | undefined;
  useDraft(() => edited() !== undefined);
  const forget = () => { planDrafts.delete(draftKey); setEdited(undefined); };
  const toggleEdit = () => {
    setEdited(edited() === undefined ? plan() : undefined);
    queueMicrotask(() => { if (area?.isConnected) area.focus(); });
  };
  const changedPlan = () => edited() !== undefined && edited()!.trim() !== plan().trim();
  const before = PERMISSION_MODES.find((m) => m !== 'plan' && m === input()?.mode) ?? 'ask';
  const modes = accessChoices(before).filter((m) => m !== 'plan');
  const [mode, setMode] = createSignal<PermissionMode>(before);
  const [sending, setSending] = createSignal(false);
  const [changed, setChanged] = createSignal(false);
  const [dropped, setDropped] = createSignal(false);
  const [problem, setProblem] = createSignal<string>();
  const answer = async (approve: boolean) => {
    setSending(true);
    setProblem(undefined);
    try {
      await api.approvePlan(props.conversationId, props.turnId, props.permission.requestId, approve ? mode() : undefined, approve && changedPlan() ? edited() : undefined);
      forget();
    } catch (err) {
      const outcome = answerOutcome(err);
      if (outcome === 'stale') {
        forget();
        setDropped(true);
      } else {
        if (outcome.problem === 'error.permission.planChanged') setChanged(true);
        setProblem(fromEngine(outcome.problem));
      }
    } finally {
      setSending(false);
    }
  };
  return (
    <Show when={!dropped()}>
      <div class="ask plan-approval" data-surface={props.surface} data-testid="plan-approval" role="group" aria-label={t('ask.plan.title')} aria-busy={sending()}>
        <b role={props.surface === 'ask' ? 'status' : undefined} aria-live={props.surface === 'ask' ? 'polite' : undefined}><Icon name="list" small />{t('ask.plan.title')}</b>
        <Show when={edited() !== undefined} fallback={<Show when={!input()?.shown && plan()}>{(text) => <div class="md" onClick={openLinks}><Markdown text={text()} /></div>}</Show>}>
          <textarea class="plan-edit" aria-label={t('ask.plan.edit')} value={edited()} rows={Math.min(18, (edited() ?? '').split('\n').length + 1)}
            disabled={sending() || changed()} onInput={(e) => setEdited(e.currentTarget.value)} ref={(el) => (area = el)} />
          <Show when={changedPlan()}><p class="note plan-yours">{t('ask.plan.yours')}</p></Show>
        </Show>
        <Show when={props.plan?.steps.length}>
          <PlanList plan={props.plan!} />
        </Show>
        <div class="plan-mode">
          <p class="note">{t('ask.plan.shared')}</p>
          <PermissionChip mode={mode()} onMode={setMode} modes={modes} caption={t('ask.plan.mode')} disabled={sending() || changed()} />
        </div>
        <div class="plan-actions">
          <button class="btn primary" ref={(el) => {
            // The running column can show the same card; only its thread copy receives focus.
            if (props.surface === 'ask') queueMicrotask(() => {
              const active = document.activeElement;
              if (active instanceof HTMLElement && (active.matches('input, textarea') || active.isContentEditable)) return;
              if (el.isConnected) el.focus({ preventScroll: true });
            });
          }} disabled={sending() || changed() || (edited() !== undefined && !edited()!.trim())} onClick={() => void answer(true)}><Icon name="play" small />{t('ask.plan.approve')}</button>
          <button class="btn" disabled={sending()} onClick={() => void answer(false)}>{t('ask.plan.keep')}</button>
          <Show when={plan()}>
            <button class="btn plan-change" disabled={sending() || changed()} onClick={toggleEdit}>
              {t(edited() === undefined ? 'ask.plan.edit' : 'ask.plan.discard')}
            </button>
          </Show>
        </div>
        <Show when={problem()}><div class="note err" role="alert">{problem()}</div></Show>
      </div>
    </Show>
  );
}

/** One question the CLI waits on. The conversation, the turn and the request name it, so an answer can only reach the
 * question it was given for. The same question can be on screen twice (in the thread and in the running column). */
function Card(props: { conversationId: string; turnId: string; permission: Permission; surface?: string }) {
  const [dropped, setDropped] = createSignal(false);
  const [sending, setSending] = createSignal(false);
  const [problem, setProblem] = createSignal<string>();
  const own = () => selfInstall(props.permission.tool, props.permission.input);
  const proposal = () => props.permission.tool === 'faber.project.child';
  const details = () => props.permission.input as { title?: string; brief?: string; projectPublishApproval?: boolean } | null;
  const publishing = () => details()?.projectPublishApproval === true;
  // A command Codex wants to run again without its sandbox is asked about every time.
  const everyTime = () => permissionDescription(props.permission).everyTime;
  const answer = async (allow: boolean, always = false) => {
    if (sending()) return;
    setProblem(undefined);
    setSending(true);
    try {
      await api.answer(props.conversationId, props.turnId, props.permission.requestId, allow, always);
    } catch (err) {
      // A question already answered (here, in the other copy, or elsewhere) is dropped without an alarm; an answer the
      // CLI did not get keeps the card, with the reason, so the user can try again.
      const outcome = answerOutcome(err);
      if (outcome === 'stale') setDropped(true);
      else setProblem(fromEngine(outcome.problem));
    } finally {
      setSending(false);
    }
  };
  return (
    <Show when={!dropped()}>
      <div class="ask permission-card" data-surface={props.surface} role="alertdialog" aria-label={t('ask.label')} aria-busy={sending()}>
        <Show
          when={own()}
          fallback={<>
            <Icon name="ask" small />
            <Show when={proposal()} fallback={<>
              <Show when={publishing()}><b>{t('ask.project.publish')}</b></Show>
              <PermissionDetails permission={props.permission} />
            </>}>
              <b>{t('ask.project.child')}</b>
              <span class="note">{details()?.title}</span>
              <span class="note" style={{ 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{details()?.brief}</span>
            </Show>
          </>}
        >
          {(self) => (
            <>
              <b><Icon name="ask" small />{self().title}</b>
              <Show when={self().what}>
                <span class="note">{self().what}</span>
              </Show>
              <Show when={self().effect}>
                <span class="note" data-testid="self-effect">{self().effect}</span>
              </Show>
              <span class="note" data-testid="self-line">{self().line}</span>
              <Show when={self().code}>
                <span class="note" data-testid="self-code">{self().code}</span>
              </Show>
            </>
          )}
        </Show>
        <div class="permission-actions">
          <button class="btn primary" disabled={sending()} onClick={() => void answer(true)}>
            {own() ? t('ask.self.once') : t('ask.allow')}
          </button>
          <Show when={!proposal() && !publishing() && !everyTime() && props.permission.tool !== `${SELF}.tools.bring`}>
          <button class="btn" disabled={sending()} onClick={() => void answer(true, true)}>
            {own() ? t(props.permission.tool === `${SELF}.settings.web_search` ? 'ask.self.alwaysWebSearch' : props.permission.tool === `${SELF}.tools.update` ? 'ask.self.alwaysUpdate' : props.permission.tool === `${SELF}.tools.repair` ? 'ask.self.alwaysRepair' : props.permission.tool === `${SELF}.tools.remove` ? 'ask.self.alwaysRemove' : props.permission.tool === `${SELF}.tools.switch` ? 'ask.self.alwaysSwitch' : 'ask.self.always') : t('ask.always')}
          </button>
          </Show>
          <button class="btn" disabled={sending()} onClick={() => void answer(false)}>
            {t('ask.deny')}
          </button>
        </div>
        <Show when={sending()}><span class="note" role="status">{t('ask.sending')}</span></Show>
        <Show when={problem()}>
          <div class="note err" role="alert">
            {problem()}
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** The first waiting question as a card, and a note for the others. `turnId` is the id of the message that holds the
 * question (in the thread) or of the running item's turn (in the column): the same id. */
export function Asks(props: { conversationId: string; turnId: string; permissions: Permission[]; surface?: string; plan?: Plan }) {
  // The card is kept while the same question stays first, however often the list is rebuilt around it.
  const first = createMemo(() => props.permissions[0], undefined, { equals: (a, b) => a?.requestId === b?.requestId });
  // An answered question card stays until it has folded away, so the thread under it glides up instead of jumping.
  const [shown, setShown] = createSignal<Permission | undefined>(first());
  const [gone, setGone] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  createEffect(() => {
    const p = first();
    clearTimeout(timer);
    if (p) {
      setShown(p);
      setGone(false);
    } else if (untrack(shown)?.tool === 'AskUserQuestion' && motion() === 'full') {
      setGone(true);
      timer = setTimeout(() => setShown(undefined), millis(document.documentElement, '--dur-ui', 220) + 40);
    } else setShown(undefined);
  });
  onCleanup(() => clearTimeout(timer));
  return (
    <>
      <Show when={shown()} keyed>
        {(p) =>
          p.tool === 'ExitPlanMode' ? (
            <PlanCard conversationId={props.conversationId} turnId={props.turnId} permission={p} surface={props.surface} plan={props.plan} />
          ) : p.tool === 'AskUserQuestion' ? (
            <QuestionCard conversationId={props.conversationId} turnId={props.turnId} permission={p} surface={props.surface} gone={gone()} />
          ) : (
            <Card conversationId={props.conversationId} turnId={props.turnId} permission={p} surface={props.surface} />
          )
        }
      </Show>
      <Show when={props.permissions.length > 1}>
        <div class="note ask-more">{t('ask.moreWaiting', { n: props.permissions.length - 1 })}</div>
      </Show>
    </>
  );
}

const DOES = ['delete', 'history', 'publish', 'install', 'network'];

/** Requests the CLI denied because nobody could answer them. Nothing to allow: the CLI is past them, and what was held back was
 * not done. The words say so, what a command would have done, and what the person can do; "Got it" takes it off the "needs
 * you" list, when `seen` is given. */
export function Parkeds(props: { parked: Parked[]; more?: number; surface?: string; seen?: () => Promise<void> }) {
  const [sending, setSending] = createSignal(false);
  const [problem, setProblem] = createSignal<string>();
  const seen = async (send: () => Promise<void>) => {
    setProblem(undefined);
    setSending(true);
    try {
      await send();
    } catch (err) {
      // Already read here, in the other copy or by a new message: the list drops it on its own.
      const outcome = answerOutcome(err);
      if (outcome !== 'stale') setProblem(fromEngine(outcome.problem));
    } finally {
      setSending(false);
    }
  };
  return (
    <Show when={props.parked.length > 0 || (props.more ?? 0) > 0}>
      <div class="ask parked" data-surface={props.surface} role="status">
        <b>{t('ask.parked')}</b>
        <For each={props.parked}>
          {(p) => (
            <span class="note">
              {p.kind === 'command' && p.does && DOES.includes(p.does) ? t(`parked.does.${p.does}`) : t(`parked.${p.kind}`, { tool: p.tool })}
              {p.label ? ` ${p.label}` : ''}
            </span>
          )}
        </For>
        <Show when={props.more}>{(n) => <span class="note">{t('parked.more', { n: n() })}</span>}</Show>
        <span class="note">{t('ask.parkedHint', { mode: t('access.level.ask') })}</span>
        <Show when={props.seen}>
          {(send) => (
            <div>
              <button class="btn" disabled={sending()} onClick={() => void seen(send())}>
                {t('parked.seen')}
              </button>
            </div>
          )}
        </Show>
        <Show when={problem()}>
          <div class="note err" role="alert">
            {problem()}
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** A request for one exact retry, described only by Faber's own group words. */
export function AgentAskCard(props: { ask: AgentAsk; onAnswered: (id: string) => void }) {
  const [sending, setSending] = createSignal(false);
  const [problem, setProblem] = createSignal<string>();
  const answer = async (allow: boolean) => {
    setSending(true);
    setProblem(undefined);
    try {
      await api.answerAsk(props.ask.id, allow);
      props.onAnswered(props.ask.id);
    } catch (err) {
      const outcome = answerOutcome(err);
      if (outcome === 'stale') props.onAnswered(props.ask.id);
      else setProblem(fromEngine(outcome.problem));
    } finally { setSending(false); }
  };
  return <div class="ask parked" data-testid="agent-ask" role="group" aria-label={t('agentAsk.label')}>
    <b role="status">{t(`agentAsk.${props.ask.label}`)}</b>
    <div>
      <button type="button" class="btn primary" disabled={sending()} onClick={() => void answer(true)}>{t('agentAsk.allow')}</button>
      <button type="button" class="btn" disabled={sending()} onClick={() => void answer(false)}>{t('agentAsk.later')}</button>
    </div>
    <Show when={problem()}><div class="note err" role="alert">{problem()}</div></Show>
  </div>;
}
