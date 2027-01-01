import { createEffect, createMemo, createSignal, For, type JSX, Match, on, onCleanup, onMount, Show, Switch, untrack } from 'solid-js';
import { accessChoices, api, DEFAULT_EFFORT, type Effort, type Appearance, type LocalChoice, type Look, type ModelInfo, type PermissionMode, type Profile, type Project, type ReasoningSummary, type Settings as Saved, type Vendor, type VendorUsage, type ReplyStyle, type WebSearch } from './api.ts';
import { AccountsSection, ForgetLearned } from './Accounts.tsx';
import { AppearanceSection } from './Appearance.tsx';
import { Automatic } from './Automatic.tsx';
import { fitHint, Fold, Group, Opt, PickMenu, Segmented, Toggle } from './controls.tsx';
import { TerminalSection } from './TerminalSettings.tsx';
import { factory } from './draft.ts';
import { GlobalMemoryFold } from './GlobalMemory.tsx';
import { Icon } from './Glyphs.tsx';
import { LANGUAGES, t } from './i18n.ts';
import { openShortcuts } from './Shortcuts.tsx';
import { InstructionsSection } from './Instructions.tsx';
import { LocalModelsSection } from './LocalModels.tsx';
import { ModelMenu } from './ModelMenu.tsx';
import { availableChoice, effortsOf, modelOptions, vendorName } from './models.ts';
import { ProjectsSection } from './ProjectSettings.tsx';
import { VoiceSettings } from './VoiceSettings.tsx';
import { showPictureChanges, setShowPictureChanges } from './picture-diff.ts';
import { Recents } from './Recents.tsx';
import { findSettings, type SettingsRow } from './settings-index.ts';
import { GROUPS, type Section, SECTIONS } from './settings-sections.ts';
import { ReportProblem } from './ReportProblem.tsx';
import { testEdition } from './shell.ts';
import { FaberPlace } from './Place.tsx';
import { StorageLocation, StorageUse } from './StorageUse.tsx';
import type { Quotas } from './sidebar.ts';
import './settings.css';

// The line under "Check for updates" for each answer of the one look.
const LOOKUP = { busy: 'update.checking', none: 'set.updateNone', ready: 'set.updateReady', failed: 'error.update.checkFailed' } as const;

export type { Section };
/** Every section, as `show_panel` names them. */
export const SECTION_NAMES: readonly string[] = SECTIONS.map(([name]) => name);

/** What Settings keeps while the account cards are open: the section and the draft that is not applied yet. */
export interface Keep {
  section: Section;
  draft: Appearance;
}

const MORE = {
  ask: 'set.permissionsAskBody',
  acceptEdits: 'set.permissions.acceptEdits.more',
  plan: 'set.permissions.plan.more',
  auto: 'set.permissions.auto.more',
  dontAsk: 'set.permissionsDontAskBody',
} as const;
const RESTARTS = ['permissions', 'webSearch', 'reasoningSummary', 'replyStyle', 'replyStyleText', 'language', 'showAssumptions', 'userHooks'];
const WEB = [['off', 'set.webSearch.off'], ['cached', 'set.webSearch.cached'], ['live', 'set.webSearch.live']] as const;
const SUMMARY = [['default', 'set.default'], ['auto', 'set.summary.auto'], ['concise', 'set.summary.concise'], ['detailed', 'set.summary.detailed'], ['none', 'set.summary.none']] as const;
const REPLY_STYLE = [['default', 'set.replyStyle.default'], ['short', 'set.replyStyle.short'], ['explained', 'set.replyStyle.explained'], ['own', 'set.replyStyle.own']] as const;

interface Props {
  /** The look on the page. */
  look: Look;
  saved: Saved;
  /** The vendors that are connected. */
  vendors: Vendor[];
  models?: ModelInfo[];
  antigravityModels?: ModelInfo[];
  localModels?: LocalChoice[];
  quotas: Quotas;
  usage?: VendorUsage[];
  /** The projects Faber knows, each with its own settings. */
  projects?: Project[];
  /** Replies at work now: a new access choice reaches them only from their next reply. */
  running?: number;
  /** The time now in milliseconds, which the screen moves on every minute: an old reading stops counting. */
  now: number;
  /** The version of Faber, shown in About. */
  version?: string;
  /** The settings list is put away by the title bar's sidebar button. */
  navHidden?: boolean;
  /** The section Settings opens at. */
  start?: Section;
  /** The draft Settings had when it was left for the account cards. */
  kept?: Appearance;
  /** Resolves to false when the save was refused or failed. */
  saving?: boolean;
  onSave: (patch: Saved) => Promise<boolean>;
  chatFolder?: string;
  chatFolderLocked?: boolean;
  onChatFolder?: (scratch: boolean, path?: string) => Promise<void>;
  /** Shows an error the section could not handle itself, such as a recents list that could not be saved. */
  onError?: (error: unknown) => void;
  onClose: () => void;
  /** Opens the account cards; Settings comes back as it was, from `keep`. */
  onOpenSetup: (keep: Keep) => void;
  /** Closes Settings and plays the tutorial again on a new conversation. */
  onTour?: () => void;
  /** Closes Settings and opens one item of the Catalog. */
  onCatalogItem?: (id: string) => void;
}

/** A select for a setting that saves at once: it goes back to the saved value when the save is refused. */
function Select<T extends string>(props: { label: string; value: T; options: [T, string][]; onPick: (v: T) => Promise<boolean> | void }) {
  return (
    <select
      class="pill"
      aria-label={props.label}
      value={props.value}
      onChange={async (e) => {
        const list = e.currentTarget;
        if ((await props.onPick(list.value as T)) === false) list.value = props.value;
      }}
    >
      {/* A list drawn again (the language just changed) has to say itself which one is chosen: the select's own value did not change. */}
      <For each={props.options}>{([v, text]) => <option value={v} selected={v === props.value}>{text}</option>}</For>
    </select>
  );
}

// The section open when Settings was last closed, so it opens there again while Faber runs.
let lastSection: Section = 'general';
/** Back to the first section, for the screen checks that each start from a fresh Settings. */
export const forgetSection = (): void => { lastSection = 'general'; };

export function Settings(props: Props) {
  const defaultOptions = createMemo(() => modelOptions(props.vendors, props.models, props.antigravityModels, props.localModels));
  const defaultChoice = () => availableChoice(defaultOptions(), props.saved.defaultModel);
  // The effort a new conversation starts with is the one the default model's choice already carries; Auto picks its own.
  const defaultEfforts = () => {
    const choice = defaultChoice();
    return choice.vendor === 'auto' ? [] : effortsOf(defaultOptions().find((o) => o.choice.vendor === choice.vendor && o.choice.model === choice.model));
  };
  const [section, setSectionNow] = createSignal<Section>(props.start ?? lastSection);
  const setSection = (id: Section) => { if (id === section()) return; hookRequest++; setHookLines([]); lastSection = id; setSectionNow(id); };
  if (props.start) lastSection = props.start;
  // The look being worked on in Appearance. It is not on the page until "Use this look" has saved it.
  const [draft, setDraft] = createSignal<Appearance>(props.kept ?? props.saved.appearance ?? factory());
  const mode = () => props.saved.permissions ?? 'dontAsk';
  const [hookLines, setHookLines] = createSignal<string[]>([]);
  // "Check now" in Updates: what the one look found, shown as the row's line until the next press.
  const [lookup, setLookup] = createSignal<'busy' | 'none' | 'ready' | 'failed'>();
  const lookForUpdate = () => {
    setLookup('busy');
    api.updateCheck().then((status) => setLookup(status.phase === 'ready' ? 'ready' : 'none'), () => setLookup('failed'));
  };
  let hookRequest = 0;
  const hooksClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.id !== 'set-hooks-q') return;
    const request = ++hookRequest;
    setHookLines([]);
    if (target.getAttribute('aria-expanded') !== 'true') return;
    setHookLines([t('set.hooksLoading')]);
    void api.hookList().then((items) => {
      if (request !== hookRequest) return;
      setHookLines(items.length ? items.map((item) => item.unreadable
        ? t('set.hooksUnreadable', { file: item.file })
        : t('set.hooksLine', { event: item.event, command: item.command, length: item.length, file: item.file })) : [t('set.hooksEmpty')]);
    }).catch(() => { if (request === hookRequest) setHookLines([t('set.hooksFailed')]); });
  };
  onCleanup(() => { hookRequest++; setHookLines([]); });
  const title = () => t(SECTIONS.find(([id]) => id === section())![1]);
  const [query, setQuery] = createSignal('');
  const sectionName = (id: string) => t(SECTIONS.find(([name]) => name === id)![1]);
  // A row the page does not draw now is not offered: picking it would land on a page without it.
  const shownRow = (id: string) => {
    if (id === 'set-default-effort') return defaultEfforts().length > 1;
    if (id === 'set-folder') return !!props.onChatFolder;
    if (id === 'set-projects') return !!props.projects?.length;
    if (id === 'set-summary') return props.vendors.includes('codex');
    if (testEdition && ['set-autostart', 'set-update-check', 'set-previews'].includes(id)) return false;
    return id === 'set-autostart' || id === 'set-awake' ? isWindows() : true;
  };
  const found = createMemo(() => findSettings(query(), sectionName, shownRow));
  const searching = () => query().trim() !== '';
  // The count is announced when results appear or run out, not on every key: the text is read once per change of kind.
  const announced = createMemo(() => (!searching() ? '' : found().length ? 'some' : 'none'));
  const announcement = createMemo(() => {
    const kind = announced();
    return kind === 'some' ? t('set.search.count', { n: untrack(() => found().length) }) : kind === 'none' ? t('set.search.none') : '';
  });
  const openRow = ([id, , , to, fold]: SettingsRow) => {
    setQuery('');
    setSection(to as Section);
    // The section is drawn at once; a row that waits for data or sits in a closed fold is looked for on the next frames.
    let frames = 10;
    const focusRow = () => {
      const closed = fold && main?.querySelector<HTMLElement>(`#${fold}[aria-expanded="false"]`);
      if (closed) { closed.click(); return false; }
      const row = main?.querySelector<HTMLElement>(`[data-opt="${id}"], [data-fold="${id}"]`);
      if (!row) return false;
      row.scrollIntoView?.({ block: 'center' });
      // A row with no control of its own (a reading such as Contrast) takes the focus itself.
      const target = row.matches('button') ? row : row.querySelector<HTMLElement>('input, select, textarea, button:not(.st-q), [tabindex]') ?? row.querySelector<HTMLElement>('button') ?? row;
      if (target === row) row.tabIndex = -1;
      target.focus();
      return true;
    };
    const retry = () => {
      if (focusRow()) return;
      if (--frames > 0) requestAnimationFrame(retry);
      else { const title = main?.querySelector<HTMLElement>('.s-title'); if (title) { title.tabIndex = -1; title.focus(); } } // the row never came: the person lands on the section
    };
    queueMicrotask(retry);
  };
  const rowArrows = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const rows = [...(main?.querySelectorAll<HTMLElement>('.s-found-row') ?? [])];
    const at = rows.indexOf(e.currentTarget as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
    if (at < 0) main?.ownerDocument.querySelector<HTMLElement>('.s-search')?.focus();
    else rows[Math.min(at, rows.length - 1)]?.focus();
  };
  let back: HTMLButtonElement | undefined;
  onMount(() => {
    // Returning from account cards restores Manage accounts through the caller.
    if (props.kept) return;
    const previous = document.activeElement;
    back?.focus();
    onCleanup(() => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    });
  });
  let main: HTMLDivElement | undefined;
  const [canScrollDown, setCanScrollDown] = createSignal(false);
  const updateFade = () => {
    if (main) setCanScrollDown(main.scrollHeight - main.clientHeight - main.scrollTop > 1);
  };
  onMount(() => {
    const body = main!;
    const observer = new ResizeObserver(updateFade);
    observer.observe(body);
    const observeChildren = () => {
      observer.disconnect();
      observer.observe(body);
      for (const row of body.children) observer.observe(row);
      updateFade();
    };
    const changes = new MutationObserver(observeChildren);
    changes.observe(body, { childList: true });
    observeChildren();
    onCleanup(() => { changes.disconnect(); observer.disconnect(); });
  });
  // A section opens at its top, whatever the one before was scrolled to.
  createEffect(
    on(
      section,
      () => {
        if (main) main.scrollTop = 0;
        updateFade();
      },
      { defer: true },
    ),
  );
  const isWindows = () => navigator.userAgent.includes('Windows');
  // What a save of these does later: every idle conversation starts its next reply on a fresh CLI. Said once, until Settings closes.
  const [startsFresh, setStartsFresh] = createSignal(false);
  const save = async (patch: Saved) => {
    const done = await props.onSave(patch);
    if (done && RESTARTS.some((key) => key in patch)) setStartsFresh(true);
    return done;
  };
  let replyStyleDraft: string | undefined;
  onCleanup(() => {
    // Escape removes Settings without blurring the field, so its change event may never run.
    const words = replyStyleDraft?.trim();
    if (words !== undefined && words !== (props.saved.replyStyleText ?? '')) void save({ replyStyleText: words });
  });
  return (
    <div class="settings" data-screen="settings" data-surface="settings" onClick={hooksClick}>
      <nav class="s-nav nav" id="settings-nav" hidden={props.navHidden} aria-label={t('set.label')}>
        <button class="item s-back" ref={(el) => { back = el; fitHint(el); }} onClick={() => props.onClose()}>
          <Icon name="left" small />
          <span>{t('set.back')}</span>
          <kbd aria-hidden="true">{t('key.esc')}</kbd>
        </button>
        <div class="s-search-box">
        <Icon name="search" small />
        <input
          class="field s-search"
          type="search"
          autocomplete="off"
          spellcheck={false}
          aria-label={t('set.search')}
          placeholder={t('set.search.field')}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && found().length) { e.preventDefault(); main?.querySelector<HTMLElement>('.s-found-row')?.focus(); }
            // Escape clears a search first and leaves Settings only from an empty field.
            if (e.key === 'Escape' && query()) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
            else if (e.key === 'Enter' && found()[0]) { e.preventDefault(); openRow(found()[0]!); }
          }}
        />
        </div>
        <span class="sr-only" role="status" aria-live="polite">{announcement()}</span>
        <For each={GROUPS}>
          {([heading, items]) => (
            <div class="s-nav-group" role="group" aria-label={t(heading)}>
              <p>{t(heading)}</p>
              <For each={items as readonly (typeof SECTIONS)[number][]}>
                {([id, key, icon]) => (
                  <>
                    <button class="item" aria-current={id === section()} onClick={() => { setQuery(''); setSection(id); }}>
                      <Icon name={icon} small />
                      <span>{t(key)}</span>
                    </button>
                    {/* Shortcuts is a list over the page, not a section: its entry opens what the old General row opened. */}
                    <Show when={id === 'notifications'}>
                      <button class="item" onClick={openShortcuts}>
                        <Icon name="keyboard" small />
                        <span>{t('set.nav.shortcuts')}</span>
                      </button>
                    </Show>
                  </>
                )}
              </For>
            </div>
          )}
        </For>
        <Show when={props.saving}><p class="s-version" role="status">{t('feedback.saving')}</p></Show>
      </nav>
      <div class="s-main" classList={{ wide: section() === 'appearance' && !searching(), 'can-scroll-down': canScrollDown() }} onScroll={updateFade} ref={(el) => { main = el; }}>
        <Show when={searching()}>
          <h1 class="display s-title">{t('set.search.results')}</h1>
          <Show when={found().length} fallback={<p class="st-hint">{t('set.search.none')}</p>}>
            <ul class="s-found" aria-label={t('set.search.results')}>
              <For each={found()}>
                {(row) => (
                  <li>
                    <button type="button" class="s-found-row" onClick={() => openRow(row)} onKeyDown={rowArrows}>
                      <span class="st-name">{t(row[1])}</span>
                      <Show when={row[2]}><span class="st-hint">{t(row[2]!)}</span></Show>
                      <span class="st-hint">{sectionName(row[3])}</span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Show>
        <Show when={!searching()}>
        {/* These two have pages of their own inside, so each draws its title. */}
        <Show when={section() !== 'local' && section() !== 'instructions'}><h1 class="display s-title">{title()}</h1></Show>
        <Switch>
          <Match when={section() === 'general'}>
            <Group title={t('set.group.you')}>
              <Opt id="set-language" label={t('set.language')} more={t('set.languageHint')}>
                {/* An empty value means "follow the system"; names are shown in their own language. */}
                <Select
                  label={t('set.language')}
                  value={props.saved.language ?? ''}
                  options={[['', t('set.languageSystem')], ...LANGUAGES.map((l): [string, string] => [l.code, l.name])]}
                  onPick={(language) => save({ language })}
                />
              </Opt>
              <Opt id="set-name" label={t('set.name')} more={t('set.nameHint')}>
                {/* Saved when the field is left or Enter is pressed; the engine keeps it trimmed, and empty clears it. */}
                <input
                  class="field"
                  type="text"
                  maxLength={40}
                  autocomplete="off"
                  aria-labelledby="set-name-name"
                  value={props.saved.userName ?? ''}
                  onChange={async (e) => {
                    const field = e.currentTarget;
                    if (field.value !== (props.saved.userName ?? '') && !(await save({ userName: field.value }))) field.value = props.saved.userName ?? '';
                  }}
                />
              </Opt>
              {/* The first run's question (board F01): what opens by itself beside the chat. The row says the profile in use. */}
              <Opt id="set-profile" label={t('set.profile')} hint={t(`first.profile.${props.saved.profile ?? 'chat'}`)} more={t('set.profileHint')}>
                <PickMenu
                  id="set-profile-pick"
                  label={t('set.profile')}
                  face={t('set.profileChange')}
                  value={props.saved.profile ?? 'chat'}
                  options={(['chat', 'browser', 'tools'] as const).map((p): [Profile, string, string] => [p, t(`first.profile.${p}`), t(`first.profile.${p}.line`)])}
                  onPick={(profile) => save({ profile })}
                />
              </Opt>
            </Group>
            <Group title={t('set.group.startup')}>
              <Show when={isWindows()}>
                {/* The start with Windows and the updates are the installed Faber's alone. */}
                <Show when={!testEdition}>
                  <Toggle id="set-autostart" label={t('set.autostart')} checked={props.saved.autostart === true} onChange={(on) => save({ autostart: on })} />
                </Show>
                <Toggle id="set-awake" label={t('set.keepAwake')} checked={props.saved.keepAwake === true} onChange={(on) => save({ keepAwake: on })} />
              </Show>
              <Toggle id="set-resume-interrupted" label={t('set.resumeInterrupted')} hint={t('set.resumeInterruptedHint')} more={t('set.resumeInterruptedMore')} checked={props.saved.resumeInterrupted === true} onChange={(on) => save({ resumeInterrupted: on })} />
            </Group>
            <Group title={t('set.group.upkeep')}>
              <Show when={!testEdition} fallback={<Opt id="set-test-edition" label={t('window.testEdition')} hint={t('window.testEditionHint')} />}>
                <Opt id="set-update-check" label={t('set.updateCheck')} hint={lookup() ? t(LOOKUP[lookup()!]) : undefined}>
                  <button type="button" class="btn" disabled={lookup() === 'busy'} onClick={lookForUpdate}>
                    {t('set.updateCheckNow')}
                  </button>
                </Opt>
                <Toggle id="set-previews" label={t('set.previews')} hint={t('set.previewsHint')} more={t('set.previewsMore')} checked={props.saved.previews === true} onChange={(on) => save({ previews: on })} />
              </Show>
            </Group>
            <Group title={t('set.group.storage')}>
              <FaberPlace>{(movable) => <StorageLocation only={movable()} />}</FaberPlace>
            </Group>
          </Match>
          {/* About is not on the boards: it keeps what General had beyond them (the version, the tutorial, a report, the space used). */}
          <Match when={section() === 'about'}>
            <Group title={props.version ? t('notes.version', { version: props.version }) : t('brand.name')}>
              <Show when={props.onTour}>
                <Opt id="set-tour" label={t('set.tour')}>
                  <button type="button" class="btn" onClick={() => props.onTour?.()}>
                    {t('set.tourAgain')}
                  </button>
                </Opt>
              </Show>
              {/* The first run's question, here to change (the owner, 2026-10-18): no answer counts as a beginner. */}
              <Opt id="set-xp" label={t('first.xp.title')} hint={t('set.xpHint')}>
                <Segmented
                  bare
                  id="set-xp-pick"
                  label={t('first.xp.title')}
                  value={props.saved.experience ?? 'beginner'}
                  options={[
                    ['beginner', t('first.xp.beginner')],
                    ['experienced', t('first.xp.experienced')],
                  ]}
                  onPick={(experience) => save({ experience })}
                />
              </Opt>
              <Opt id="set-report" label={t('report.action')} hint={t('report.hint')}><ReportProblem /></Opt>
              {/* The data folder holds both areas (Chat conversations too); closed, it measures nothing. */}
              <Fold id="set-storage" title={t('set.storage')} hint={t('set.storage.line')}>
                <StorageUse projects={props.projects ?? []} />
              </Fold>
            </Group>
          </Match>
          <Match when={section() === 'appearance'}>
            <AppearanceSection look={props.look} saved={props.saved.appearance} draft={draft} setDraft={setDraft} onUse={(appearance) => save({ appearance })} />
          </Match>
          <Match when={section() === 'access'}>
            <Group>
              <Opt id="set-permissions" label={t('set.permissions')} hint={t(`set.permissions.${mode()}.line`)} more={[...t(MORE[mode()]).split('\n'), t('set.enforcement.note'), ...(mode() === 'dontAsk' ? [t('set.enforcement.full')] : [t('set.enforcement.claude'), t('set.enforcement.codex')]), ...(mode() === 'auto' ? [t('set.enforcement.fallback')] : [])]}>
                <PickMenu
                  id="set-permissions-pick"
                  label={t('set.permissions')}
                  value={mode()}
                  options={accessChoices(mode()).map((m): [PermissionMode, string, string] => [m, t(`access.level.${m}`), t(`set.permissions.${m}.line`)])}
                  onPick={(permissions) => save({ permissions })}
                />
              </Opt>
              <Show when={props.running}><p class="hint st-note st-later">{t('access.laterWhenRunning')}</p></Show>
              {/* In Full access the person's hooks always run (the CLI's own way), so the switch shows that and cannot change it. */}
              <Toggle id="set-hooks" label={t('set.hooksBody')} hint={t(mode() === 'dontAsk' ? 'set.hooksLocked' : 'set.hooksHint')} more={[t('set.hooksMore'), t('set.hooksScope'), ...hookLines()]} checked={mode() === 'dontAsk' || props.saved.userHooks === true} disabled={mode() === 'dontAsk'} onChange={(on) => save({ userHooks: on })} />
              {/* Guardrail 3: when the agent changes Faber itself it asks; this skips that card and nothing else (never sending, publishing, paying or deleting). */}
              <Toggle id="set-trust" label={t('set.faberTrust')} hint={t('set.faberTrustHint')} more={t('set.faberTrustMore')} checked={props.saved.faberTrust === true} onChange={(on) => save({ faberTrust: on })} />
            </Group>
          </Match>
          <Match when={section() === 'automatic'}>
            <Automatic vendors={props.vendors} off={props.saved.automationsOff} onChange={(automationsOff) => save({ automationsOff })} />
          </Match>
          <Match when={section() === 'notifications'}>
            <Group>
              <Toggle id="set-notify" label={t('set.notifyMe')} hint={t('set.notifyHint')} checked={props.saved.notifications === true} onChange={(on) => save({ notifications: on })} />
              <Toggle id="set-sound" label={t('set.playSound')} hint={t('set.soundLine')} more={t('set.soundHint')} checked={props.saved.notificationSound === true} onChange={(on) => save({ notificationSound: on })} />
            </Group>
          </Match>
          <Match when={section() === 'terminal'}>
            <TerminalSection saved={props.saved} windows={isWindows()} onSave={save} />
          </Match>
          <Match when={section() === 'browser'}>
            <Group title={t('set.advanced')}>
              <ExtensionSettings saved={props.saved} onSave={save} onError={props.onError} />
            </Group>
            <Group title={t('set.group.security')}>
              <BlockedSites saved={props.saved} onSave={save} onError={props.onError} />
            </Group>
          </Match>
          <Match when={section() === 'accounts'}>
            <AccountsSection vendors={props.vendors} quotas={props.quotas} usage={props.usage} now={props.now} onManage={() => props.onOpenSetup({ section: section(), draft: draft() })} />
            <Group title={t('set.group.newChats')}>
              <Opt id="set-default-model" label={t('set.defaultModel')} hint={t('set.defaultModelHint')}>
                <ModelMenu
                  options={defaultOptions()}
                  choice={defaultChoice()}
                  modelOnlyLabel={t('set.defaultModel')}
                  onChoice={(defaultModel) => void save({ defaultModel })}
                />
              </Opt>
              <Show when={defaultEfforts().length > 1}>
                <Opt id="set-default-effort" label={t('set.defaultEffort')} hint={t('set.defaultEffortHint')}>
                  <Select
                    label={t('set.defaultEffort')}
                    value={defaultChoice().effort ?? DEFAULT_EFFORT}
                    options={defaultEfforts().map((level): [Effort, string] => [level, t(`effort.${level}`)])}
                    onPick={(effort) => save({ defaultModel: { ...defaultChoice(), effort } })}
                  />
                </Opt>
              </Show>
            </Group>
            <ForgetLearned />
            <Group title={t('set.advanced')}>
              <Toggle id="set-stronger" label={t('set.strongerWhenStuck')} hint={t('set.strongerWhenStuckHint')} more={t('set.strongerWhenStuckMore')} checked={props.saved.strongerWhenStuck === true} onChange={(on) => save({ strongerWhenStuck: on })} />
              <Show when={props.vendors.includes('codex')}>
                <Fold id="set-codex" title={vendorName('codex')} hint={t('set.codexExtras.line')}>
                  <p class="hint st-note">{t('set.codexExtras.more')}</p>
                  <Opt id="set-summary" label={t('set.summary')}>
                    <Select
                      label={t('set.summary')}
                      value={(props.saved.reasoningSummary ?? 'default') as ReasoningSummary}
                      options={SUMMARY.map(([v, key]): [ReasoningSummary, string] => [v, t(key)])}
                      onPick={(reasoningSummary) => save({ reasoningSummary })}
                    />
                  </Opt>
                </Fold>
              </Show>
            </Group>
            <Group title={t('set.group.replies')}>
              <Opt id="set-reply-style" label={t('set.replyStyle')} hint={t('set.replyStyle.line')} more={t('set.replyStyle.more')}>
                <Select
                  label={t('set.replyStyle')}
                  value={props.saved.replyStyle ?? 'short'}
                  options={REPLY_STYLE.map(([v, key]): [ReplyStyle, string] => [v, t(key)])}
                  onPick={(replyStyle) => save({ replyStyle })}
                />
              </Opt>
              <Show when={props.saved.replyStyle === 'own'}>
                <div class="st-extra">
                  <textarea
                    class="field"
                    rows={3}
                    maxLength={400}
                    aria-labelledby="set-reply-style-name"
                    aria-describedby="set-reply-style-hint"
                    placeholder={t('set.replyStyle.words')}
                    value={props.saved.replyStyleText ?? ''}
                    onInput={(e) => { replyStyleDraft = e.currentTarget.value; }}
                    onChange={async (e) => {
                      const field = e.currentTarget;
                      replyStyleDraft = undefined;
                      if (!(await save({ replyStyleText: field.value.trim() }))) field.value = props.saved.replyStyleText ?? '';
                    }}
                  />
                </div>
              </Show>
              <Opt id="set-web" label={t('set.webSearch')} hint={t('set.webSearch.line')} more={t('set.webSearch.more')}>
                <Segmented
                  bare
                  id="set-web-pick"
                  label={t('set.webSearch')}
                  value={props.saved.webSearch ?? 'live'}
                  options={WEB.filter(([v]) => v !== 'cached' || props.vendors.includes('codex')).map(([v, key]): [WebSearch, string] => [v, t(key)])}
                  onPick={(webSearch) => save({ webSearch })}
                />
              </Opt>
              <GlobalMemoryFold />
            </Group>
          </Match>
          <Match when={section() === 'projects'}>
            <ProjectsSection projects={props.projects ?? []} starts={{ options: defaultOptions(), choice: defaultChoice(), access: mode() }} review={<Group title={t('set.group.review')}><Toggle id="set-picture-changes" label={t('beforeAfter.showChanges')} checked={showPictureChanges()} onChange={setShowPictureChanges} /></Group>} />
            <Show when={props.onChatFolder}>
              <Group title={t('set.group.ai')}><ChatFolder {...props} /></Group>
            </Show>
          </Match>
          <Match when={section() === 'local'}><LocalModelsSection locals={props.localModels} onInstructions={() => setSection('instructions')} /></Match>
          <Match when={section() === 'instructions'}><InstructionsSection options={defaultOptions()} locals={props.localModels} /></Match>
          <Match when={section() === 'voice'}>
            <VoiceSettings saved={props.saved} onSave={save} onError={props.onError} />
          </Match>
          <Match when={section() === 'privacy'}>
            {/* The key (task 303): off by default and only the person's (PERSON_SETTINGS). Once on, the permission mode still decides. */}
            <Group title={t('set.group.otherWindows')}>
              <Toggle id="set-other-windows" label={t('set.otherWindows')} hint={t('set.otherWindowsHint')} more={t('set.otherWindowsMore')} checked={props.saved.seeOtherWindows === true} onChange={(on) => save({ seeOtherWindows: on })} />
              <Show when={props.saved.seeOtherWindows === true}><ComputerMissing onOpen={props.onCatalogItem} /></Show>
              <OutOfReach saved={props.saved} onSave={save} onError={props.onError} />
            </Group>
            <div class="st-card">
              <ul class="facts">
                <For each={['telemetry', 'history', 'logins'] as const}>
                  {(id) => (
                    <li>
                      <Icon name="check" />
                      {t(`set.privacy.${id}`)}
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Match>
        </Switch>
        </Show>
        <Show when={startsFresh()}><p class="hint st-note st-later" role="status">{t('set.startsFresh')}</p></Show>
      </div>
    </div>
  );
}

/** The key alone does nothing: the eyes and hands are the Catalog's computer control. While it is not installed the key says
 * so and leads there. The list is read once, only while this line can be needed; a failed reading says nothing. */
function ComputerMissing(props: { onOpen?: (id: string) => void }) {
  const [missing, setMissing] = createSignal(false);
  onMount(() => void api.toolsList().then((rows) => setMissing(rows.some((row) => row.id === 'computer-control' && !row.installed))).catch(() => {}));
  return (
    <Show when={missing()}>
      <div class="st-extra" data-computer-missing>
        <p class="st-hint">{t('set.otherWindowsMissing')}</p>
        <button type="button" class="btn" onClick={() => props.onOpen?.('computer-control')}>{t('set.otherWindowsOpen')}</button>
      </div>
    </Show>
  );
}

/** Extension developer mode (R577, R616): off by default; while on, Faber's browser opens in its own on-disk profile. The
 * profile's folder stays when the mode goes off, until the person deletes it here with a second click. */
function ExtensionSettings(props: Pick<Props, 'saved' | 'onSave' | 'onError'>) {
  const on = () => props.saved.extensionDevMode === true;
  const [sure, setSure] = createSignal(false);
  const [deleted, setDeleted] = createSignal(false);
  const remove = async () => {
    if (!sure()) return setSure(true);
    setSure(false);
    try {
      await api.siteExtensionProfileDelete();
      setDeleted(true);
    } catch (error) { props.onError?.(error); }
  };
  return <>
    <Toggle id="set-extension-dev" label={t('set.extensionDevMode')} hint={t('set.extensionDevModeHint')} more={t('set.extensionDevModeMore')} checked={on()} onChange={(next) => (setDeleted(false), props.onSave({ extensionDevMode: next }))} />
    <Toggle id="set-extension-reload" label={t('set.extensionReload')} hint={t('set.extensionReloadHint')} checked={props.saved.extensionReload !== false} disabled={!on()} onChange={(next) => props.onSave({ extensionReload: next })} />
    <Opt id="set-extension-profile" label={t('set.extensionProfileDelete')} hint={deleted() ? t('set.extensionProfileDeleted') : t('set.extensionProfileDeleteHint')}>
      <button class="btn danger" disabled={on()} onClick={() => void remove()} onBlur={() => setSure(false)}>
        {sure() ? t('set.extensionProfileDeleteConfirm') : t('set.extensionProfileDelete')}
      </button>
    </Opt>
  </>;
}

function BlockedSites(props: Pick<Props, 'saved' | 'onSave' | 'onError'>) {
  const [host, setHost] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  let field: HTMLInputElement | undefined;
  const hosts = () => props.saved.blockedHosts ?? [];
  const save = async (next: string[], added = false) => {
    if (saving()) return;
    const focused = document.activeElement;
    setSaving(true);
    let saved = false;
    try {
      saved = await props.onSave({ blockedHosts: next });
      if (saved && added) setHost('');
    } catch (error) { props.onError?.(error); }
    finally { setSaving(false); }
    if (saved) field?.focus();
    else if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
  };
  return <>
    <Opt id="set-blocked-hosts" label={t('set.blockedHosts')} hint={t('set.blockedHostsHint')} more={t('set.blockedHostsMore')} htmlFor="blocked-host">
      <form class="blocked-host-add" onSubmit={(event) => { event.preventDefault(); if (host().trim() && hosts().length < 50) void save([...hosts(), host().trim()], true); }}>
        <input ref={(el) => { field = el; }} id="blocked-host" class="field" placeholder={t('set.blockedHostsPlaceholder')} value={host()} maxLength={253} disabled={saving() || hosts().length >= 50} autoCapitalize="none" spellcheck={false} onInput={(event) => setHost(event.currentTarget.value)} />
        <button type="submit" class="btn" disabled={saving() || !host().trim() || hosts().length >= 50}>{t('set.blockedHostsAdd')}</button>
      </form>
    </Opt>
    <Show when={hosts().length}>
      <ul class="st-extra blocked-hosts" aria-labelledby="set-blocked-hosts-name">
        <For each={hosts()}>{(entry) => <li>
          <span>{entry}</span>
          <button class="btn ghost" disabled={saving()} aria-label={t('set.blockedHostsRemove', { host: entry })} onClick={() => void save(hosts().filter((host) => host !== entry))}>{t('set.blockedHostsRemoveButton')}</button>
        </li>}</For>
      </ul>
    </Show>
  </>;
}

/** The programs the AI never sees, edited like Blocked sites. The engine keeps each entry's file name in lower case. */
function OutOfReach(props: Pick<Props, 'saved' | 'onSave' | 'onError'>) {
  const [name, setName] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  let field: HTMLInputElement | undefined;
  const programs = () => props.saved.programsOutOfReach ?? [];
  const full = () => programs().length >= 100;
  const save = async (next: string[], added = false) => {
    if (saving()) return;
    const focused = document.activeElement;
    setSaving(true);
    let saved = false;
    try {
      saved = await props.onSave({ programsOutOfReach: next });
      if (saved && added) setName('');
    } catch (error) { props.onError?.(error); }
    finally { setSaving(false); }
    if (saved) field?.focus();
    else if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
  };
  return <>
    <Opt id="set-out-of-reach" label={t('set.outOfReach')} hint={t('set.outOfReachHint')} more={t('set.outOfReachMore')} htmlFor="out-of-reach">
      <form class="blocked-host-add" onSubmit={(event) => { event.preventDefault(); if (name().trim() && !full()) void save([...programs(), name().trim()], true); }}>
        <input ref={(el) => { field = el; }} id="out-of-reach" class="field" value={name()} maxLength={1024} disabled={saving() || full()} autoCapitalize="none" spellcheck={false} onInput={(event) => setName(event.currentTarget.value)} />
        <button type="submit" class="btn" disabled={saving() || !name().trim() || full()}>{t('set.outOfReachAdd')}</button>
      </form>
    </Opt>
    <Show when={programs().length} fallback={<p class="st-extra st-hint out-of-reach-empty">{t('set.outOfReachEmpty')}</p>}>
      <ul class="st-extra blocked-hosts out-of-reach" aria-labelledby="set-out-of-reach-name">
        <For each={programs()}>{(entry) => <li>
          <span>{entry}</span>
          <button class="btn ghost" disabled={saving()} aria-label={t('set.outOfReachRemove', { name: entry })} onClick={() => void save(programs().filter((program) => program !== entry))}>{t('set.outOfReachRemoveButton')}</button>
        </li>}</For>
      </ul>
    </Show>
  </>;
}

/** The folder a Chat works in. It is a row only where its control exists: Settings opened from Chat, as the choice acts on the
 * open conversation while it has no message. */
function ChatFolder(props: Pick<Props, 'chatFolder' | 'chatFolderLocked' | 'onChatFolder' | 'onError'>): JSX.Element {
  return (
    <>
      <Opt id="set-folder" label={t('set.chatFolder')} hint={props.chatFolderLocked ? t('error.chatFolderLocked') : t('set.chatFolderHint')} more={t('set.chatFolderMore')}>
        <span class="st-val" title={props.chatFolder}>
          {props.chatFolder ?? t('set.privateFolder')}
        </span>
        <button class="btn" disabled={props.chatFolderLocked} onClick={() => void props.onChatFolder?.(false)}>
          {t('set.chooseFolder')}
        </button>
        <Show when={props.chatFolder}>
          <button class="btn" disabled={props.chatFolderLocked} onClick={() => void props.onChatFolder?.(true)}>
            {t('set.privateFolder')}
          </button>
        </Show>
      </Opt>
      <div class="st-extra">
        <Recents mode="chat" disabled={props.chatFolderLocked} onPick={(path) => void props.onChatFolder?.(false, path)} onError={(error) => props.onError?.(error)} />
      </div>
    </>
  );
}
