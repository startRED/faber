import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show } from 'solid-js';
import { rise } from './motion.ts';
import { DEFAULT_EFFORT, type Choice, type Vendor } from './api.ts';
import type { ComposerAccounts } from './setup.ts';
import { Icon, VendorMark } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';
import { FollowSwitch } from './Instructions.tsx';
import { follows, instructions, keyOf, loadInstructions, setFollows } from './instructions.ts';
import { localStatus } from './local-model.ts';
import { type autoDecision, type Option, bars, effortsOf, modelRole, prettyModel, scoreOf, vendorName } from './models.ts';

interface ConversationModels {
  vendors: Vendor[];
  /** Unknown until the menu opens and asks. */
  accounts?: ComposerAccounts;
  autoReply?: ReturnType<typeof autoDecision>;
  /** The reply under way, if any: a choice it does not match applies from the next reply. */
  running?: { vendor?: Vendor; model?: string; effort?: string; reason?: string };
  /** The model the conversation had that this account no longer offers: Auto stands in for it. */
  gone?: string;
  /** Opens the account cards on the AI the person pressed. */
  openAccounts: (vendor: Vendor) => void;
  checkAccounts?: () => void;
  /** Opens the page that writes the instructions of the models. */
  openInstructions?: () => void;
}

const VENDORS: Vendor[] = ['claude', 'codex', 'gemini', 'local'];

export function ModelMenu(props: { options: Option[]; choice: Choice; disabled?: boolean; modelOnlyLabel?: string; conversation?: ConversationModels; onChoice: (choice: Choice) => void; onOpen?: (open: boolean) => void }) {
  const id = createUniqueId();
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');
  const [group, setGroup] = createSignal<Choice['vendor']>('auto');
  const [problem, setProblem] = createSignal<string>();
  let trigger!: HTMLButtonElement;
  let panel: HTMLDivElement | undefined;
  let position = () => {};
  const selected = (option: Option) => option.choice.vendor === props.choice.vendor && option.choice.model === props.choice.model;
  const currentOption = () => props.options.find(selected);
  const models = createMemo(() => props.options.filter((option) => option.choice.vendor !== 'auto'));
  const groups = createMemo(() => VENDORS.filter((vendor) => models().some((option) => option.choice.vendor === vendor)));
  const matches = (option: Option) => option.label.toLocaleLowerCase().includes(query().trim().toLocaleLowerCase());
  const label = () => props.choice.vendor === 'auto' ? t(props.conversation ? 'model.autoShort' : 'model.autoChoose') : currentOption()?.label ?? prettyModel(props.choice.model);
  const autoMark = () => props.conversation ? <span class="model-auto-mark" aria-hidden="true" /> : <Icon name="auto" small />;
  const menuLabel = () => props.modelOnlyLabel ?? t('composer.model');
  const efforts = () => effortsOf(currentOption());
  const effort = () => props.choice.effort ?? currentOption()?.choice.effort ?? DEFAULT_EFFORT;
  const showEffort = () => !props.modelOnlyLabel && props.choice.vendor !== 'auto' && !!props.choice.model && efforts().length > 1;
  const pillEffort = () => showEffort() || (!!props.conversation && props.choice.vendor !== 'auto' && !!currentOption()?.efforts?.length);
  const autoReply = () => props.choice.vendor === 'auto' ? props.conversation?.autoReply : undefined;
  const autoModel = () => {
    const reply = autoReply();
    return reply ? [prettyModel(reply.model), reply.effort && t(`effort.${reply.effort}`)].filter(Boolean).join(' · ') : '';
  };
  // The AI changed, by Auto or by the person: its new name comes up (board 8-29).
  let shown = '';
  createEffect(on(() => `${props.choice.vendor} ${autoModel() || label()}`, () => {
    const name = [...trigger.querySelectorAll<HTMLElement>('.model-label')].at(-1);
    const text = name?.textContent ?? '';
    if (name && shown && text !== shown) rise(name);
    shown = text;
  }));
  // A running turn keeps the model it started on: a choice made meanwhile is said to wait for the next reply.
  const later = () => {
    const r = props.conversation?.running, c = props.choice;
    if (!r?.model) return false;
    if (c.vendor === 'auto') return r.reason === 'reason.chosen';
    const ran = r.model.split('[')[0]!;
    return c.vendor !== r.vendor || (!!c.model && c.model !== ran && c.model !== ran.split('-')[1]) || (!!c.effort && !!r.effort && c.effort !== r.effort);
  };
  const unavailable = (vendor: Vendor): 'setup.checking' | 'model.notInstalled' | 'setup.noAnswer' | 'setup.signedOut' | undefined => {
    const account = props.conversation?.accounts?.[vendor];
    if (vendor === 'local' || (props.conversation?.vendors.includes(vendor) && account !== 'signedOut')) return undefined;
    // Antigravity joins the list only once its account answered, so a missing one is not yet a missing program.
    return account === undefined ? 'setup.checking' : account === 'notInstalled' ? 'model.notInstalled' : account === 'unknown' ? 'setup.noAnswer' : 'setup.signedOut';
  };
  const show = () => {
    if (props.disabled) return;
    setGroup(props.choice.vendor);
    setOpen(true);
    props.conversation?.checkAccounts?.();
    setProblem(undefined);
    // Without them the menu still chooses a model; the page of the instructions says what is wrong.
    if (props.conversation?.openInstructions) void loadInstructions().catch(() => {});
  };
  const close = () => { if (panel?.matches(':popover-open')) panel.hidePopover(); setOpen(false); };
  const pick = (option: Option) => {
    const choice = option.choice;
    const kept = selected(option) && props.choice.effort;
    const picked = kept && (!option.efforts || option.efforts.includes(kept)) ? kept : choice.effort ?? DEFAULT_EFFORT;
    props.onChoice(props.modelOnlyLabel || choice.vendor === 'auto' || option.efforts?.length === 0 ? choice : { ...choice, effort: picked });
    close();
    trigger.focus();
  };
  createEffect(() => {
    if (props.disabled) close();
  });
  createEffect(() => props.onOpen?.(open()));
  onCleanup(() => props.onOpen?.(false));
  createEffect(() => {
    if (!open()) return;
    setQuery('');
    position = () => {
      if (!panel) return;
      const anchor = props.conversation && trigger.closest('.composer');
      const box = (anchor || trigger).getBoundingClientRect();
      // Four models with a line about each, two of them on two lines, and the effort row: nothing starts cut off.
      const limit = props.conversation ? 460 : 360;
      if (anchor) panel.style.width = `${box.width}px`;
      const below = innerHeight - box.bottom - 14;
      // Opening upward stays under the top bar: the menu belongs to the stage, not to the window.
      const above = box.top - Math.max(0, trigger.closest('.work')?.getBoundingClientRect().top ?? 0) - 14;
      const down = below >= Math.min(panel.scrollHeight, limit) || below >= above;
      panel.style.maxHeight = `${Math.max(0, Math.min(limit, down ? below : above))}px`;
      panel.style.left = `${Math.max(8, Math.min(box.left, innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.top = `${down ? box.bottom + 6 : box.top - panel.offsetHeight - 6}px`;
      panel.dataset.direction = down ? 'down' : 'up';
    };
    queueMicrotask(() => {
      if (!open() || !panel?.isConnected) return;
      panel.showPopover();
      position();
      const first = panel.querySelector<HTMLElement>('.model-option[aria-pressed="true"], .model-group[aria-pressed="true"]') ?? panel.querySelector<HTMLElement>('button');
      first?.focus({ preventScroll: true });
      // The chosen model's row, not its vendor's (which comes first), must clear the effort row pinned under the list.
      panel.querySelector('.model-content .model-option[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    });
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    onCleanup(() => {
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', position, true);
    });
  });
  createEffect(() => { query(); group(); queueMicrotask(() => position()); });
  // The chosen model is scored at its own effort, so moving the effort moves its bars.
  const scored = (option: Option) => props.conversation ? scoreOf(option, selected(option) ? effort() : undefined) : undefined;
  const measured = (option: Option) => {
    const score = scored(option);
    return score && t('model.measured', { iq: score.iq, minutes: Math.max(1, Math.round(score.secs / 60)), cost: score.cost.toFixed(2), effort: t(`effort.${score.effort}`) });
  };
  const inMemory = (option: Option) => localStatus()?.id === option.choice.model && !['off', 'failed'].includes(localStatus()!.state);
  const row = (option: Option) => <button type="button" class="model-option" aria-pressed={selected(option)} aria-description={measured(option)} title={measured(option)} onClick={() => pick(option)}>
    <span>{option.label}<Show when={option.version}>{(version) => <> <span class="model-version">{version()}</span></>}</Show><Show when={props.conversation && modelRole(option, props.options)}>{(role) => <small>{role()}</small>}</Show></span>
    <Show when={props.conversation && option.choice.vendor === 'local'}><span class="model-here">{t(inMemory(option) ? 'model.inMemory' : 'model.loadsOnSend')}</span></Show>
    <Show when={selected(option)}><Icon name="check" small /></Show>
    <Show when={scored(option)}>{(score) => <span class="model-bars" aria-hidden="true">
      <span style={{ '--fill': bars(score()).iq }}><b>{score().iq}</b></span><span style={{ '--fill': bars(score()).speed }} /><span style={{ '--fill': bars(score()).saving }} />
    </span>}</Show>
  </button>;
  const effortControl = () => <Show when={showEffort()}>
    <div class="model-efforts">
      <b id={`${id}-effort`}>{props.conversation ? t('effort.here') : t('effort.of', { model: currentOption()?.label ?? label() })}</b>
      <div class="seg-ctl" role="group" aria-labelledby={`${id}-effort`}>
        <For each={efforts()}>{(level) => <button type="button" aria-pressed={effort() === level} onClick={() => props.onChoice({ ...props.choice, effort: level })}>{t(`effort.${level}`)}</button>}</For>
      </div>
    </div>
  </Show>;
  /** What the chosen model follows in every conversation: each with its switch, for that model alone. */
  const instructionList = () => <Show when={props.conversation?.openInstructions && props.choice.model && instructions()?.length}>
    <section class="model-instructions" aria-labelledby={`${id}-instructions`}>
      <header>
        <span id={`${id}-instructions`}>{t('ins.ofModel', { model: currentOption()?.label ?? label() })}</span>
        <button type="button" onClick={() => { close(); props.conversation?.openInstructions?.(); }}>{t('ins.editShort')}</button>
      </header>
      <For each={instructions()!.map((one) => one.id)}>{(key) => <Show when={instructions()?.find((one) => one.id === key)}>{(one) => {
        const on = () => follows(one(), keyOf(props.choice));
        return <label classList={{ off: !on() }}><span>{one().name}</span><FollowSwitch label={one().name} on={on()} change={(next) => setFollows(one(), keyOf(props.choice), next)} onError={(error) => setProblem(failureText(error))} /></label>;
      }}</Show>}</For>
      <Show when={problem()}><p role="alert">{problem()}</p></Show>
    </section>
  </Show>;
  const search = () => <span class="model-find"><Icon name="search" small /><input class="model-search" type="search" aria-label={t('model.search')} placeholder={t('model.search')} value={query()} onInput={(e) => setQuery(e.currentTarget.value)} /></span>;
  const shownModels = createMemo(() => models().filter((option) => {
    const vendor = option.choice.vendor;
    return vendor !== 'auto' && !unavailable(vendor) && (query().trim() ? matches(option) : vendor === group());
    // The smartest first, by one fixed effort, so choosing one never moves the rows; a model without a score keeps its place at the end.
  }).sort((a, b) => (scoreOf(b)?.iq ?? 0) - (scoreOf(a)?.iq ?? 0)));
  return <>
    <button ref={(el) => (trigger = el)} type="button" class="chip choose model-chip" data-tour="auto" disabled={props.disabled}
      aria-label={`${menuLabel()}: ${label()}${props.choice.vendor !== 'auto' && currentOption()?.version ? ` ${currentOption()!.version}` : ''}${autoModel() ? ` · ${autoModel()}` : ''}${pillEffort() ? ` · ${t('effort.label')}: ${t(`effort.${effort()}`)}` : ''}`}
      data-restore={props.conversation ? 'composer-model' : undefined}
      aria-keyshortcuts={props.conversation ? 'Control+M Meta+M' : undefined}
      aria-haspopup="dialog" aria-expanded={open()} aria-controls={open() ? id : undefined}
      onClick={() => open() ? close() : show()}
      onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } }}>
      <Show when={props.choice.vendor !== 'auto'} fallback={autoMark()}><span class={`mk ${props.choice.vendor}`} aria-hidden="true" /></Show>
      <span class="model-label">{label()}<Show when={props.choice.vendor !== 'auto' && currentOption()?.version}>{(version) => <> <span class="model-version">{version()}</span></>}</Show></span>
      <Show when={autoReply()}>{(reply) => <><span aria-hidden="true">·</span><VendorMark vendor={reply().vendor} /><span class="model-label model-effort">{autoModel()}</span></>}</Show>
      <Show when={pillEffort()}><span class="model-effort">· {t(`effort.${effort()}`)}</span></Show>
      <Icon name="down" small />
    </button>
    <Show when={later()}><span class="model-next" role="status">{t('model.nextReply')}</span></Show>
    <Show when={props.conversation?.gone}>{(model) => <span class="model-next" role="status">{t('model.gone', { model: prettyModel(model()) })}</span>}</Show>
    <Show when={open()}>
      <div ref={(el) => (panel = el)} id={id} popover="auto" class="model-menu" classList={{ 'conversation-model-menu': !!props.conversation }} role="dialog" aria-label={menuLabel()}
        onToggle={(e) => {
          if (e.target === panel && !panel.matches(':popover-open') && (e as ToggleEvent).newState === 'closed') setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); trigger.focus(); return; }
          if (props.conversation && !(e.target instanceof HTMLInputElement) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const [preferred, fallback] = e.key === 'ArrowLeft'
              ? ['.model-group[aria-pressed="true"]', '.model-group']
              : ['.model-content .model-option', '.model-search'];
            e.preventDefault();
            (e.currentTarget.querySelector<HTMLElement>(preferred) ?? e.currentTarget.querySelector<HTMLElement>(fallback))?.focus();
            return;
          }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || (e.target instanceof HTMLInputElement && !e.key.startsWith('Arrow'))) return;
          const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button, summary, input')].filter((item) => item.checkVisibility());
          const at = items.indexOf(document.activeElement as HTMLElement);
          const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          e.preventDefault(); items[next]?.focus();
        }}>
        <Show when={props.conversation} fallback={<>
          <For each={props.options.filter((option) => option.choice.vendor === 'auto')}>{row}</For>
          <Show when={models().length > 8}>{search()}</Show>
          <For each={groups()}>{(vendor) => {
            const options = () => models().filter((option) => option.choice.vendor === vendor && matches(option));
            const current = () => options().filter((option) => option.current !== false);
            const older = () => options().filter((option) => option.current === false);
            return <Show when={options().length}>
              <section role="group" aria-label={vendorName(vendor)}>
                <div class={`model-group vm ${vendor}`}><span class={`mk ${vendor}`} aria-hidden="true" />{vendorName(vendor)}</div>
                <For each={current()}>{row}</For>
                <Show when={older().length}>
                  <Show when={query().trim()} fallback={<details open={older().some(selected)} onToggle={() => position()}><summary>{t('model.older')}</summary><For each={older()}>{row}</For></details>}>
                    <For each={older()}>{row}</For>
                  </Show>
                </Show>
              </section>
            </Show>;
          }}</For>
          <Show when={query().trim() && !models().some(matches)}><p class="model-empty" role="status">{t('model.noMatches')}</p></Show>
          {effortControl()}
        </>}>
          <div class="model-vendors">
            <button type="button" class="model-group model-option" aria-pressed={group() === 'auto' && !query().trim()}
              onClick={() => { setQuery(''); setGroup('auto'); }}>
              {autoMark()}<span>{t('model.autoShort')}<small>{t('model.faberChooses')}</small></span>
            </button>
            {/* Accounts stay listed when missing, to be connected; a model on this PC shows once one is added in Settings. */}
            <For each={VENDORS.filter((vendor) => vendor !== 'local' || groups().includes('local'))}>{(vendor) => <button type="button" class={`model-group model-option ${vendor}`} aria-pressed={group() === vendor && !query().trim()}
              onClick={() => {
                if (unavailable(vendor)) {
                  trigger.focus();
                  props.conversation?.openAccounts(vendor);
                  close();
                } else { setQuery(''); setGroup(vendor); }
              }}>
              <VendorMark vendor={vendor} /><span>{vendorName(vendor)}<Show when={unavailable(vendor)}>{(status) => <small>{t(status())}</small>}</Show></span>
            </button>}</For>
          </div>
          <section class="model-content" aria-label={group() === 'auto' ? t('composer.model') : vendorName(group() as Vendor)}>
            <header><b>{t('model.conversation')}</b>{search()}</header>
            <Show when={group() === 'auto' && !query().trim()} fallback={<>
              <Show when={shownModels().some(scored)}><div class="model-bars model-bars-head" aria-hidden="true"><span>{t('model.bar.iq')}</span><span>{t('model.bar.speed')}</span><span>{t('model.bar.saving')}</span></div></Show>
              <For each={shownModels().filter((option) => query().trim() || option.current !== false)}>{row}</For>
              <Show when={shownModels().length === 0}><p class="model-empty" role="status">{query().trim() ? t('model.noMatches') : t('model.noneYet', { name: vendorName(group() as Vendor) })}</p></Show>
              <Show when={shownModels().some(scored)}><p class="model-sub">{t('model.source')}</p></Show>
              <Show when={!query().trim() && group() === props.choice.vendor}>{effortControl()}{instructionList()}</Show>
              <Show when={!query().trim() && shownModels().some((option) => option.current === false)}>
                <details open={shownModels().some((option) => option.current === false && selected(option))} onToggle={() => position()}>
                  <summary>{t('model.older')}<Icon name="right" small /></summary>
                  <For each={shownModels().filter((option) => option.current === false)}>{row}</For>
                </details>
              </Show>
            </>}>
              <Show when={autoReply()} fallback={<p class="model-auto-note">{t('model.autoBefore')}</p>}>
                {(reply) => <div class="model-auto-note">
                  <b><VendorMark vendor={reply().vendor} /> {autoModel()}</b>
                  <p>{reply().explanation}</p>
                </div>}
              </Show>
              <Show when={props.choice.vendor !== 'auto'}>
                <button type="button" class="model-option" onClick={() => pick({ label: t('model.autoShort'), choice: { vendor: 'auto' } })}>{t('model.useAuto')}</button>
              </Show>
            </Show>
          </section>
        </Show>
      </div>
    </Show>
  </>;
}
