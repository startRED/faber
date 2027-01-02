import { AgentAskCard } from './Ask.tsx';
import { ChatGroup } from './ChatGroup.tsx';
import { batch, createComputed, createEffect, createMemo, createResource, createSignal, For, Match, on, onCleanup, onMount, Show, Switch, untrack } from 'solid-js';
import { Ambient } from './Ambient.tsx';
import { Hole } from './Hole.tsx';
import {
  api,
  errorText,
  failureOf,
  type Unsaved,
  type AppState,
  type Choice,
  type ChatGroup as Group,
  type CliSession,
  type AppEvent,
  type ContextFill,
  type BackgroundCommand,
  type Conversation,
  type Plan,
  type Project,
  type RunningItem,
  type PermissionMode,
  type Settings as Saved,
  type ChangeList,
  type Summary,
  type UpdateStatus,
  type Vendor,
  type Versions,
  stricterPick,
  STOPS,
} from './api.ts';
import { appliedLook, inOrder, refreshed, saveAndApply, watchSystem, windowHidden } from './appearance.ts';
import { useClock } from './clock.ts';
import { tickWhile } from './foot.ts';
import { Composer, keepRefusedDraft, type Draft } from './Composer.tsx';
import { attachmentDiscardVersion, dirtyCount, forgetDraft, queuedDrafts, recoverQueuedDraft, retryDraftRemovals } from './unsent.ts';
import { ContextMeter } from './Context.tsx';
import { LocalMeter } from './LocalUse.tsx';
import { heardParts } from './context.ts';
import { Empty } from './Empty.tsx';
import { Find } from './Find.tsx';
import { FirstReceipt, FirstStart, StorageQuestion } from './FirstRun.tsx';
import { keepFocusIn } from './focus.ts';
import { Icon } from './Glyphs.tsx';
import { failureText, lang, t, templates, useLanguage } from './i18n.ts';
import { terminalIsOpen } from './terminal-state.ts';
import { keysOf, pressed, pressedAny, SHORTCUTS } from './keys.ts';
import { createFileDrop } from './drop.ts';
import { Grip } from './Grip.tsx';
import { createWindowWidth, dockable, fit, isWide, type Kind, limitsOf, paneUsual, savedWidths, SIDE, STAGE_ROOMY, widthClass } from './layout.ts';
import { Mark } from './Mark.tsx';
import { isFirstInstall, newestId, NOTES, type Note, whatsNew } from './notes.ts';
import { heardLocalDownload, localStatus, setLocalStatus } from './local-model.ts';
import { autoDecision, availableChoice, modelOptions, noteAntigravity, noteLocal, noteProfiles, prettyModel, vendorName } from './models.ts';
import { animateDetails, animateList, keepForExit, leaveColumn, sentMessage, swapping, watchMotion } from './motion.ts';
import { Palette } from './Palette.tsx';
import { Shortcuts, shortcutsOpen } from './Shortcuts.tsx';
import { Projects } from './Projects.tsx';
import { forgetProject } from './projects.ts';
import { createOpening, upsert, whole } from './opening.ts';
import { attempt, onRefused } from './refused.ts';
import { Running } from './Running.tsx';
import { openedDetails, showDetails } from './Details.tsx';
import { openedMap, showMap } from './ProjectMap.tsx';
import { agentWide, dropHelperTarget, helperTarget, openedAgent, showAgent, startMessage, toggleAgentWide } from './AgentChat.tsx';
import { openedVisual, showVisual } from './VisualAnswer.tsx';
import { foldViews } from './view-places.ts';
import { announcedApp, openedSite, showSite, siteWide, sitesOf, toggleSiteWide } from './Site.tsx';
import { setExtensionMode } from './Extensions.tsx';
import { openedFile, showFile } from './fileref.ts';
import { RequestWork, type RequestWorkView } from './RequestWork.tsx';
import { answered, btw, heardAsides, openedAside, showAside } from './QuickQuestion.tsx';
import { agentSteps, helperNumbers, helpersAtWork } from './worklog.ts';
import { createAutoOpen, doneCards, isWaiting, needsYouSet, openPlace, paneMayOpen, type Place, placeOfRunning, shownRunning, stopOffered, store, waitingKeys } from './running.ts';
import { type Keep, type Section, SECTION_NAMES, Settings } from './Settings.tsx';
import { Setup } from './Setup.tsx';
import { type ComposerAccounts, firstPatch, setupPatch, shouldOpenSetup } from './setup.ts';
import { Catalog, showInCatalog } from './Catalog.tsx';
import { setCatalogOpener } from './ToolsLine.tsx';
import { openFolded, Sidebar, SIDEBAR_SEARCH } from './Sidebar.tsx';
import { keepRows, neighbour, seedQuotas, withQuota } from './sidebar.ts';
import { createVisuals } from './visuals.ts';
import { followStops, stopping, stopRun } from './stopping.ts';
import { archived as archivedPatch, echoed, keptGoing, optimistic, overEcho, settled, projectPaused, withoutConversation, withoutProject } from './optimistic.ts';
import { ToEnd } from './Floating.tsx';
import { followTail, readingPoint, readingWindow, restoreReading, savedReading, type Reading } from './reading.ts';
import { Thread } from './Thread.tsx';
import { pauseReplyMedia } from './Media.tsx';
import { tutorialDue } from './tour.ts';
import { Tutorial } from './Tutorial.tsx';
import { Welcome } from './Welcome.tsx';
import { CrashNote, MissingFolder } from './RecoveryNotes.tsx';
import { ProjectRulesCard } from './ProjectRulesCard.tsx';
import { ProjectGoals } from './ProjectGoals.tsx';
import { ProjectMemory } from './ProjectMemory.tsx';
import { WhatsNew } from './WhatsNew.tsx';
import { mac, WindowControls } from './WindowControls.tsx';
import { testEdition } from './shell.ts';
import { keepGoingWarning, mayGoTo } from './keep-going.ts';
import { KeepGoingNote } from './KeepGoingNote.tsx';
import { composerAt } from './box.ts';
import { recall, remember } from './local.ts';
import { SideChat } from './SideChat.tsx';
import { createSides } from './sides.ts';

// A long conversation opens its latest page and keeps older pages only when requested.
const PAGE = 40;
/** The most messages the thread keeps drawn. Paging past it lets go of the far end, so reading a long conversation from its
 * first message stays as light as reading its last ones (R125): a thousand drawn messages took the window past 850 MB. */
const KEEP = 3 * PAGE;
/** How long a pointer rests on the left edge before the stepped-aside sidebar floats over the stage, and how long it stays after the pointer leaves. */
const PEEK_DWELL = 100;
const PEEK_GRACE = 300;
/** The longest a streaming turn's edits wait before Changes reads the list again. */
const CHANGES_EVERY = 3000;
// Faber's browser is a pane of the window only on Windows (R161 step 7).
const isWindows = navigator.userAgent.includes('Windows');
const TYPING = 'textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file]), [contenteditable]';

/** `initial` is the state the page started from; `main.tsx` has already applied its look and handed the running list to
 * the store. */
export function App(props: { initial: AppState; update?: UpdateStatus; inbox: { take: (listener: ((event: AppEvent) => void) | undefined) => void } }) {
  watchMotion();
  const saved = recall<Place | undefined>('faber.place', undefined);
  useLanguage(props.initial.settings.language);
  const [state, setState] = createSignal<AppState>(props.initial);
  tickWhile(() => state().conversations.some((c) => c.waitingOn !== undefined && !c.waitingOn.problem) || state().running.items.some((i) => i.background));
  // The area, the project and the conversation the user is in, changed together so no screen ever shows a conversation
  // with another conversation's project.
  const [place, setPlace] = createSignal<Place>({ area: saved?.area ?? 'chat', projectId: saved?.projectId, groupId: saved?.groupId });
  const [current, setCurrent] = createSignal<Conversation>();
  const [temporary, setTemporary] = createSignal(false);
  const [agentAsks, setAgentAsks] = createSignal<import('./api.ts').AgentAsk[]>([]);
  let asksRevision = 0;
  let asksTimer: ReturnType<typeof setTimeout> | undefined;
  const firstSeen = new Map<string, number>();
  const receiveAsks = (list: import('./api.ts').AgentAsk[]) => {
    const now = Date.now();
    const ids = new Set(list.map((ask) => ask.id));
    for (const id of firstSeen.keys()) if (!ids.has(id)) firstSeen.delete(id);
    for (const ask of list) if (!firstSeen.has(ask.id)) firstSeen.set(ask.id, now);
    setAgentAsks(list);
    clearTimeout(asksTimer);
    if (list.length) {
      const due = Math.min(...list.map((ask) => firstSeen.get(ask.id)! + 601_000));
      asksTimer = setTimeout(() => {
        const revision = asksRevision;
        void api.asks().then((pending) => {
          if (revision === asksRevision) {
            firstSeen.clear();
            receiveAsks(pending);
          }
        }).catch(() => {});
      }, Math.max(0, due - now));
    }
  };
  onCleanup(() => clearTimeout(asksTimer));
  const removeAgentAsk = (id: string) => receiveAsks(agentAsks().filter((ask) => ask.id !== id));
  const visualAnswers = createVisuals(current);
  // The last context each conversation reported. A first message's report can come while its conversation is still
  // opening, before it is current; kept here, the meter shows it once it is.
  const [heardContext, setHeardContext] = createSignal<Record<string, ContextFill | undefined>>({});
  const contextOf = (c: Conversation) => (c.id in heardContext() ? heardContext()[c.id] : c.context);
  /** Before the CLI counted anything, a conversation that used tools still says which. */
  const metered = () => {
    const open = current();
    return !!open && open.id === place().id && (!!contextOf(open) || open.messages.some((m) => m.tools?.length));
  };
  const [searchIndex, setSearchIndex] = createSignal<number>();
  // The messages of the open conversation that have other versions (parity T7), asked when it opens.
  const [versions, setVersions] = createSignal<Versions[]>([]);
  // Only the newest ask's answer is kept; a step through the versions gives focus back to the arrows it came from.
  let versionsAsk = 0;
  let versionFocus: { index: number; by: number } | undefined;
  const askVersions = (id: string) => {
    const ask = ++versionsAsk;
    void api
      .versions(id)
      .then((list) => {
        if (ask !== versionsAsk || place().id !== id) return;
        setVersions(list);
        const want = versionFocus;
        versionFocus = undefined;
        if (want)
          requestAnimationFrame(() => {
            const arrows = [...(thread?.querySelectorAll<HTMLButtonElement>(`[data-message-index="${want.index}"] .versions button`) ?? [])];
            const same = arrows[want.by < 0 ? 0 : 1];
            (same && !same.disabled ? same : arrows.find((b) => !b.disabled))?.focus({ preventScroll: true });
          });
      })
      .catch(() => {});
  };
  let searchFrame: number | undefined;
  let searchMark: HTMLElement | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  const clearSearch = () => {
    if (searchFrame !== undefined) cancelAnimationFrame(searchFrame);
    clearTimeout(searchTimer);
    searchMark?.classList.remove('search-focus');
    searchMark = undefined;
    setSearchIndex(undefined);
  };
  onCleanup(clearSearch);
  const [changesOpen, setChangesOpen] = createSignal<string>();
  // The column's slot for the AI's commands (true), the Terminal tab ('terminal') or the PR tab ('pr'): one signal, so every place that clears the side views clears them all.
  const [backgroundOpen, setBackgroundOpen] = createSignal<boolean | 'terminal' | 'pr'>(false);
  // A stable key avoids reading git on every streamed token; a turn ending reads the list again.
  const changesKey = createMemo(() => {
    const c = current();
    if (c?.area !== 'project') return undefined;
    const reply = c.messages.findLast((m) => m.role === 'assistant');
    return `${c.id}\0${reply?.id ?? ''}\0${reply?.status ?? ''}`;
  });
  // Edits made during a long turn read the list again, at most once in a few seconds; the list on screen stays until the new one lands.
  const editCount = createMemo(() => {
    const c = current();
    return c?.area === 'project' ? (c.messages.findLast((m) => m.role === 'assistant')?.tools?.filter((tool) => tool.change).length ?? 0) : 0;
  });
  // When each unlisted model was last asked about: the host reads the list again only if its last reading is over ten minutes old.
  const askedModels = new Map<string, number>();
  const [editsSeen, setEditsSeen] = createSignal(0);
  // A memo, so a message arriving in the open conversation is not taken for another view.
  createEffect(on(createMemo(() => `${place().area} ${current()?.id}`), swapping, { defer: true }));
  let editTimer: ReturnType<typeof setTimeout> | undefined;
  // A timer started in one conversation never reads the list of another; edits not yet read arm a new one.
  createEffect(on(() => [current()?.id, editCount()] as const, ([id], before) => {
    if (before && before[0] !== id) { clearTimeout(editTimer); editTimer = undefined; }
    if (editCount() !== editsSeen()) editTimer ??= setTimeout(() => { editTimer = undefined; setEditsSeen(editCount()); }, CHANGES_EVERY);
  }));
  onCleanup(() => clearTimeout(editTimer));
  const changesSource = () => { const key = changesKey(); return key && `${key}\0${editsSeen()}`; };
  const [changes, { mutate: setChanges, refetch: readChanges }] = createResource(changesSource, (source) => {
    const key = source.split('\0').slice(0, 3).join('\0');
    return api.changes(key.split('\0')[0]!).catch((reason: unknown): ChangeList => ({ files: [], incomplete: true, failed: failureOf(reason).key === 'error.copy.gone' ? 'gone' : true, next: '' })).then((list) => ({ key, ...list }));
  });
  const [loadingMoreChanges, setLoadingMoreChanges] = createSignal(false);
  const changeList = () => {
    const list = changes();
    return list && list.key === changesKey() ? list : undefined;
  };
  const moreChanges = async () => {
    const list = changeList();
    if (!list || loadingMoreChanges()) return;
    setLoadingMoreChanges(true);
    try {
      const page = await api.changes(list.key.split('\0')[0]!, list.next ?? undefined);
      if (list.key !== changesKey()) return;
      const files = [...new Map([...list.files, ...page.files].map((file) => [file.path, file])).values()];
      setChanges({ ...page, files, key: list.key });
    } catch { /* Keep the partial list and its continuation available for another try. */ }
    finally { setLoadingMoreChanges(false); }
  };
  const [choice, setChoice] = createSignal<Choice>();
  const [commandsVersion, setCommandsVersion] = createSignal(0);
  const commandVendor = () => {
    const conversation = current();
    const chosen = picked();
    return chosen.vendor !== 'auto' ? chosen.vendor
      : conversation?.messages.findLast((m) => m.role === 'assistant' && m.vendor)?.vendor
        ?? (conversation?.choice?.vendor !== 'auto' ? conversation?.choice?.vendor : undefined);
  };
  const [quotas, setQuotas] = createSignal(seedQuotas(props.initial.quotas));
  const clock = useClock();
  const [error, setError] = createSignal<string>();
  // The text of the last refused or failed save of settings; the page stays as it was.
  const [saveError, setSaveError] = createSignal<string>();
  const [refused, setRefused] = createSignal<string>();
  const [retryingDraftRemoval, setRetryingDraftRemoval] = createSignal(false);
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [firstReceipt, setFirstReceipt] = createSignal<Saved>();
  const [catalogOpen, setCatalogOpen] = createSignal(false);
  const openInCatalog = (id: string) => { showInCatalog(id); closeSide(false); setFocus(false); setCatalogOpen(true); };
  setCatalogOpener(openInCatalog);
  createEffect(on(catalogOpen, (open) => remember('faber.place', { ...place(), catalog: open || undefined }), { defer: true }));
  // The section a link into Settings names (the quota in the sidebar names the accounts and limits), and what Settings kept while
  // the account cards were open from it: closing them brings Settings back as it was.
  const [settingsAt, setSettingsAt] = createSignal<Section>();
  const [back, setBack] = createSignal<Keep>();
  // The first run while it is due: the storage question when the default drive is short of space, then its one question.
  // `setupOpen` is the account cards opened later, from the no-AI state or from Settings: they never reopen the first run.
  const firstDue = shouldOpenSetup(props.initial.settings, props.initial.conversations);
  const [step, setStep] = createSignal<'first' | 'storage' | undefined>(
    firstDue ? (props.initial.storageChoice?.ask ? 'storage' : 'first') : undefined,
  );
  const [storageNotice, setStorageNotice] = createSignal(props.initial.storageChoice?.notice);
  const [setupOpen, setSetupOpen] = createSignal(false);
  // The control that opened the account cards, by its `data-restore`: the shell is drawn again when they close, so focus
  // goes to the new copy of that control.
  let opener: string | undefined;
  const focusWaitDraft = () => document.querySelector<HTMLTextAreaElement>('.dock .composer textarea')?.focus();
  // The AI the account cards open on: the one pressed in the model list, or none.
  let setupVendor: Vendor | undefined;
  const openSetup = () => openSetupFor();
  const openSetupFor = (vendor?: Vendor) => {
    setupVendor = vendor;
    const from = document.activeElement;
    opener = from instanceof HTMLElement ? from.closest<HTMLElement>('[data-restore]')?.dataset.restore : undefined;
    setSetupOpen(true);
  };
  createEffect(
    on(
      setupOpen,
      (open) => {
        const key = opener;
        if (open || !key) return;
        opener = undefined;
        setTimeout(() => {
          // Manage accounts lives inside an opened account, which is drawn closed again: its account's own button takes the focus.
          const control = document.querySelector<HTMLElement>(`[data-restore="${CSS.escape(key)}"]`)
            ?? (key.startsWith('manage-') ? document.querySelector<HTMLElement>(`[data-restore="acct-${CSS.escape(key.slice(7))}"]`) : null);
          if (control) control.focus();
          else if (key === 'wait-recovery' || key.startsWith('queue-action:')) focusWaitDraft();
        });
      },
      { defer: true },
    ),
  );
  // The tutorial ended in this window, whether or not the save of `tutorialDone` worked.
  const [tourEnded, setTourEnded] = createSignal(false);
  // "What's new": the entries newer than the last one seen, read once at start. A first install stores the newest and shows none.
  const [notes, setNotes] = createSignal<Note[]>([]);
  // The shell's view of the update: a download at open shows a calm line, a kept update a control that restarts at once.
  const [update, setUpdate] = createSignal<UpdateStatus>(props.update ?? { phase: 'none' });
  const [from, setFrom] = createSignal(0);
  const [until, setUntil] = createSignal<number>();
  // True from the moment the user picks a conversation until its snapshot is in: the screen still shows the old
  // conversation then, so nothing may be sent or warmed for either.
  const [loading, setLoading] = createSignal(false);
  const opening = createOpening();
  // An update that leaves out steps this screen does not hold (`whole`): the reply is asked for again, once at a time. Asking
  // also tells the shell to send the next updates whole, and one of those may come before the answer: an update applied
  // meanwhile is newer than the answer, which is then dropped.
  const refetching = new Set<string>();
  let applied = 0;
  const refetch = (conversationId: string, messageId: string) => {
    if (refetching.has(conversationId)) return;
    refetching.add(conversationId);
    const since = applied;
    void api
      .open(conversationId)
      .then((snapshot) => {
        const m = snapshot?.messages.find((x) => x.id === messageId);
        if (m && applied === since) setCurrent((c) => (c?.id === conversationId ? upsert(overEcho(c, m), m) : c));
      })
      .catch(() => {})
      .finally(() => refetching.delete(conversationId));
  };
  const win = createWindowWidth();
  const width = createMemo(() => widthClass(win()));
  let thread: HTMLDivElement | undefined;
  let work: HTMLElement | undefined;
  let restore: ((draft: Draft) => boolean) | undefined;
  let clearRestored: ((draft: Draft) => boolean) | undefined;
  const held = new Map<string, { draft: Draft; reply?: string; restored?: boolean }>();
  type PendingSend = { draft: Draft; known: Set<string>; echoed: boolean };
  const [pendingSends, setPendingSends] = createSignal(new Map<string, PendingSend>());
  const visibleSend = () => {
    const send = pendingSends().get(composerKey());
    return send && !send.echoed ? send.draft : undefined;
  };
  const sendPreview = () => (
    <Show when={visibleSend()}>{(draft) => (
      <div class="mine" data-send-preview ref={(el) => sentMessage(el, true)}>
        <div class="you">
          <Show when={draft().text}><div class="sent-text">{draft().text}</div></Show>
          <For each={draft().images}>{(image) => <img class="thumb" alt={t('thumb.file')} src={`data:${image.mediaType};base64,${image.base64}`} />}</For>
          <For each={draft().files}>{(file) => <div>{file.name}</div>}</For>
        </div>
        <div class="note" role="status">{t('feedback.sending')}</div>
      </div>
    )}</Show>
  );
  const restoreRejected = (id: string, m: Pick<import("./api.ts").Message, "id" | "status" | "error"> | undefined) => {
    const saved = held.get(id);
    if (!saved || !m || (saved.reply && saved.reply !== m.id)) return;
    if (m.status === "streaming") {
      saved.reply = m.id;
      if (saved.restored && place().id === id) clearRestored?.(saved.draft);
      saved.restored = false;
      return;
    }
    if (["error.quotaWait", "error.moveFailed", "error.quotaOut", "error.copy.failed"].includes(m.error ?? "")) {
      if (place().id !== id) return;
      if (!saved.restored) saved.restored = restore?.(saved.draft);
      if (m.error !== 'error.moveFailed') return;
    }
    held.delete(id);
  };
  let fill: ((text: string, add?: boolean) => void) | undefined;
  const [queuedNotice, setQueuedNotice] = createSignal<string>();
  const showRecoveredQueue = (id: string, text: string) => {
    setQueuedNotice(id);
    if (!loading() && place().id === id) fill?.(text);
  };
  // Queue edits remain recoverable after Settings, a thread change or a restart, without keeping their rows alive.
  const draftQueue = createMemo(() => current()?.queued);
  const draftConversation = createMemo(() => current()?.id);
  createEffect(on([draftQueue, draftConversation, loading], () => {
    const c = current();
    if (!c || c.temporary || loading() || place().id !== c.id) return;
    const ids = new Set(c.queued?.map((q) => q.id));
    for (const id of queuedDrafts(c.id)) {
      if (ids.has(id)) continue;
      const text = recoverQueuedDraft(c.id, id);
      if (text !== undefined) showRecoveredQueue(c.id, text);
    }
  }));
  let stick = true;
  const scrolls = savedReading(recall<unknown>('faber.reading', []));
  let reading: Reading | undefined;
  let restoringReading = false;
  let readingDirty = false;
  const saveReading = () => {
    if (!readingDirty) return;
    remember('faber.reading', [...scrolls]);
    readingDirty = false;
  };
  const keepReading = () => {
    const id = current()?.id;
    if (!thread || !id || current()?.temporary || loading() || restoringReading || place().id !== id) return;
    if (stick) {
      reading = undefined;
      if (scrolls.delete(id)) readingDirty = true;
    } else {
      const point = readingPoint(thread, current()?.messages ?? [], current()?.earlier);
      if (!point) return;
      reading = point;
      scrolls.delete(id);
      scrolls.set(id, point);
      if (scrolls.size > 100) scrolls.delete(scrolls.keys().next().value!);
      readingDirty = true;
    }
  };
  const holdReading = () => {
    if (!thread || !reading || stick || restoringReading || loading()) return;
    restoreReading(thread, reading, current()?.messages ?? [], current()?.earlier);
    lastScrollTop = thread.scrollTop;
  };
  onMount(() => {
    const hidden = () => { if (document.hidden) saveReading(); };
    window.addEventListener('pagehide', saveReading);
    document.addEventListener('visibilitychange', hidden);
    onCleanup(() => {
      keepReading(); saveReading();
      window.removeEventListener('pagehide', saveReading);
      document.removeEventListener('visibilitychange', hidden);
    });
  });
  // The column view a conversation had open, by id, kept with the place so a restart reopens it.
  type Pane = 'changes' | 'details';
  const panes = recall<Record<string, Pane>>('faber.column', {});
  // One observer keeps the tail visible when the thread box or the column inside it changes size.
  let tail: ResizeObserver | undefined;
  const tailWatch = () => (tail ??= new ResizeObserver(() => {
    if (thread && stick && !restoringReading) followTail(thread);
    else holdReading();
  }));
  let lastScrollTop = 0;
  // Where focus was, until the tutorial took it. Weak, so a control that left the page (Settings closed with the focus in
  // it) is not kept alive, with everything it hangs from, until focus moves again.
  let lastFocus: WeakRef<HTMLElement> | undefined;

  const area = () => place().area;
  // A copy read before git made it is only a name (no `root`): without this the screen would miss the branch it starts
  // from, or keep saying "separate copy" for a folder that got none.
  const rereadCopy = async () => {
    const open = current();
    if (!open?.copy || open.copy.root) return;
    const fresh = await api.open(open.id).catch(() => undefined);
    if (fresh) setCurrent((c) => (c?.id === fresh.id ? { ...c, copy: fresh.copy } : c));
  };
  const projectId = () => place().projectId;
  const refresh = (recover = false) => {
    const before = quotas();
    return api.state().then((s) => {
      // Quota events received while reading state are newer than its snapshot.
      if (recover) setQuotas((current) => ({
        ...seedQuotas(s.quotas),
        ...Object.fromEntries(Object.entries(current).filter(([key, reading]) => reading !== before[key])),
      }));
      const selected = place();
      if (selected.groupId && !s.groups?.some((g) => g.id === selected.groupId)) {
        const next = { ...selected, groupId: undefined };
        setPlace(next);
        remember('faber.place', next);
      }
      store.offer(s.running);
      setState((current) => {
        const next = refreshed(current, mutate.reapply(s));
        // A row that did not change stays the same object, so the sidebar keeps its node.
        return {
          ...next,
          background: current.background && (!next.background || current.background.revision > next.background.revision) ? current.background : next.background,
          conversations: keepRows(current.conversations, next.conversations),
          projects: keepRows(current.projects, next.projects),
          groups: keepRows(current.groups ?? [], next.groups ?? []),
        };
      });
    });
  };
  // Row actions show on the sidebar at once and are undone when the engine refuses (ui/optimistic.ts).
  const mutate = optimistic(state, setState, refresh);
  const groupPage = () => area() === 'chat' && !place().id ? state().groups?.find((g) => g.id === place().groupId) : undefined;
  const groupForChat = () => state().groups?.find((g) => g.conversationIds.includes(place().id ?? ''));
  let groupReady: { id: string; wait: () => Promise<boolean> } | undefined;
  const changeGroup = (group: Group) => setState((s) => ({ ...s, groups: (s.groups ?? []).map((g) => g.id === group.id ? group : g) }));
  const newGroupChat = async (groupId: string) => {
    if (groupReady?.id === groupId && !(await groupReady.wait())) return;
    const conversation = await api.newGroupChat(groupId);
    await refresh();
    await go({ area: 'chat', id: conversation.id });
    document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus();
  };
  const saveFault = (err: unknown) => ['error.chat.saveFailed', 'error.chat.saveFull'].includes(errorText(err));
  // A refused click, said over whatever is on screen: the button may be in the sidebar, on a page with no thread, in Settings
  // or far above the end of the thread. Emptied first, so the same refusal twice is shown and announced twice.
  const fail = (err: unknown) => {
    if (saveFault(err)) return void setSaveError(failureText(err));
    setRefused(undefined);
    setRefused(failureText(err));
  };
  onCleanup(onRefused((err) => (err === undefined ? void setRefused(undefined) : fail(err))));
  // A message that did not go out, or a conversation that did not open: said in the thread, where the words or the answer would be.
  const failInThread = (err: unknown) => {
    if (saveFault(err)) setSaveError(failureText(err));
    else setError(failureText(err));
  };
  // The reasons of what was tried before go away when the person moves on: another page, a message, a branch.
  const clearErrors = () => {
    setError(undefined);
    setRefused(undefined);
  };
  // The sidebar's quota line still names the old usage section: accounts and their limits are one section now.
  let settingsOpener: string | undefined;
  const openSettings = (at?: Section | 'usage', from = document.activeElement) => {
    if (!settingsOpen()) {
      const path: string[] = [];
      for (let el = from instanceof HTMLElement ? from : null; el?.parentElement && el !== document.body; el = el.parentElement) {
        if (el.dataset.restore || el.id || el.matches('.shell')) {
          path.unshift(el.dataset.restore ? `[data-restore="${CSS.escape(el.dataset.restore)}"]` : el.id ? `#${CSS.escape(el.id)}` : '.shell');
          break;
        }
        path.unshift(`${el.localName}:nth-child(${[...el.parentElement.children].indexOf(el) + 1})`);
      }
      settingsOpener = path.join(' > ') || undefined;
    }
    setSettingsAt(at === 'usage' ? 'accounts' : at);
    setSettingsOpen(true);
  };
  const closeSettings = () => {
    stopAsk()?.answer(false);
    const key = settingsOpener;
    settingsOpener = undefined;
    setSettingsOpen(false);
    setBack(undefined);
    // The shell is recreated: restore its control by identity, after it has mounted.
    if (key) queueMicrotask(() => {
      const target = document.querySelector<HTMLElement>(key);
      if (target && sideEl?.contains(target) && narrow()) setSideOpen(true);
      target?.focus();
    });
  };
  // The account cards close to where they were opened from: Settings when it sent them, else the shell.
  const closeSetup = () => {
    setSetupOpen(false);
    if (back()) setSettingsOpen(true);
  };
  // A reply whose agent finished while the CLI still closes its turn is done for the person: its row is left out of what the screen
  // shows as running (the engine keeps it, so an update or the awake lock still waits for the process).
  const every = () => store.list().items;
  const items = createMemo(() => shownRunning(every()));
  // The head button tells apart an AI answering now from work that waits between turns, so a waiting lead never reads as nothing.
  const waitingCount = createMemo(() => items().filter(isWaiting).length);
  const workingCount = createMemo(() => items().filter((i) => i.state === 'working' && !isWaiting(i)).length);
  // Every live turn, waiting ones too: a stricter save stops them all.
  const liveTurns = () => items().length;
  // One whose project left Faber waits for nobody: it has no box to answer in, and no row of the sidebar leads to it.
  /** The conversation this one sits beside (R654). None once that one is gone: then it is a row like any other, never lost. */
  const mainOf = (c: Pick<Summary, 'sideOf'>) => (c.sideOf === undefined ? undefined : state().conversations.find((row) => row.id === c.sideOf));
  /** The conversations the lists draw: one beside another shows with that one, never as a row. */
  const talks = createMemo(() => state().conversations.filter((c) => mainOf(c) === undefined));
  const answerable = createMemo(() => {
    const known = new Set(state().projects.map((p) => p.id));
    return state().conversations.filter((c) => c.area !== 'project' || known.has(c.projectId ?? ''));
  });
  // The one set of conversations waiting for the person: the tray, the pills, the rows, the home lists and the palette all read it.
  // One beside another has no row of its own: the other one's row says it waits.
  const needSet = createMemo(() => new Set([...needsYouSet(answerable(), items(), agentAsks().map((a) => a.conversation))].map((id) => state().conversations.find((c) => c.id === id)?.sideOf ?? id)));
  const needing = () => needSet().size;
  const allWaitingKeys = () => [...waitingKeys(items()), ...agentAsks().map((a) => `agent-ask:${a.id}`)];
  // A run that ended while nobody looked stays a done card in the column and a dot on its sidebar row (task 016) until the person
  // sees the conversation: its thread loaded on the stage (not under Settings, the setup or the first run) of a window they can
  // see (not hidden, no game in front). The engine keeps the mark, so a restart keeps both.
  const onScreen = () => {
    const id = place().id;
    const covered = windowHidden() || catalogOpen() || settingsOpen() || setupOpen() || !!step() || loading();
    return !id || covered || current()?.id !== id ? undefined : id;
  };
  // A helper's question has its own line on top of the list, so its conversation is not counted twice.
  const parked = createMemo(() => needsYouSet(answerable(), items()));
  // A reply at work refreshes the list many times a second: a card that still says the same stays, with its focus and its clicks.
  // The side conversation the person is looking at (R654): what ends in it is seen.
  const [sideOnScreen, setSideOnScreen] = createSignal<string>();
  const done = createMemo<Summary[]>((held) => keepRows(held, doneCards(state().conversations.filter((c) => c.id !== sideOnScreen()), every(), onScreen(), parked())), []);
  createEffect(() => {
    const id = onScreen();
    if (id && state().conversations.some((c) => c.id === id && c.ended)) void api.seen(id).catch(() => {});
  });

  // ---- The widths the person gave the sidebar and the running column by dragging their edges (ui/Grip.tsx), kept per window like the
  // other small conveniences, and focus mode (Ctrl+B): the sidebar and the column step aside to give the stage the whole window.
  const [widths, setWidths] = createSignal(savedWidths(recall('faber.layout', null)));
  const setSideWidth = (px: number) => {
    setWidths((w) => ({ ...w, side: px }));
    remember('faber.layout', { ...recall<Record<string, unknown>>('faber.layout', {}), ...widths() });
  };
  // A drag of the column is kept for the kind of view it shows; undefined puts that kind back to its usual width.
  const setPaneWidth = (kind: Kind, px: number | undefined) => {
    setWidths((w) => {
      const panes = { ...w.panes };
      if (px === undefined) delete panes[kind];
      else panes[kind] = px;
      return { ...w, panes };
    });
    remember('faber.layout', { ...recall<Record<string, unknown>>('faber.layout', {}), ...widths() });
  };
  const [focus, setFocus] = createSignal(false);
  const catalogShown = keepForExit(catalogOpen);
  const dropping = createFileDrop();
  const dropShown = keepForExit(dropping);

  // ---- The sidebar: beside the stage from 900 px, behind a button below that. Opened, it is modal.
  const [sideOpen, setSideOpen] = createSignal(false);
  const narrow = () => width() === 'narrow';
  const sideOverlay = () => narrow() && sideOpen();
  let sideEl: HTMLElement | undefined;
  let menuButton: HTMLButtonElement | undefined;
  const openSide = () => {
    // The column over the stage, if open, makes way: the sidebar overlay is a dialog of its own.
    if (columnOpen() && !docked()) closeColumn();
    setSideOpen(true);
    queueMicrotask(() => sideEl?.querySelector<HTMLElement>('button')?.focus());
  };
  const closeSide = (focusBack = true) => {
    setPeek(false);
    if (!sideOpen()) return;
    setSideOpen(false);
    if (focusBack) menuButton?.focus();
  };
  createEffect(() => {
    if (!narrow()) setSideOpen(false);
  });

  // ---- Peek: with the sidebar stepped aside (focus mode, or folded by a wide view) a pointer resting on the window's left edge
  // floats it over the stage, as a layer; it goes after a short grace once the pointer and the focus have left, or on Esc.
  const [peek, setPeek] = createSignal(false);
  const away = () => !narrow() && (focus() || folded());
  const sidebarVisible = () => narrow() ? sideOverlay() : !away();
  const peeking = () => peek() && away() && !settingsOpen();
  let peekTimer: ReturnType<typeof setTimeout> | undefined;
  let peekOver = false;
  onCleanup(() => clearTimeout(peekTimer));
  const peekIn = () => {
    peekOver = true;
    clearTimeout(peekTimer);
    if (away() && !peek()) peekTimer = setTimeout(() => setPeek(true), PEEK_DWELL);
  };
  const settlePeek = () => {
    clearTimeout(peekTimer);
    if (peek()) peekTimer = setTimeout(() => { if (!peekOver && !sideEl?.matches(':focus-within')) setPeek(false); }, PEEK_GRACE);
  };
  const peekOut = () => {
    peekOver = false;
    settlePeek();
  };
  const closePeek = () => {
    clearTimeout(peekTimer);
    // Focus inside the layer goes to the box that stays, asked before the layer goes inert.
    if (sideEl?.contains(document.activeElement)) (document.querySelector<HTMLElement>('.composer textarea') ?? runButton)?.focus();
    setPeek(false);
  };
  createEffect(() => { if (!away()) { clearTimeout(peekTimer); setPeek(false); } });

  // ---- The running column: closed when the window opens. Beside the stage from 1,100 px, over it below that. Opened by
  // the user over the stage it is modal; opened by itself it is never modal and never moves focus.
  const [columnOpen, setColumnOpen] = createSignal(false);
  const [byUser, setByUser] = createSignal(false);
  const docked = () => dockable(win(), widths().side);
  // The column belongs to the work area, outside focus mode and Catalog.
  const colShown = () => columnOpen() && !focus() && !catalogOpen();
  const sideLimits = createMemo(() => limitsOf('side', win(), widths().side, colShown() && docked()));
  // What the sidebar really measures: the width the person dragged it to, inside what the window leaves it.
  const sideWidth = () => fit(widths().side, sideLimits());
  // What the column shows decides its usual width (docs/design/layout.md): a page, a diff, a visual answer or a file reads wide,
  // a quick question has a chat's width, and the lists keep the room beside the reading column.
  const paneKind = (): Kind =>
    sideAgent() || sideDetails() || sideMap() ? 'list'
    : sideVisual() ? 'visual'
    : sideSite() ? 'browser'
    : sideAside() ? 'aside'
    : sideFile() ? 'file'
    : sideChanges() ? 'changes'
    : backgroundOpen() === 'terminal' ? 'terminal' : backgroundOpen() === 'pr' ? 'pr'
    : 'list';
  // A wide view that would leave the stage under STAGE_ROOMY folds the sidebar away while it is open. Nothing is stored.
  const folded = () => {
    if (!colShown() || !docked() || wide() || narrow() || !isWide(paneKind())) return false;
    const side = sideWidth();
    const column = fit(widths().panes[paneKind()] ?? paneUsual(paneKind(), win(), side), limitsOf('run', win(), side, true));
    return win() - side - column < STAGE_ROOMY;
  };
  // The room the sidebar takes beside the work area: none when it is folded away or behind a button.
  const sideTake = () => (folded() || narrow() ? 0 : sideWidth());
  const runLimits = () => limitsOf('run', win(), sideTake(), docked());
  // What the column really measures: the width the person dragged this kind to, or until then its usual one, inside what the
  // window leaves it. A drag that ends on the usual width goes back to following the window.
  const autoWidth = () => fit(paneUsual(paneKind(), win(), sideTake()), runLimits());
  const runWidth = () => fit(widths().panes[paneKind()] ?? paneUsual(paneKind(), win(), sideTake()), runLimits());
  // Switching views while the column stays open marks the switch (`.shell.glide`): the width changes in one step and the views cross-fade
  // (the column's own list); opening and closing the column are a slide over transform and opacity.
  const [glide, setGlide] = createSignal(false);
  let glideTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(glideTimer));
  // The sidebar that folds away takes its focus with it: the column's first control gets it, as when focus mode steps aside.
  createEffect(on(folded, (away) => {
    if (away) queueMicrotask(() => {
      const at = document.activeElement;
      if (!at || at === document.body) column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus();
    });
  }, { defer: true }));
  // An opened subagent can fill the stage as a full thread (R161 step 3): the column then sits over the work area, not beside it.
  // An opened subagent or a page of Faber's browser may fill the work area instead of the column.
  const [sideWide, setSideWide] = createSignal(false);
  const wide = () => (!!sideAgent() && agentWide()) || (!!sideSite() && siteWide()) || (sideChatOn() && !sideVisual() && !sideAgent() && !sideSite() && sideWide());
  // The side conversation fills the work area, as a page or a subagent may.

  const trapped = () => colShown() && byUser() && !docked() && !wide();
  let column: HTMLElement | undefined;
  let runButton: HTMLButtonElement | undefined;
  const autoOpen = createAutoOpen();
  let retry: ReturnType<typeof setTimeout> | undefined;
  // An input method is composing text: the column waits for it to end.
  let composing = false;
  // Conversations where the person closed the column, and a view the profile opened by itself (see `openPanesByProfile`).
  const closedHere = new Set<string>();
  let quietView = false;
  const heldPointers = new Set<number>();
  let columnExit: Animation | undefined;
  // Reactive twin of columnExit: the topbar browser button stays up while the column is leaving, so a reopen can reach it.
  const [leaving, setLeaving] = createSignal(false);
  // A menu of the composer is open: the Chat home dims around it (ui/styles.css).
  const [composerMenu, setComposerMenu] = createSignal(false);
  let columnExitTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelColumnExit = () => {
    clearTimeout(columnExitTimer);
    const exit = columnExit;
    columnExit = undefined;
    setLeaving(false);
    exit?.cancel();
    if (column) {
      delete column.dataset.exiting;
      column.inert = false;
      column.removeAttribute('aria-hidden');
    }
  };
  onCleanup(cancelColumnExit);
  const openColumn = (user: boolean) => {
    const reopening = !!columnExit;
    cancelColumnExit();
    if (user) setCatalogOpen(false);
    // Something that opens the column shows it: focus mode steps aside.
    const hidden = focus();
    setFocus(false);
    if (columnOpen() && !reopening) {
      if (hidden) autoOpen.seen(allWaitingKeys());
      return;
    }
    // Every question waiting now is on screen, so none of them opens the column again.
    autoOpen.seen(allWaitingKeys());
    // Two modal dialogs never stack: one the user opens closes the sidebar overlay.
    if (user) closeSide(false);
    setByUser(user);
    setColumnOpen(true);
    if (user && !docked()) queueMicrotask(() => column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus());
  };
  const finishColumnView = () => {
    showAgent(undefined);
    showSite(undefined);
    showVisual(undefined);
    showAside(undefined);
    showFile(undefined);
    showDetails(undefined);
    showMap(undefined);
    setChangesOpen(undefined);
    setBackgroundOpen(false);
  };
  const finishColumnClose = () => {
    finishColumnView();
    if (!columnOpen()) return;
    // Closed while it was waiting for the typing to stop, or after it: the questions seen stay seen.
    autoOpen.seen(allWaitingKeys());
    clearTimeout(retry);
    setColumnOpen(false);
    setByUser(false);
  };
  const closeColumn = () => {
    if (columnExit) return;
    // Closed by the person in this conversation: the profile opens nothing more by itself here.
    const id = current()?.id;
    if (id) closedHere.add(id);
    const el = column;
    if (!columnOpen() || !el) return finishColumnClose();
    el.dataset.exiting = 'true';
    autoOpen.seen(allWaitingKeys());
    clearTimeout(retry);
    const exit = leaveColumn(el);
    // Release the modal trap before returning focus; retain the actual pane until it has left.
    setByUser(false);
    // Docked, the topbar buttons are hidden until the column goes: bring them back first, so focus lands on a shown button.
    if (!exit) { finishColumnClose(); runButton?.focus(); return; }
    columnExit = exit;
    setLeaving(true);
    runButton?.focus();
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    const finish = () => {
      if (columnExit !== exit) return;
      columnExit = undefined;
      clearTimeout(columnExitTimer);
      exit.cancel();
      el.dataset.exited = 'true';
      finishColumnClose();
      // Only after the column is gone: cleared first, the topbar buttons would hide for a moment and drop a focus placed on them.
      setLeaving(false);
    };
    void exit.finished.then(finish, finish);
    // A hidden window may hold its animation timeline; it must still release its native page.
    columnExitTimer = setTimeout(finish, Number(exit.effect?.getTiming().duration ?? 250) + 80);
  };
  const runningListActive = () => paneKind() === 'list' && !sideAgent() && !sideDetails() && !sideMap() && !backgroundOpen();
  const toggleColumn = () => {
    if (colShown() && !columnExit && runningListActive()) return closeColumn();
    openRunningList(false);
  };
  const openRunningList = (attention: boolean) => {
    closeSide(false);
    finishColumnView();
    openColumn(true);
    if (attention) queueMicrotask(() => {
      // A question first: live, then one that waits since its reply ended (a card with no ×). A run that failed comes last.
      const row = ['.ri.need:not(.done), [data-testid="agent-ask-notice"]', '.ri.need:not(:has(.dismiss))', '.ri.need']
        .map((rows) => column?.querySelector<HTMLElement>(rows)).find(Boolean);
      row?.scrollIntoView({ block: 'nearest' });
      (row?.querySelector<HTMLElement>('.name') ?? row?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    });
  };
  // The composer's model menu, opened by its own chip (Ctrl M and the palette share it).
  const modelChip = () => [...(composerAt(document.activeElement)?.querySelectorAll<HTMLButtonElement>('.model-chip') ?? [])].find((button) => !button.disabled && button.checkVisibility());
  const openModelMenu = () => {
    const model = modelChip();
    if (!model) return false;
    model.click();
    if (model.getAttribute('aria-expanded') === 'false') model.focus();
    return true;
  };
  // The composer's access menu (Ctrl Shift A, board F08), opened by its own chip.
  const openAccessMenu = () => {
    const chip = [...(composerAt(document.activeElement)?.querySelectorAll<HTMLButtonElement>('.permission-chip .st-pick-btn') ?? [])].find((button) => !button.disabled && button.checkVisibility());
    if (!chip) return false;
    if (chip.getAttribute('aria-expanded') !== 'true') chip.click();
    chip.focus();
    return true;
  };
  /** The palette's shell actions follow their keys: they wait while Settings or the account cards replace the shell. */
  const paletteShell = () => !settingsOpen() && !setupOpen();
  // The list of Settings sections, put away by the title bar's sidebar button while Settings is open.
  const [settingsNav, setSettingsNav] = createSignal(true);
  const toggleSidebar = () => {
    if (narrow()) return sideOverlay() ? closeSide() : openSide();
    if (folded()) return closeColumn();
    toggleFocus();
  };
  const toggleFocus = () => {
    if (focus()) return setFocus(false);
    // Focus inside what is about to leave the screen goes to the box that stays (asked before they go: removing the column drops focus).
    const at = document.activeElement;
    const leaving = !!at && !!(sideEl?.contains(at) || column?.contains(at));
    closeSide(false);
    setFocus(true);
    if (leaving) queueMicrotask(() => (document.querySelector<HTMLTextAreaElement>('.composer textarea') ?? runButton)?.focus());
  };
  // What the person keeps beside the conversation on screen: the side conversation (R654), or in a temporary chat the quick question (R250).
  const sideAside = () => {
    const open = openedAside();
    return open && current()?.id === open.conversationId ? open : undefined;
  };
  const sideChatOn = () => !!sideAside() && !!current() && !current()!.temporary;
  const sides = createSides({
    main: current,
    rows: () => state().conversations,
    shown: createMemo(() => sideChatOn() && colShown()),
    choice: () => picked(),
    access: () => accessMode(),
    available: (c) => availableChoice(options(), c),
  });
  const sideAnswers = createVisuals(sides.talk);
  /** A conversation the person sees now, by its id: the one on the stage, or the one beside it. */
  const inSight = (id: string) => (current()?.id === id ? current() : sides.talk()?.id === id ? sides.talk() : undefined);
  /** A view opened from this conversation belongs to the stage's: it is that one, or sits beside it. */
  const ofStage = (id: string, stage: string | undefined) => id === stage || (sides.talk()?.id === id && sides.talk()?.sideOf === stage);
  createEffect(() => setSideOnScreen(onScreen() && sideChatOn() && colShown() ? sides.talk()?.id : undefined));
  createEffect(() => {
    const id = sideOnScreen();
    if (id && state().conversations.some((c) => c.id === id && c.ended)) void api.seen(id).catch(() => {});
  });
  // A subagent the person opened (R161 step 3) is the column's content until "back"; it belongs to the conversation on
  // screen, so opening another one goes back to the list.
  const sideAgent = createMemo(() => {
    const open = openedAgent();
    const conversation = open && inSight(open.conversationId);
    if (!open || !conversation) return undefined;
    const m = conversation.messages.find((message) => message.id === open.messageId);
    const helperKind = m?.vendor ? vendorName(m.vendor === 'claude' ? 'codex' : 'claude') : '';
    // Its steps, and a parent's, may sit in other replies; each name counts the helpers of its own reply, as the rows do.
    const numbers = new Map(conversation.messages.flatMap((message) => [...helperNumbers(message.tools)]));
    // Rounds name their own Review call, so every reply's rounds can be read together.
    const rounds = conversation.messages.flatMap((message) => message.review?.rounds ?? []);
    const step = agentSteps(conversation.messages.flatMap((message) => message.tools ?? []), helperKind, numbers, rounds, conversation.messages.flatMap((message) => message.acts ?? [])).find((s) => s.call.id === open.callId);
    // A helper works in a project with a connected AI.
    const helpable = conversation.area === 'project' && conversation.sideOf === undefined && state().vendors.length > 0;
    return step && { step, streaming: m?.status === 'streaming', helpable };
  });
  // A page of Faber's browser (R161 step 7) opens in the column the same way, and one of the two shows at a time.
  const sideSite = () => {
    const open = openedSite();
    return open && inSight(open.conversationId) ? open : undefined;
  };
  const sideVisual = createMemo(() => {
    const open = openedVisual();
    const conversation = open && inSight(open.conversationId);
    if (!open || !conversation) return undefined;
    const view = open.view === undefined ? undefined : foldViews(conversation.messages).get(open.view);
    // A view the AI took away closes its pane.
    const answer = open.view === undefined ? (conversation.sideOf === undefined ? visualAnswers() : sideAnswers())?.find((a) => a.id === open.answerId)
      : view && !view.removed ? { id: open.answerId, name: view.title, kind: 'html' as const, versions: [{ messageId: view.messageId, block: 0, start: 0, end: 0, kind: 'view' as const, source: '', call: view.draw }] }
      : undefined;
    return answer && { answer, open };
  });
  const sideDetails = () => openedDetails() === current()?.id && current()?.area === 'project' ? current() : undefined;
  // The project map (task 206): the rooms of the project on screen, beside its work.
  const sideMap = () => openedMap() === current()?.id && current()?.area === 'project' ? current() : undefined;
  const conversationNames = createMemo(() => Object.fromEntries(state().conversations.map((conversation) => [conversation.id, conversation.title])));
  const openPlanConversation = (id: string) => {
    const to = state().conversations.find((conversation) => conversation.id === id);
    if (to) openSummary(to);
  };
  const sideChanges = () => changesOpen() && changesOpen() === current()?.id ? changesOpen() : undefined;
  const canReview = () => {
    const c = current();
    return !!c && !loading() && !changes.loading && place().id === c.id && sideChanges() === c.id;
  };
  // A conversation deleted, archived or branched changes the list, and with it the versions of the open one.
  createEffect(
    on(
      () => state().conversations,
      () => {
        const id = current()?.id;
        if (id && !loading()) askVersions(id);
      },
      { defer: true },
    ),
  );
  // A file a reply named (parity P2) is always of the conversation on screen: its links are only clicked there, and another
  // conversation closes it. Kept while the reply streams (`current` changes on every tick), so the column neither reads the file
  // again nor takes focus back.
  const sideFile = createMemo(() => {
    const open = openedFile();
    const id = current()?.id;
    return open && id ? { conversationId: id, at: open.ref, open } : undefined;
  }, undefined, { equals: (a, b) => a?.open === b?.open && a?.conversationId === b?.conversationId });
  // Enable the transition before a newly mounted page measures its final width.
  createComputed(on([paneKind, colShown], ([kind, shown], previous) => {
    if (!previous || !previous[1] || !shown) {
      clearTimeout(glideTimer);
      setGlide(false);
      return;
    }
    if (previous[0] === kind) return;
    setGlide(true);
    clearTimeout(glideTimer);
    glideTimer = setTimeout(() => setGlide(false), 450);
  }, { defer: true }));
  createEffect(on(openedAgent, (open) => open && (showSite(undefined), showVisual(undefined), showAside(undefined), showFile(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showDetails(undefined), showMap(undefined)), { defer: true }));
  createEffect(on(openedSite, (open) => open && (showAgent(undefined), showVisual(undefined), showAside(undefined), showFile(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showDetails(undefined), showMap(undefined)), { defer: true }));
  createEffect(on(openedAside, (open) => open && (showAgent(undefined), showSite(undefined), showVisual(undefined), showFile(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showDetails(undefined), showMap(undefined)), { defer: true }));
  createEffect(on(openedVisual, (open) => open && (showAgent(undefined), showSite(undefined), showAside(undefined), showFile(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showDetails(undefined), showMap(undefined)), { defer: true }));
  createEffect(on(openedFile, (open) => open && (showAgent(undefined), showSite(undefined), showVisual(undefined), showAside(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showDetails(undefined), showMap(undefined)), { defer: true }));
  createEffect(on(openedDetails, (id) => id && (showAgent(undefined), showSite(undefined), showVisual(undefined), showAside(undefined), showFile(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showMap(undefined)), { defer: true }));
  createEffect(on(openedMap, (id) => id && (showAgent(undefined), showSite(undefined), showVisual(undefined), showAside(undefined), showFile(undefined), setChangesOpen(undefined), setBackgroundOpen(false), showDetails(undefined)), { defer: true }));
  createEffect(on(() => openedAgent() ?? openedSite() ?? openedAside() ?? openedVisual() ?? sideFile() ?? (openedDetails() ? { conversationId: openedDetails() } : undefined) ?? (openedMap() ? { conversationId: openedMap() } : undefined) ?? (changesOpen() ? { conversationId: changesOpen() } : undefined), (open) => {
    if (!open) return;
    // One of another conversation is never shown (`sideAgent`); it goes when the conversation on screen changes.
    if (current()?.id !== open.conversationId) return;
    // The profile opened it by itself (`openSiteQuietly`): the column shows it without taking the focus or becoming a dialog.
    if (quietView) {
      quietView = false;
      if (!columnOpen()) openColumn(false);
      return;
    }
    cancelColumnExit();
    if (!columnOpen() || focus()) return openColumn(true);
    // A column that opened by itself becomes the person's: over the stage it is now a modal dialog, like one they opened.
    if (!byUser()) {
      closeSide(false);
      setByUser(true);
    }
    // A view that already placed focus inside the column (Details on its current cause) keeps it: its own microtask can run
    // before or after this one, and WebKit ran it first, so the tab took the focus back.
    queueMicrotask(() => { if (!column?.contains(document.activeElement)) column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus(); });
  }, { defer: true }));
  // Tells only when another conversation is on screen: `current` notifies on every tick of a reply.
  const shownId = createMemo(() => current()?.id);
  createEffect(on(shownId, () => { if (openedFile()) showFile(undefined); }, { defer: true }));
  createEffect(on(() => current()?.id, (id) => {
    if (openedAgent() && !ofStage(openedAgent()!.conversationId, id)) showAgent(undefined);
    if (openedSite() && !ofStage(openedSite()!.conversationId, id)) showSite(undefined);
    if (openedVisual() && !ofStage(openedVisual()!.conversationId, id)) showVisual(undefined);
    if (openedAside() && openedAside()!.conversationId !== id) showAside(undefined);
    if (changesOpen() !== id) setChangesOpen(undefined);
    if (backgroundOpen() === 'terminal' && current()?.area !== 'project') setBackgroundOpen(false);
    if (backgroundOpen() === 'pr' && !followed()) setBackgroundOpen(false);
    // Only a view that is open goes: these signals notify on every write, and a write would cancel the column's exit.
    if (openedDetails() && openedDetails() !== id) showDetails(undefined);
    if (openedMap() && openedMap() !== id) showMap(undefined);
  }, { defer: true }));
  // The column view of the conversation on screen is written as it opens and goes when it closes.
  createEffect(on([changesOpen, openedDetails], ([changed, details]) => {
    const id = current()?.id;
    if (!id || loading() || place().id !== id) return;
    const now: Pane | undefined = changed === id ? 'changes' : details === id ? 'details' : undefined;
    if (now) panes[id] = now;
    else delete panes[id];
    remember('faber.column', panes);
  }, { defer: true }));
  // The window changes width while the column is open: it becomes a modal dialog or stops being one, and its element is
  // drawn again, so focus goes where the new state wants it.
  createEffect(
    on(
      trapped,
      (modal) =>
        queueMicrotask(() => {
          if (modal && !column?.contains(document.activeElement)) column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus();
          // Docked, the run button gives way to the column's own tabs (board 5-15): focus goes to the selected one.
          else if (!modal && columnOpen() && (!document.activeElement || document.activeElement === document.body)) (runButton?.isConnected ? runButton : column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]'))?.focus();
        }),
      { defer: true },
    ),
  );

  const consider = () => {
    clearTimeout(retry);
    if (heldPointers.size) return;
    if (composing) autoOpen.typed(Date.now());
    const verdict = autoOpen.check(allWaitingKeys(), Date.now());
    if (verdict.open) openColumn(false);
    else if (verdict.retryIn !== undefined) retry = setTimeout(consider, verdict.retryIn + 20);
  };
  // Every list that arrives, and the window's first one, may hold a question the column has not shown yet.
  createEffect(() => {
    items();
    consider();
  });

  let historyGeneration = 0;
  let olderPage: Promise<void> | undefined;
  onCleanup(() => { historyGeneration++; olderPage = undefined; });
  /** After earlier messages appear above: past KEEP, the latest drawn ones go. Nothing above moves, so neither does the view;
   * scrolling back down draws them again (`onScroll`). */
  const dropBelow = () => {
    const end = from() + KEEP;
    if (end < (until() ?? current()?.messages.length ?? 0)) setUntil(end);
  };
  const loadOlder = (): Promise<void> => {
    if (olderPage) return olderPage;
    const c = current();
    const first = c?.messages[0]?.id;
    if (!c?.earlier || !first || loading()) return Promise.resolve();
    const generation = historyGeneration;
    olderPage = (async () => {
      try {
        const older = await api.messagesBefore(c.id, first);
        if (generation !== historyGeneration || current()?.id !== c.id || current()?.messages[0]?.id !== first) return;
        if (!older?.length) return;
        const nextFrame = () => new Promise<void>((resolve) => {
          const frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
          const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 100);
        });
        let expected = first;
        // Bound the DOM work per frame while the same forty-message request stays in flight.
        for (let end = older.length; end > 0; end -= 4) {
          if (generation !== historyGeneration || current()?.id !== c.id || current()?.messages[0]?.id !== expected) return;
          const page = older.slice(Math.max(0, end - 4), end);
          if (!reading || thread?.scrollTop !== lastScrollTop) keepReading();
          const point = reading;
          const el = thread;
          const height = point ? 0 : el?.scrollHeight ?? 0;
          const marked = searchMark?.classList.contains('search-focus');
          const focused = searchMark === document.activeElement;
          const searchAt = marked || focused ? searchMark?.dataset.messageIndex : undefined;
          restoringReading = true;
          batch(() => {
            setFrom((f) => f === 0 ? 0 : f + page.length);
            setUntil((end) => end === undefined ? undefined : end + page.length);
            setSearchIndex((at) => at === undefined ? undefined : at + page.length);
            setCurrent((latest) => latest && ({ ...latest, earlier: Math.max(0, (latest.earlier ?? 0) - page.length), messages: [...page, ...latest.messages] }));
          });
          dropBelow();
          if (el) {
            if (searchAt !== undefined) {
              searchMark?.classList.remove('search-focus');
              searchMark = el.querySelector<HTMLElement>(`[data-message-index="${searchAt}"]`) ?? undefined;
              if (marked) searchMark?.classList.add('search-focus');
              if (focused) searchMark?.focus({ preventScroll: true });
            }
            if (point) restoreReading(el, point, current()!.messages, current()?.earlier);
            else el.scrollTop += el.scrollHeight - height;
            lastScrollTop = el.scrollTop;
          }
          expected = page[0]!.id;
          restoringReading = false;
          await nextFrame();
          if (generation !== historyGeneration) return;
          if (end <= 4) holdReading();
        }
      } catch (err) {
        if (generation === historyGeneration) fail(err);
      } finally {
        if (generation === historyGeneration) { restoringReading = false; olderPage = undefined; }
      }
    })();
    return olderPage;
  };

  // A page whose messages fold into a run (task 018) may not fill the window, and a list that cannot scroll never asks for
  // the page above it: it takes pages until it scrolls or nothing is left.
  const fillPage = (): void => {
    requestAnimationFrame(() => {
      if (!thread || thread.scrollHeight > thread.clientHeight) return;
      if (from() > 0) {
        setFrom((f) => Math.max(0, f - PAGE));
        fillPage();
      } else if (current()?.earlier) {
        const first = current()?.messages[0]?.id;
        void loadOlder().then(() => { if (current()?.messages[0]?.id !== first) fillPage(); });
      }
    });
  };

  // A plan that changed while its conversation was opening: the snapshot may be older (task 017).
  const planHeard: { plan?: { id: string; plan?: Plan } } = {};
  // The conversation the user is in: opening it asks the engine for a snapshot and the answer takes a while.
  const [closingPrivate, setClosingPrivate] = createSignal(false);
  const go = async (next: Place, messageIndex?: number, privateChat = false) => {
    const generation = ++historyGeneration;
    const leaving = place().id;
    const privateNext = privateChat || (leaving === next.id && temporary());
    setClosingPrivate(!!(temporary() && leaving && next.id !== leaving));
    if (temporary() && leaving && next.id !== leaving) {
      try { await api.closeChat(leaving); }
      catch (err) { if (generation === historyGeneration) fail(err); return; }
      finally { if (generation === historyGeneration) setClosingPrivate(false); }
      if (generation !== historyGeneration) return;
    }
    if (temporary() && leaving && next.id !== leaving) held.delete(leaving);
    olderPage = undefined;
    keepReading(); saveReading();
    reading = undefined;
    restoringReading = false;
    setCatalogOpen(false);
    clearSearch();
    setUntil(undefined);
    setFrom(Math.max(0, (current()?.messages.length ?? 0) - PAGE));
    planHeard.plan = undefined;
    setVersions([]);
    batch(() => { setLoading(next.id !== undefined); setTemporary(privateNext); setPlace(next); });
    remember('faber.place', next);
    const token = opening.begin(next.id);
    clearErrors();
    stick = true;
    lastScrollTop = 0;
    let snapshot: Conversation | undefined;
    try {
      snapshot = (next.id ? await api.open(next.id) : undefined) ?? undefined;
      if (generation !== historyGeneration) return;
      const saved = messageIndex === undefined && next.id ? scrolls.get(next.id) : undefined;
      const needed = messageIndex ?? (saved ? Math.max(0, saved.index - Math.floor(PAGE / 2)) : undefined);
      while (snapshot?.earlier && needed !== undefined && needed < snapshot.earlier) {
        const older = await api.messagesBefore(snapshot.id, snapshot.messages[0]!.id);
        if (generation !== historyGeneration) return;
        if (!older?.length) break;
        snapshot = { ...snapshot, earlier: Math.max(0, snapshot.earlier - older.length), messages: [...older, ...snapshot.messages] };
      }
    } catch (err) {
      if (generation === historyGeneration) failInThread(err);
    }
    // Messages that came while the snapshot was on its way are already in it, merged by `opening`.
    const done = opening.finish(token, snapshot);
    if (done.stale) return;

    const offset = done.conversation?.earlier ?? 0;
    const target = messageIndex !== undefined && messageIndex >= offset && messageIndex < offset + (done.conversation?.messages.length ?? 0) ? messageIndex - offset : undefined;
    const saved = target === undefined && next.id ? scrolls.get(next.id) : undefined;
    const left = saved && readingWindow(done.conversation?.messages ?? [], saved, PAGE, offset);
    const pane = next.id ? panes[next.id] : undefined;
    stick = target === undefined && !left;
    restoringReading = !!left;
    reading = left?.point;
    setUntil(left ? left.until : target === undefined ? undefined : Math.min(done.conversation!.messages.length, target + PAGE));
    setFrom(left ? left.from : Math.min(target ?? Infinity, Math.max(0, (done.conversation?.messages.length ?? 0) - PAGE)));
    fillPage();
    const heard = planHeard.plan as { id: string; plan?: Plan } | undefined;
    const plan = heard?.id === done.conversation?.id ? heard : undefined;
    batch(() => {
      setCurrent(done.conversation && plan ? { ...done.conversation, plan: plan.plan } : done.conversation);
      setTemporary(privateNext || !!done.conversation?.temporary);
      setLoading(false);
    });
    setSearchIndex(target ?? left?.reveal);
    if (left) searchFrame = requestAnimationFrame(() => {
      if (place().id !== next.id) return;
      restoringReading = false;
      holdReading();
      keepReading();
      setSearchIndex(undefined);
    });
    if (pane && done.conversation?.area === 'project') {
      if (pane === 'changes') showChanges(next.id);
      else showDetails(next.id);
    }
    if (done.conversation) askVersions(done.conversation.id);
    if (target !== undefined) searchFrame = requestAnimationFrame(() => {
      searchMark = thread?.querySelector<HTMLElement>(`[data-message-index="${target + offset}"]`) ?? undefined;
      if (!searchMark) return;
      searchMark.classList.add('search-focus');
      searchMark.focus({ preventScroll: true });
      const smooth = searchMark.closest<HTMLElement>('[data-motion]')?.dataset.motion === 'full' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      searchMark.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'instant' });
      lastScrollTop = thread?.scrollTop ?? 0;
      searchTimer = setTimeout(() => searchMark?.classList.remove('search-focus'), 1800);
      // Consume the reveal in App: the next automatic turn can recreate its RunBlock.
      setSearchIndex(undefined);
    });
    setChoice(next.id ? done.conversation?.choice ?? recall<Choice | undefined>(`faber.choice.${next.id}`, undefined) : undefined);
    if (done.conversation) queueMicrotask(() => restoreRejected(done.conversation!.id, done.conversation!.messages.at(-1)));
  };
  // The project worked in last, for a new conversation asked for where none is open; one whose folder is gone is left out.
  const lastProject = () => {
    const open = state().projects.filter((p) => p.state !== 'missing' && p.state !== 'disconnected');
    const latest = talks().filter((c) => !c.reason && open.some((p) => p.id === c.projectId)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return latest?.projectId ?? open[0]?.id;
  };
  const fresh = (next: Pick<Place, 'area' | 'projectId' | 'groupId'>) => {
    const group = next.area === 'chat' ? next.groupId ?? (next === place() ? groupForChat()?.id : undefined) : undefined;
    return group ? newGroupChat(group) : go({ area: next.area, projectId: next.projectId, id: undefined });
  };
  // New conversation as the person asks for it: the button, its key and the palette. On the Projects home there is nothing
  // to start one in, so it starts in a project or adds one; `fresh(place())` would go to the page already open.
  const focusComposer = () => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus();
  const newConversation = async () => {
    if (!noProject()) return fresh(place());
    const projectId = lastProject();
    if (projectId) return fresh({ area: 'project', projectId });
    setCatalogOpen(false); // A folder window closed without a choice leaves the home, not the page over it
    return addProject();
  };
  // "Use in a conversation" from the Catalog: a new one in the project last used, where the extras work, with the words ready to finish.
  const useFromCatalog = async (text: string) => {
    const projectId = place().projectId ?? lastProject();
    setCatalogOpen(false);
    await (projectId ? fresh({ area: 'project', projectId }) : fresh(place()));
    requestAnimationFrame(() => startMessage(text));
  };
  let temporaryStart = 0;
  const temporaryChat = async () => {
    const start = ++temporaryStart;
    const generation = historyGeneration;
    const id = await api.startTemporaryChat();
    if (generation !== historyGeneration || start !== temporaryStart) { await api.closeChat(id); return; }
    await go({ area: 'chat', id }, undefined, true);
    document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus();
  };
  // A session started in a terminal (parity F5) becomes this project's conversation, or opens the one it already is.
  const pickUpSession = async (projectId: string, session: CliSession) => {
    clearErrors();
    try {
      const id = await api.pickUp(projectId, session);
      await go({ area: 'project', projectId, id });
    } catch (err) {
      fail(err);
    }
  };
  // One object for the home's terminal list: the home does not get a new one on every state change.
  const fromTerminal = { list: api.cliSessions, onPick: (projectId: string, s: CliSession) => void pickUpSession(projectId, s) };
  const terminalHere = () => area() === 'project' && !!project() && state().vendors.length > 0;
  const [childUpdates, setChildUpdates] = createSignal<Record<string, Partial<Summary>>>({});
  const linkedConversations = () => state().conversations.map((c) => ({ ...c, ...childUpdates()[c.id] }));
  /** One beside another opens there: its main conversation on the stage, and itself in the column. */
  const openBeside = (c: Pick<Summary, 'id' | 'sideOf'>) => {
    const main = state().conversations.find((row) => row.id === c.sideOf);
    if (!main || main.reason) return;
    closeSettings();
    closeSide(false);
    sides.show(main.id, c.id);
    const there = place().id === main.id && current()?.id === main.id;
    return (there ? Promise.resolve() : go(openPlace(place(), main))).then(() => {
      if (current()?.id === main.id) showAside({ conversationId: main.id });
    });
  };
  const openSummary = (c: Summary) => {
    if (c.reason) return;
    if (mainOf(c)) return void openBeside(c);
    closeSettings();
    closeSide(false);
    void go(openPlace(place(), c));
  };
  // The palette's "…do projeto…" actions: the project's latest task, opened on what it changed or on its terminal. A project
  // with no task yet opens its home, where the first one starts.
  const openProjectTask = (projectId: string, pane: 'changes' | 'terminal') => {
    const latest = talks().filter((c) => c.projectId === projectId && !c.archived && !c.reason).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    closeSettings();
    closeSide(false);
    if (!latest) return void fresh({ area: 'project', projectId });
    if (pane === 'changes') panes[latest.id] = 'changes';
    void go(openPlace(place(), latest)).then(() => { if (pane === 'terminal') { setShellFor(latest.id); openTerminalTab(); } });
  };
  // A row of the running column: the area, the project and the conversation change together, so the crumb, the sidebar,
  // the composer and the next send all point at the same place. A conversation that is gone does nothing.
  const openRunning = (item: RunningItem) => {
    const row = state().conversations.find((c) => c.id === item.conversationId);
    if (!row) return;
    if (mainOf(row)) return openBeside(row);
    closeSettings();
    if (!docked()) closeColumn();
    return go(placeOfRunning(place(), item));
  };

  onMount(() => {
    const openRequested = (id: string) => {
      const conversation = state().conversations.find((c) => c.id === id);
      if (conversation) openSummary(conversation);
      else void api.open(id).then((found) => {
        if (found && mainOf(found)) return openBeside(found);
        if (found) { closeSettings(); closeSide(false); void go(openPlace(place(), found)); }
      }).catch(fail);
    };
    const requested = (event: Event) => openRequested((event as CustomEvent<string>).detail);
    window.addEventListener('faber:show-conversation', requested);
    const unlistenOpen = api.onShowConversation(openRequested).catch(() => () => {});
    onCleanup(() => { window.removeEventListener('faber:show-conversation', requested); void unlistenOpen.then((stop) => stop()); });
    const firstInstall = isFirstInstall(props.initial.settings, props.initial.conversations);
    void api.notesSeen().then(
      (seen) => {
        const due = whatsNew(NOTES, seen, firstInstall);
        if (due.remember !== undefined) void api.saveNotesSeen(due.remember).catch(() => {});
        setNotes(due.show);
      },
      () => {},
    );
    void api.updateStatus().then(setUpdate, () => {});
    const unlistenUpdate = api.onUpdate(setUpdate).catch(() => () => {});
    onCleanup(() => void unlistenUpdate.then((stop) => stop()));
    if (saved?.id && props.initial.conversations.some((c) => c.id === saved.id)) void go({ ...saved, area: saved.area ?? 'chat' });
    // The Catalog is a place too: it was open when Faber closed, so it opens again over the conversation.
    if ((saved as { catalog?: boolean } | undefined)?.catalog) setCatalogOpen(true);
    const revision = asksRevision;
    void api.asks().then((list) => { if (revision === asksRevision) receiveAsks(list); }).catch(() => {});
    const stopFollowing = watchSystem();
    // The restored conversation is already opening (`go` above), so what the inbox held since the page started is kept for
    // its snapshot and nothing is lost between the two.
    props.inbox.take((e) => {
      if (e.type === 'lagged') {
        // A replacement engine starts its revisions over; keep the renderer and its unsaved drafts alive.
        store.reset();
        setChildUpdates({});
        setState((s) => ({ ...s, background: undefined }));
        void api.draftDirty(dirtyCount() > 0).catch(() => {});
        void refresh(true).catch(fail);
        const revision = ++asksRevision;
        void api.asks().then((list) => { if (revision === asksRevision) receiveAsks(list); }).catch(() => {});
        void go(place());
      }
      if (e.type === 'asks') { asksRevision++; receiveAsks(e.asks); }
      // The AI shows the person a panel (`show_panel`, run at once in Full access, else after the person allows it).
      if (e.type === 'showPanel') {
        if (e.panel === 'catalog') { closeSide(false); setFocus(false); setCatalogOpen(true); }
        else if (SECTION_NAMES.includes(e.panel)) openSettings(e.panel as Section);
      }
      if (e.type === 'background') setState((s) => !s.background || e.revision > s.background.revision ? { ...s, background: { revision: e.revision, items: e.items } } : s);
      if (e.type === 'commands' && (e.conversationId === current()?.id || !commandVendor() || e.vendor === commandVendor())) {
        setCommandsVersion((n) => n + 1);
      }
      if (e.type === 'list') { setChildUpdates({}); void refresh(); void rereadCopy(); }
      if (e.type === 'saveFailed') setSaveError(failureText({ key: e.key }));
      if (e.type === 'usage') {
        const groups = e.vendors.find((v) => v.vendor === 'gemini')?.windows;
        setQuotas((current) => {
          const missing = Object.keys(current).filter((key) => current[key].vendor === 'gemini' && !groups?.some((w) => w.name === current[key].window));
          if (!missing.length) return current;
          const next = { ...current };
          for (const key of missing) delete next[key];
          return next;
        });
        setState((s) => ({ ...s, usage: e.vendors }));
      }
      if (e.type === 'settings') setState((s) => ({ ...s, settings: e.settings }));
      if (e.type === 'localModel') setLocalStatus(e.status);
      if (e.type === 'localDownload') heardLocalDownload(e.download);
      if (e.type === 'message' && e.message.role === 'assistant') {
        const row = state().conversations.find((c) => c.id === e.conversationId && c.startedBy === current()?.id);
        if (row) {
          const message = e.message;
          const line = (message.now || message.text?.trim().split('\n').filter(Boolean).at(-1) || '').slice(0, 200);
          setChildUpdates((held) => ({ ...held, [row.id]: { childLine: line || row.childLine, childChoice: message.vendor ? { vendor: message.vendor, model: message.model } : row.childChoice } }));
        }
      }
      // A reply on a model the list does not have means the CLI knows more than the picker: read the lists again, once per model.
      if (e.type === 'message' && e.message.role === 'assistant' && e.message.vendor === 'codex' && e.message.model
        && Date.now() - (askedModels.get(e.message.model) ?? 0) > 11 * 60_000 && !state().models?.some((m) => m.id === e.message.model)) {
        askedModels.set(e.message.model, Date.now());
        void api.setupCheck('codex').catch(() => {});
      }
      if (e.type === 'message' || e.type === 'queue') {
        const pending = pendingSends().get(e.conversationId);
        if (pending && !pending.echoed &&
          (e.type === 'message' ? e.message.role === 'user' && !e.message.wake && !pending.known.has(e.message.id)
            : e.queued.some((q) => !q.wake && !pending.known.has(q.id)))) {
          setPendingSends((sends) => new Map(sends).set(e.conversationId, { ...pending, echoed: true }));
        }
      }
      if (e.type === 'message') restoreRejected(e.conversationId, e.message.role === 'assistant' ? e.message : undefined);
      if (e.type === 'quota') setQuotas((q) => withQuota(q, e));
      if (e.type === 'message' && opening.hear(e.conversationId, e.message) === 'apply') {
        const open = current();
        const m = open?.id === e.conversationId ? whole(open.messages.find((x) => x.id === e.message.id), e.message) : undefined;
        if (m) {
          applied++;
          setCurrent((c) => (c?.id === e.conversationId ? upsert(overEcho(c, m), m) : c));
        } else if (open?.id === e.conversationId) refetch(open.id, e.message.id);
      }
      sides.hear(e);
      if (e.type === 'asides') heardAsides(e.conversationId, e.asides);
      if (e.type === 'queue') {
        setCurrent((c) => (c?.id === e.conversationId ? { ...c, queued: e.queued } : c));
      }
      if (e.type === 'context') {
        setHeardContext((h) => ({ ...h, [e.conversationId]: e.context ?? undefined }));
        setCurrent((c) => (c?.id === e.conversationId ? { ...c, context: e.context ?? undefined } : c));
      }
      if (e.type === 'contextParts') heardParts(e.conversationId, e.parts);
      if (e.type === 'access') setCurrent((c) => (c?.id === e.conversationId ? { ...c, access: e.own ? { level: e.level } : undefined, allowAlways: e.always } : c));
      if (e.type === 'plan') {
        if (opening.id === e.conversationId) planHeard.plan = { id: e.conversationId, plan: e.plan ?? undefined };
        setCurrent((c) => (c?.id === e.conversationId ? { ...c, plan: e.plan ?? undefined } : c));
      }
    });
    // Any key in a text field holds the running column back for a moment, whether or not the text changed (the arrows
    // move the caret), and so does an input method that is composing.
    const typing = (e: Event) => {
      if (!(e.target instanceof Element && e.target.matches(TYPING))) return;
      if (e.type === 'compositionstart') composing = true;
      if (e.type === 'compositionend') composing = false;
      autoOpen.typed(Date.now());
    };
    const holdPointer = (e: PointerEvent) => {
      if (!e.isTrusted) return;
      heldPointers.add(e.pointerId);
      clearTimeout(retry);
    };
    const releasePointer = (e: PointerEvent) => {
      if (!e.isTrusted || (e.type === 'pointerover' && e.buttons !== 0) || !heldPointers.delete(e.pointerId)) return;
      autoOpen.typed(Date.now());
      consider();
    };
    const releasePointers = () => {
      if (!heldPointers.size) return;
      heldPointers.clear();
      autoOpen.typed(Date.now());
      consider();
    };
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      // A first-run step and a tutorial card are modal: their own buttons are the only way on, so Esc, Ctrl N, Ctrl , and
      // Ctrl . do nothing (the card handles its own keys, ui/Tutorial.tsx).
      if (step() || tourOpen()) {
        if (pressedAny(e)) e.preventDefault();
        if (step() && e.key === 'Tab' && !ctrl && !e.altKey) keepFocusIn(e, document.querySelector<HTMLElement>('.fr-stage'));
        return;
      }
      const inShell = !settingsOpen() && !setupOpen();
      if (pressed(e, 'model') && inShell && !catalogOpen() && !trapped() && !sideOverlay() && !e.defaultPrevented && !e.isComposing) {
        if (openModelMenu()) {
          e.preventDefault();
          return;
        }
      }
      if (pressed(e, 'access') && inShell && !catalogOpen() && !trapped() && !sideOverlay() && !e.defaultPrevented && !e.isComposing) {
        if (openAccessMenu()) {
          e.preventDefault();
          return;
        }
      }
      if (e.key === 'Tab' && !ctrl && !e.altKey) {
        if (!inShell) {
          if (setupOpen()) keepFocusIn(e, document.querySelector<HTMLElement>('.fr-stage'));
        } else if (sideOverlay()) keepFocusIn(e, sideEl);
        else if (trapped()) keepFocusIn(e, column);
      }
      if (pressed(e, 'new')) {
        e.preventDefault();
        closeSettings();
        opener = undefined; // the new conversation's composer takes focus, not the control that opened the cards
        setSetupOpen(false);
        closeSide(false);
        // A modal column would leave the new conversation's composer out of reach.
        if (trapped()) {
          setColumnOpen(false);
          setByUser(false);
        }
        void newConversation().then(focusComposer).catch(fail);
      }
      if (pressed(e, 'settings')) openSettings();
      if (pressed(e, 'focus')) {
        e.preventDefault();
        if (inShell) toggleSidebar();
      }
      if (pressed(e, 'running')) {
        e.preventDefault();
        // Settings and the account cards replace the shell: the column is not on screen to toggle.
        if (inShell && !catalogOpen()) toggleColumn();
      }
      if (pressed(e, 'aside')) {
        e.preventDefault();
        if (inShell && !catalogOpen() && canAside()) toggleAside();
      }
      if (pressed(e, 'changes')) {
        e.preventDefault();
        if (inShell && !catalogOpen() && current()?.id === place().id && hasChanges()) toggleChanges();
      }
      if (pressed(e, 'browser')) {
        e.preventDefault();
        if (inShell && !catalogOpen() && canBrowse()) void toggleSite();
      }
      for (const [id, area] of [['chat', 'chat'], ['projects', 'project']] as const) {
        if (!pressed(e, id)) continue;
        e.preventDefault();
        if (inShell) void switchArea(area).then(() => landOnPage('.composer textarea', 'main h1'));
      }
      if (pressed(e, 'catalog')) {
        e.preventDefault();
        if (!inShell) return;
        closeSettings();
        closeSide(false);
        setFocus(false);
        setCatalogOpen(true);
        queueMicrotask(() => landOnPage('.catalog-ask input'));
      }
      for (const [id, dir] of [['previous', -1], ['next', 1]] as const) {
        if (!pressed(e, id)) continue;
        // Option with an arrow moves the caret by paragraph on a Mac: in a text box it stays that.
        if (mac && e.target instanceof Element && e.target.matches(TYPING)) continue;
        e.preventDefault();
        const apart = new Set((state().groups ?? []).flatMap((g) => g.conversationIds));
        const to = inShell && !catalogOpen() ? neighbour(talks(), place(), dir, Date.now(), apart, new Set(openFolded())) : undefined;
        if (to) openSummary(to);
      }
      if (e.key === 'Escape') {
        if (peeking() && inShell) return closePeek();
        if (sideOverlay() && inShell) return closeSide();
        // A column the user opened over the stage is modal; one that opened itself answers Esc only while focus is in it.
        if (inShell && colShown() && (trapped() || column?.contains(document.activeElement))) return closeColumn();
        if (setupOpen()) closeSetup();
        else closeSettings();
        setSaveError(undefined);
      }
    };
    const watchFocus = (e: FocusEvent) => {
      if (!tourOpen() && e.target instanceof HTMLElement) lastFocus = new WeakRef(e.target);
    };
    const onWindowFocus = () => void refresh().catch(() => {});
    document.addEventListener('focusin', watchFocus);
    const typingEvents = ['keydown', 'input', 'compositionstart', 'compositionupdate', 'compositionend'];
    for (const type of typingEvents) window.addEventListener(type, typing, true);
    window.addEventListener('pointerdown', holdPointer, true);
    window.addEventListener('pointerup', releasePointer, true);
    window.addEventListener('pointercancel', releasePointer, true);
    // Returning without a held button clears a release that happened outside the window.
    window.addEventListener('pointerover', releasePointer, true);
    window.addEventListener('blur', releasePointers);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('keydown', onKey);
    onCleanup(() => {
      stopFollowing();
      props.inbox.take(undefined);
      clearTimeout(retry);
      heldPointers.clear();
      for (const type of typingEvents) window.removeEventListener(type, typing, true);
      window.removeEventListener('pointerdown', holdPointer, true);
      window.removeEventListener('pointerup', releasePointer, true);
      window.removeEventListener('pointercancel', releasePointer, true);
      window.removeEventListener('pointerover', releasePointer, true);
      window.removeEventListener('blur', releasePointers);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', watchFocus);
    });
  });

  // The tray (menu, tooltip, notification) lives outside the page, so the shell gets its words from here. It keeps
  // them while the window is closed.
  createEffect(
    on(
      lang,
      () =>
        void api
          .setShellTexts({
            open: t('tray.open'),
            quit: t('tray.quit'),
            running: templates('tray.running'),
            needsYou: templates('tray.needsYou'),
            notify: templates('tray.notify').other,
            notifyMany: templates('tray.notifyMany').other,
            quitAsk: t('tray.quitAsk'),
            quitKeep: t('tray.quitKeep'),
            closedNote: t('tray.closedNote'),
            stopped: Object.fromEntries(STOPS.map((why) => [why, templates(`tray.stopped.${why}`).other])),
          })
          .catch(() => undefined),
    ),
  );

  // Follow the answer while it streams, unless the user scrolled up to read.
  createEffect(
    on(current, () => {
      if (thread && stick && !restoringReading) followTail(thread);
    }),
  );

  // Opening or closing a step is reading: the thread stops following the reply, so the row stays under the pointer while
  // the reply grows below it (W1). Scrolling back to the end follows again.
  const openedHere = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest('article [aria-expanded]')) return;
    stick = false;
    keepReading();
  };

  const onScroll = (el: HTMLDivElement) => {
    if (restoringReading) return;
    const top = el.scrollTop;
    const moved = top !== lastScrollTop;
    const below = el.scrollHeight - top - el.clientHeight;
    const end = until();
    if (below < 40 && (end === undefined || end >= (current()?.messages.length ?? 0))) stick = true;
    else if (top < lastScrollTop - 1) stick = false;
    lastScrollTop = top;
    if (moved || !reading || stick) keepReading();
    if (below < 400 && end !== undefined) {
      const total = current()?.messages.length ?? 0;
      const next = Math.min(end + PAGE, total);
      const start = Math.max(from(), next - KEEP);
      // Later messages appear below; past KEEP the earliest drawn ones go, and what the user is reading stays in place:
      // the first row that stays and reaches the view is measured before and after.
      const earlier = current()?.earlier ?? 0;
      const edge = el.getBoundingClientRect().top;
      const held = start > from() ? [...el.querySelectorAll<HTMLElement>('[data-message-index]')]
        .find((node) => Number(node.dataset.messageIndex) - earlier >= start && node.getBoundingClientRect().bottom > edge) : undefined;
      const was = held?.getBoundingClientRect().top;
      batch(() => {
        setUntil(next < total ? next : undefined);
        setFrom(start);
      });
      if (held && was !== undefined) {
        el.scrollTop += held.getBoundingClientRect().top - was;
        lastScrollTop = el.scrollTop;
      }
    }
    if (el.scrollTop < 400 && from() > 0) {
      // The earlier messages appear above; keep what the user is reading in place.
      const before = el.scrollHeight;
      const point = reading;
      // Keep the search marker on its logical message while the visible window grows.
      const marked = searchMark?.classList.contains('search-focus');
      const focused = searchMark === document.activeElement;
      const searchAt = marked || focused ? searchMark?.dataset.messageIndex : undefined;
      setFrom((f) => Math.max(0, f - PAGE));
      dropBelow();
      if (searchAt !== undefined) {
        searchMark?.classList.remove('search-focus');
        searchMark = el.querySelector<HTMLElement>(`[data-message-index="${searchAt}"]`) ?? undefined;
        if (marked) searchMark?.classList.add('search-focus');
        if (focused) searchMark?.focus({ preventScroll: true });
      }
      // Focusing a reused row can change its rendered geometry; restore the viewport afterwards.
      if (point) restoreReading(el, point, current()?.messages ?? [], current()?.earlier);
      else el.scrollTop += el.scrollHeight - before;
      lastScrollTop = el.scrollTop;
    } else if (el.scrollTop < 400 && current()?.earlier && !loading()) {
      if (below >= 40) stick = false;
      void loadOlder();
    }
  };

  // A saved choice that is no longer in the list (a model the account dropped, or the old generic ChatGPT entry)
  // falls back to Auto without forgetting it, so it comes back if the model does.
  // A project may start its new conversations with a model and access of its own.
  const projectStart = () => (area() === 'project' && !place().id ? state().projects.find((p) => p.id === projectId())?.starts : undefined);
  const picked = (): Choice => availableChoice(options(), choice() ?? (!current()?.messages.length ? projectStart()?.choice ?? state().settings.defaultModel : undefined));

  // The model the person saved that is no longer offered: the chip shows Auto, so the engine is told Auto too and Faber's own turns
  // never run the missing one. The line beside the chip says why, until the conversation is opened again.
  // Gone only once that vendor is connected and its list has loaded: Codex's models arrive after the window opens.
  const goneModel = createMemo(() => {
    const saved = choice();
    if (!current()?.messages.length || !saved || saved.vendor === 'auto' || picked().vendor !== 'auto') return undefined;
    const listed = saved.vendor === 'codex' ? !!state().models?.length : true;
    return (saved.vendor === 'local' || state().vendors.includes(saved.vendor)) && listed ? saved.model : undefined;
  });
  let toldAuto = '';
  createEffect(() => {
    const id = current()?.id;
    const gone = goneModel();
    if (!id || !gone || current()?.temporary || current()?.choice?.vendor === 'auto' || toldAuto === `${id}|${gone}`) return;
    toldAuto = `${id}|${gone}`;
    void api.setChoice(id, { vendor: 'auto' }).catch(() => { toldAuto = ''; });
  });
  const pickChoice = (c: Choice) => {
    setChoice(c);
    const open = current();
    if (open && !open.temporary) remember(`faber.choice.${open.id}`, c);
    // The engine's stored choice is the one source of truth: Faber's own turns read it too.
    if (open?.messages.length) void api.setChoice(open.id, c).catch((err) => setSaveError(failureText(err)));
  };

  const target = () => ({ area: area(), projectId: area() === 'project' ? projectId() : undefined });

  const send = async (draft: Draft) => {
    setQueuedNotice(undefined);
    // Faber's side questions never reach the conversation, including the fixed recap question.
    const words = /^\/recap$/i.test(draft.text.trim()) ? t('aside.recapQuestion') : btw(draft.text);
    if (words !== undefined && current() && !current()!.temporary) {
      showAside({ conversationId: current()!.id });
      if (words || draft.images.length || draft.files.length) void sides.send({ ...draft, text: words });
      return;
    }
    const side = draft.images.length || draft.files.length ? undefined : words;
    if (side !== undefined) {
      showAside({ conversationId: current()?.id, question: answered(current()) ? side : undefined });
      // Before the agent has answered there is nothing to ask about: the words go back in the box, and the tab says when.
      // (after the box has emptied itself for the send).
      if (!answered(current())) queueMicrotask(() => restore?.(draft));
      return;
    }
    // A message about a helper (task 130) names it once, in front of the person's words.
    const aim = helperTarget()?.conversationId === current()?.id ? helperTarget() : undefined;
    // A failed send gives the box back the person's own words, the line above it still there.
    const outgoing = aim ? { ...draft, text: t('agent.tellAbout', { title: aim.about }) + draft.text } : draft;
    // The place is taken once: the message, and the conversation it opens, belong to the place it was written in.
    const at = place();
    const privateChat = temporary();
    const chosen = picked();
    let pendingKey = composerKey();
    if (pendingSends().has(pendingKey)) return;
    const discarded = attachmentDiscardVersion(pendingKey);
    const before = current();
    const known = new Set([...(before?.messages ?? []), ...(before?.queued ?? [])].map(({ id }) => id));
    setPendingSends((sends) => new Map(sends).set(pendingKey, { draft: outgoing, known, echoed: false }));
    // Written while an answer runs, the message is queued or handed to that answer: it is the engine's to keep, so a
    // rejected answer must not put it back in the box.
    const alongside = engineBusy();
    let accepted = false;
    clearErrors();
    clearSearch();
    setUntil(undefined);
    setFrom(Math.max(0, (current()?.messages.length ?? 0) - PAGE));
    stick = true;
    // In an open conversation with nothing at work, the words and a reply at work show before the engine answers
    // (ui/optimistic.ts); the engine's own messages then take their places, and a refused send takes them away.
    const open = current();
    const echo = !alongside && !!open && open.id === at.id && open.messages.length > 0;
    // The echo already stands in the thread; the preview is for a new chat or a message queued alongside.
    if (echo) setPendingSends((sends) => new Map(sends).set(pendingKey, { draft: outgoing, known, echoed: true }));
    try {
      if (echo) setCurrent(echoed(open, outgoing.text, draft.images));
      const draftKey = composerKey();
      const access = current()?.id ? undefined : draftAccess()?.key === draftKey ? draftAccess()!.mode : projectStart()?.access;
      const id = await api.send({
        conversationId: before?.id,
        area: at.area,
        projectId: at.area === 'project' ? at.projectId : undefined,
        text: outgoing.text,
        images: draft.images,
        files: draft.files,
        choice: chosen,
      }, access);
      if (access && draftAccess()?.key === draftKey) setDraftAccess(undefined);
      const key = `faber.choice.${id}`;
      if (!privateChat) remember(key, place() === at ? picked() : recall<Choice>(key, chosen));
      accepted = true;
      if (privateChat && place() !== at) return;
      if (aim && helperTarget() === aim) dropHelperTarget();
      if (!alongside) held.set(id, { draft: outgoing });
      const moved = place() === at && id !== opening.id;
      if (moved) {
        setPendingSends((sends) => {
          const next = new Map(sends);
          const pending = next.get(pendingKey);
          next.delete(pendingKey);
          // The thread may already hold the message: then the bubble stands and the preview must not draw.
          if (pending) next.set(id, { ...pending, echoed: pending.echoed || (current()?.id === id && !!current()?.messages.some((m) => m.role === 'user' && !m.wake && !known.has(m.id))) });
          return next;
        });
        pendingKey = id;
        await go({ ...at, id });
      }
      const sent = moved && current()?.id === id ? current() : place() === at ? await api.open(id) : undefined;
      if (echo) setCurrent((c) => (c?.id === id ? settled(c, sent ?? undefined, open) : c));
      if (!alongside) {
        const reply = sent?.messages.at(-1);
        const tracked = held.get(id) ?? { draft: outgoing };
        tracked.reply = reply?.id;
        held.set(id, tracked);
        restoreRejected(id, reply);
      }
    } catch (err) {
      failInThread(err);
      if (echo) setCurrent((c) => (c && c.id === open?.id ? settled(c, undefined, open) : c));
      if (!accepted && !(composerKey() === pendingKey && restore?.(draft)) && !privateChat) {
        void keepRefusedDraft(pendingKey, draft, discarded).catch(fail);
      }
    } finally {
      setPendingSends((sends) => {
        const next = new Map(sends);
        next.delete(pendingKey);
        return next;
      });
    }
  };

  const branch = async (messageId: string, text: string, picked: Choice) => {
    const c = current();
    if (!c) return;
    const at = place();
    clearErrors();
    try {
      const id = await api.branch({ conversationId: c.id, messageId, text, choice: picked });
      if (!c.temporary) remember(`faber.choice.${id}`, picked);
      await go({ ...at, id }, undefined, !!c.temporary);
    } catch (err) {
      fail(err);
    }
  };
  // "Branch from here" on an answer: the new conversation opens with nothing sent, the composer's choice kept for it.
  const [requestWork, setRequestWork] = createSignal<RequestWorkView>();
  const summaryDestinations = () => state().projects.filter((p) => p.id !== current()?.projectId && !p.paused && p.state !== 'missing' && p.state !== 'disconnected');
  const branchHere = async (messageId: string) => {
    const c = current();
    if (!c) return;
    const at = place();
    clearErrors();
    try {
      const id = await api.branchHere(c.id, messageId);
      if (!c.temporary) remember(`faber.choice.${id}`, picked());
      await go({ ...at, id }, undefined, !!c.temporary);
    } catch (err) {
      fail(err);
    }
  };

  // Saves run one at a time, so each is built from what the one before stored and answers in order.
  const inTurn = inOrder();
  // The page changes only after the save succeeded. A refusal or a failed write keeps it as it was and says why.
  const persist = async (patch: Saved): Promise<boolean> => {
    setSaveError(undefined);
    try {
      const saved = await saveAndApply(patch, api.saveSettings);
      setState((s) => ({ ...s, settings: saved.settings, look: saved.look }));
      if (patch.language !== undefined) useLanguage(saved.settings.language);
      return true;
    } catch (err) {
      setSaveError(failureText(err));
      return false;
    }
  };
  // A stricter access or web-search choice stops the replies under way (the engine does it in the same save), so with any
  // working it waits for one explicit answer instead of ending a long run without a word. `live` counts what it would stop.
  const [stopAsk, setStopAsk] = createSignal<{ live: () => number; answer: (yes: boolean) => void }>();
  // Making Full access the default for new conversations asks once (board F08); a conversation's own chip asks in itself.
  const [fullAsk, setFullAsk] = createSignal<(yes: boolean) => void>();
  const defaultMode = (): PermissionMode => state().settings.permissions ?? 'dontAsk';
  const [savingSettings, setSavingSettings] = createSignal(0);
  // The save in flight shows "Saving" (not the wait for the stop question).
  const saving = (save: Promise<boolean>) => {
    setSavingSettings((count) => count + 1);
    return save.finally(() => setSavingSettings((count) => count - 1));
  };
  const saveSettings = async (patch: Saved): Promise<boolean> => {
    stopAsk()?.answer(false);
    fullAsk()?.(false);
    if (patch.permissions === 'dontAsk' && defaultMode() !== 'dontAsk' && !(await new Promise<boolean>((done) => setFullAsk(() => (yes: boolean) => {
      setFullAsk(undefined);
      done(yes);
    })))) return false;
    if (!liveTurns() || !stricterPick(patch, state().settings)) return saving(inTurn(() => persist(patch)));
    return new Promise((done) => setStopAsk({ live: liveTurns, answer: (yes) => {
      setStopAsk(undefined);
      // Judged again at the answer: what is saved now may already be as strict, and a reply may have ended meanwhile.
      done(yes && stricterPick(patch, state().settings) ? saving(inTurn(() => persist(patch))) : false);
    } }));
  };
  // Extension developer mode (R616) reaches the browser's bar and panel as saved; the panel's switch saves it like Settings.
  createEffect(() => setExtensionMode({ on: state().settings.extensionDevMode === true, save: (on) => saveSettings({ extensionDevMode: on }) }));
  createEffect(() => {
    const ask = fullAsk();
    if (!ask) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') ask(false); };
    window.addEventListener('keydown', key);
    onCleanup(() => window.removeEventListener('keydown', key));
  });
  // The question is for the moment it was asked: Escape or leaving Settings keeps things as they were, and with nothing left
  // to stop the choice simply applies.
  createEffect(() => {
    const ask = stopAsk();
    if (!ask) return;
    if (!ask.live()) return ask.answer(true);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') ask.answer(false); };
    window.addEventListener('keydown', key);
    onCleanup(() => window.removeEventListener('keydown', key));
  });

  // A page shortcut or command takes away the box it was pressed in: focus lands on the new page, never on the body.
  const landOnPage = (...targets: string[]) => {
    // A control that stays on screen keeps it. The box under the Catalog stays mounted, so it counts as gone.
    if (sideEl?.contains(document.activeElement)) return;
    for (const selector of targets) {
      const at = document.querySelector<HTMLElement>(selector);
      if (!at) continue;
      if (at.matches('h1')) at.tabIndex = -1;
      return at.focus();
    }
  };
  const switchArea = (next: Place['area']) => {
    closeSettings();
    return fresh({ area: next, projectId: projectId() });
  };
  const addProject = async () => {
    const project = await api.addProject();
    if (project) {
      closeSide(false);
      await fresh({ area: 'project', projectId: project.id });
    }
  };
  const openProjects = (projects: Project[]) => {
    if (!projects.length) return;
    closeSide(false);
    void fresh({ area: 'project', projectId: projects[0].id });
  };
  const [resuming, setResuming] = createSignal(false);
  const resumeProject = (id: string) => {
    if (resuming()) return;
    setResuming(true);
    clearErrors();
    void mutate.run(projectPaused(id, false), () => api.projectPause(id, false)).catch(fail).finally(() => setResuming(false));
  };
  /** Above the message box while the project is paused: a message is refused until it goes on, and this is where it goes on. */
  const pausedLine = () => (
    <Show when={project()?.paused && project()}>
      {(p) => (
        <div class="archived-bar paused-bar" role="status">
          <span>{t('projects.pausedLine')}</span>
          <button type="button" class="btn" disabled={resuming()} onClick={() => resumeProject(p().id)}>{t('projects.resume')}</button>
        </div>
      )}
    </Show>
  );
  const findProjectFolder = (id: string) => attempt(async () => {
    await api.repointProject(id);
    await refresh();
  });
  const removeProjectFromFaber = (id: string) => attempt(async () => {
    await mutate.run(withoutProject(id), () => api.removeProject(id));
    forgetProject(id);
    if (projectId() === id) void fresh({ area: 'project', projectId: undefined });
  });
  const dismissUncleanExit = () => {
    setState((s) => ({ ...s, uncleanExit: undefined }));
    void api.dismissUncleanExit().catch(() => {});
  };
  const openLogFolder = () => attempt(api.openLogFolder);
  const retryRemovedDrafts = async () => {
    if (retryingDraftRemoval()) return;
    setRetryingDraftRemoval(true);
    try {
      if (!await retryDraftRemovals()) setSaveError(t('composer.draftRemoveFailed'));
      else if (saveError() === t('composer.draftRemoveFailed')) setSaveError(undefined);
    } catch { setSaveError(t('composer.draftRemoveFailed')); }
    finally { setRetryingDraftRemoval(false); }
  };
  onMount(() => void retryRemovedDrafts());

  /** Deletes a conversation; answers what would be lost when its copy holds work found nowhere else and the person must say so first. */
  const remove = async (id: string, discard = false): Promise<Unsaved | undefined> => {
    try {
      await mutate.run(withoutConversation(id), () => api.remove(id, discard));
    } catch (err) {
      const { key, detail: files, data } = failureOf(err);
      if (key === 'error.copy.unsaved') return { ...(data as Unsaved | undefined), files };
      setSaveError(failureText(err));
      return;
    }
    try { localStorage.removeItem(`faber.choice.${id}`); } catch { /* Storage can be unavailable. */ }
    if (opening.id === id) void fresh(place());
    const forgotten = await Promise.all([id, `aside.${id}`].map((key) => forgetDraft(key).catch(() => false)));
    if (forgotten.some((ok) => !ok)) setSaveError(t('composer.draftRemoveFailed'));
  };

  // The Claude models this conversation's replies came from: they give the menu rows their versions.
  const options = createMemo(() => (lang(), modelOptions(state().vendors, state().models, state().antigravityModels, state().localModels)));
  createEffect(() => noteProfiles(state().profiles));
  createEffect(() => noteLocal(state().localModels));
  createEffect(() => noteAntigravity(state().antigravityModels));
  // Only for a window that heard nothing yet: what the model says by itself is always newer.
  createEffect(() => { const now = state().localStatus; if (now && !untrack(localStatus)) setLocalStatus(now); });
  const project = () => state().projects.find((p) => p.id === projectId());
  // Faber's checks of the last reply (R146), and a compaction, keep the conversation at work: what is written waits for them, and Stop ends them.
  const engineBusy = () => {
    const last = current()?.messages.at(-1);
    // A working row in the running list that waits for no quota is the engine saying it is at work: an answer, Faber's checks, or a compaction.
    return last?.status === 'streaming' || last?.checks?.state === 'running' || items().some((i) => i.conversationId === current()?.id && i.state === 'working' && !i.waitUntil && !i.waitingOn);
  };
  // What the composer shows: Stop ends the work; once the agent finished (only the CLI's turn is closing) it reads Send, and what is
  // written then waits in the queue like any message written while the engine is busy.
  const busy = () => stopOffered(engineBusy(), every(), current()?.id);
  // The reply that keeps a conversation at work, open or not: what a pressed Stop waits to see the end of.
  followStops((id) => items().find((i) => i.conversationId === id && i.state === 'working' && !i.waitUntil && !i.waitingOn)?.turnId
    ?? (current()?.id === id && engineBusy() ? current()!.messages.at(-1)?.id : undefined));
  // As the running column's head button (R250): any open conversation; before its first answer the tab says to ask once the
  // agent has answered. A boolean memo, so streaming updates never touch the lists that read it.
  const canAside = createMemo(() => !!current());
  /** The conversation on the stage can have another beside it. */
  const canSide = () => !!current() && !current()!.temporary && current()!.id === place().id && !newChat() && !orphan();
  // "Send now" works while an answer streams (the engine hands the message to its turn, or puts it first); Faber's own checks
  // keep it hidden, as Stop is what ends them.
  const checking = () => engineBusy() && current()?.messages.at(-1)?.status !== 'streaming';
  // "Keep going" (R199): a project conversation under way can go on by itself. The engine keeps the switch; the list says it.
  const keepGoing = () => {
    const c = current();
    if (area() !== 'project' || !c?.messages.length) return undefined;
    return state().conversations.some((s) => s.id === c.id && s.keepGoing);
  };
  // Poor quota is asked about before keep going turns on, and said on screen while it is on (ui/keep-going.ts).
  const keepGoingWarn = createMemo(() => {
    const c = current();
    if (keepGoing() === undefined || !c) return undefined;
    const usage = mayGoTo(state().usage ?? [], c.access?.level ?? defaultMode(), state().projects.find((p) => p.id === c.projectId)?.limits?.requirePublishApproval);
    return keepGoingWarning(usage, items().find((r) => r.conversationId === c.id));
  });
  const [askKeepGoing, setAskKeepGoing] = createSignal(false);
  createEffect(on(shownId, () => setAskKeepGoing(false)));
  const setKeepGoing = (value: boolean) => {
    setAskKeepGoing(false);
    const id = current()?.id;
    // The chip turns at once and goes back if the engine refuses (ui/optimistic.ts).
    if (id) void mutate.run(keptGoing(id, value), () => api.keepGoing(id, value)).catch((err) => setSaveError(failureText(err)));
  };
  // An archived conversation, by the person or its own agent: once its reply ends, one line in place of the composer brings it back.
  const archived = () => !!place().id && state().conversations.some((s) => s.id === place().id && s.archived);
  const unarchive = () => {
    const id = place().id;
    if (id) void mutate.run(archivedPatch(id, false), () => api.archive(id, false)).catch((err) => setSaveError(failureText(err)));
  };
  // A conversation of a project that is gone from Faber (its folder was removed) still opens, to be read: its words, and a line where the composer was.
  const orphan = () => area() === 'project' && !!place().id && !project();
  // With no AI, Projects says what Chat says ("No AI connected") instead of offering a folder nothing could work in.
  const noProject = () => area() === 'project' && !project() && !orphan();
  const needsProject = () => noProject() && state().vendors.length > 0;
  // The new conversation of a chat with a connected AI is the one place the effects of a look appear.
  const newChat = () => !loading() && !groupPage() && (area() === 'chat' || !!project()) && state().vendors.length > 0 && !current()?.messages.length && !current()?.rewindNotice;
  const showDock = () => !newChat() && !needsProject() && state().vendors.length > 0;
  // A new conversation the user is in, not a remembered one that is still on its way: the tutorial would open over it and
  // vanish when its messages arrive.
  const startsFresh = () => newChat() && !loading() && !place().id;
  // Opening an orphaned conversation puts focus on its words: there is no box to take it, and the page is not a place for it.
  createEffect(on(() => orphan() && !loading() && !!current()?.messages.length && current()?.id, (id) => { if (id) queueMicrotask(() => thread?.focus({ preventScroll: true })); }));
  // An installed CLI is not a connected account: the tutorial waits for the CLI itself to say it is signed in. It asks
  // again when the installed ones change and when the account cards or a first-run step close.
  const [composerAccounts, setComposerAccounts] = createSignal<ComposerAccounts>({});
  const signedIn = () => Object.values(composerAccounts()).filter((status) => status === 'signedIn').length;
  const wantsTour = createMemo(() => state().settings.tutorialDone === false && !tourEnded());
  const installed = createMemo(() => state().vendors.join());
  let asked = 0;
  let checkedAccounts: string | undefined;
  const checkComposerAccounts = () => {
    const key = installed();
    if (checkedAccounts === key) return;
    checkedAccounts = key;
    const mine = ++asked;
    // One missing from the list is asked too: it may be signed out, or still being checked, rather than not installed.
    void Promise.all((['claude', 'codex', 'gemini'] as const).map((v) => api.setupCheck(v).then((c) => [v, c.installed ? c.account : 'notInstalled'] as const, () => [v, 'unknown'] as const))).then((answers) => {
      if (mine === asked && installed() === key) setComposerAccounts(Object.fromEntries(answers));
    });
  };
  createEffect(() => {
    const covered = !!step() || setupOpen() || settingsOpen();
    if (covered) {
      checkedAccounts = undefined;
      asked++;
      return;
    }
    if (wantsTour()) checkComposerAccounts();
  });
  // The tutorial starts at the new conversation, with an AI connected, when the first run asked for it.
  const tourOpen = createMemo(() =>
    tutorialDue({
      tutorialDone: state().settings.tutorialDone,
      vendors: state().vendors.length > 0 ? signedIn() : 0,
      onNewChat: startsFresh(),
      covered: !!step() || setupOpen() || settingsOpen(),
      endedHere: tourEnded(),
    }),
  );
  // Finishing or skipping saves `tutorialDone`. If that save fails the tutorial still ends for this window, and may show
  // once more at the next launch. Focus goes back to where it was before the tutorial began, or to the composer.
  const endTour = () => {
    setTourEnded(true);
    void saveSettings({ tutorialDone: true });
    const was = lastFocus?.deref();
    const back = was?.isConnected ? was : document.querySelector<HTMLElement>('.composer textarea');
    back?.focus();
  };
  // The screen of what changed comes before anything else, once the first run and the tutorial are not in the way.
  const notesOpen = () => notes().length > 0 && !step() && !tourOpen();
  const closeNotes = () => {
    void api.saveNotesSeen(newestId(notes())).catch(() => {});
    setNotes([]);
  };
  const setupReceipt = () => (
    <Show when={area() === 'chat' && state().vendors.length > 0 && firstReceipt()}>
      <FirstReceipt saved={firstReceipt()!} vendors={state().vendors} away={tourOpen()} onSettings={(section) => openSettings(section)} onSeeOtherWindows={(on) => void saveSettings({ seeOtherWindows: on })} />
    </Show>
  );
  const restartForUpdate = () => void api.updateRestart().catch((err) => setSaveError(failureText(err)));
  const composerKey = () => place().id ?? `new-${area()}-${projectId() ?? ''}`;
  // Board F08: the access chip is this conversation's own level; a new conversation keeps its pick until its first send.
  const [draftAccess, setDraftAccess] = createSignal<{ key: string; mode: PermissionMode }>();
  const openConversation = () => (place().id && current()?.id === place().id ? current() : undefined);
  const accessMode = (): PermissionMode => place().id
    ? openConversation()?.access?.level ?? defaultMode()
    : draftAccess()?.key === composerKey() ? draftAccess()!.mode : projectStart()?.access ?? defaultMode();
  const pickAccess = async (mode: PermissionMode): Promise<boolean> => {
    if (!place().id) {
      setDraftAccess({ key: composerKey(), mode });
      return true;
    }
    const open = openConversation();
    return !!open && changeAccess(open, accessMode(), mode, () => !!composerRunning());
  };
  /** Changes an open conversation's own level, the stage's or the one beside it. */
  const changeAccess = async (open: Conversation, was: PermissionMode, mode: PermissionMode, working: () => boolean): Promise<boolean> => {
    // A stricter level stops this conversation's reply under way, so it asks first, as the default does.
    if (working() && stricterPick({ permissions: mode }, { permissions: was })) {
      stopAsk()?.answer(false);
      const yes = await new Promise<boolean>((done) => setStopAsk({ live: () => (working() ? 1 : 0), answer: (yes) => {
        setStopAsk(undefined);
        done(yes);
      } }));
      if (!yes) return false;
    }
    return saving(api.setAccess(open.id, mode).then((level) => {
      setCurrent((c) => (c?.id === open.id ? { ...c, access: { level } } : c));
      return true;
    }, (err) => {
      setSaveError(failureText(err));
      return false;
    }));
  };
  const title = () => state().conversations.find((c) => c.id === place().id)?.title ?? current()?.title;
  const composerAutoReply = createMemo(() => autoDecision(current()?.messages.findLast((message) => message.role === 'assistant')));
  const composerRunning = createMemo(() => current()?.messages.findLast((message) => message.role === 'assistant' && message.status === 'streaming'));
  // The same conversation's draft survives moving between the greeting and the dock.
  const composer = createMemo(() => (
    <Show when={composerKey()} keyed>
      <Composer
        draftKey={temporary() ? undefined : composerKey()}
        temporary={temporary()}
        conversationId={place().id}
        vendors={state().vendors}
        options={options()}
        choice={picked()}
        modelContext={{
          vendors: state().vendors, accounts: composerAccounts(), autoReply: composerAutoReply(), running: composerRunning(), gone: goneModel(),
          openAccounts: openSetupFor, checkAccounts: checkComposerAccounts, openInstructions: () => openSettings('instructions'),
        }}
        onChoice={pickChoice}
        mode={accessMode()}
        onMode={pickAccess}
        always={openConversation()?.allowAlways}
        onForget={(tool) => { const open = openConversation(); if (open) void api.forgetGrant(open.id, tool).catch((err) => setSaveError(failureText(err))); }}
        defaultMode={defaultMode()}
        accessNote={picked().vendor === 'gemini' && accessMode() !== 'ask' && accessMode() !== 'dontAsk' ? t('access.antigravity') : undefined}
        onSettings={() => openSettings('access')}
        onMenu={setComposerMenu}
        busy={busy() && !loading()}
        helpers={helpersAtWork(current()?.messages)}
        locked={loading() || closingPrivate()}
        sending={pendingSends().has(composerKey())}
        savingMode={savingSettings() > 0}
        placeholder={newChat() ? t(area() === 'project' ? 'composer.projectPlaceholder' : 'composer.chatPlaceholder') : t(busy() && !loading() ? 'composer.whileRunning' : 'composer.replyPlaceholder')}
        about={helperTarget()?.conversationId === current()?.id ? helperTarget()?.name : undefined}
        onDropAbout={dropHelperTarget}
        onSend={(d) => { setFirstReceipt(undefined); void send(d); }}
        stopping={stopping(current()?.id)}
        onStop={() => current() && void stopRun(current()!.id).catch((err) => setSaveError(failureText(err)))}
        keepGoing={keepGoing()}
        onKeepGoing={(on) => {
          // Turning it on while the quota is poor asks first (the chip again closes the question); off never asks.
          if (on && keepGoingWarn()) return setAskKeepGoing(!askKeepGoing());
          setKeepGoing(on);
        }}
        onWarm={() => void api.warm({ conversationId: current()?.id, ...target(), choice: picked() })}
        onPause={(text) => {
          if (!loading() && picked().vendor === 'auto') void api.routeDraft({ conversationId: current()?.id, ...target(), choice: picked() }, text);
        }}
        onReady={(f) => (fill = f)}
        onHistory={(signal) => api.promptHistory(current()?.id, area(), area() === 'project' ? projectId() : undefined, signal)}
        onMention={current() || (area() === 'project' && projectId()) ? (query) => api.mentions(current()?.id, area() === 'project' ? projectId() : undefined, query) : undefined}
        onCommands={() => {
          const vendor = commandVendor();
          return api.commands(current()?.id, vendor).then((list) => vendor ? list.filter((c) => c.vendor === vendor) : list);
        }}
        commandsVersion={commandsVersion()}
        canAside={canAside()}
        onRecap={() => {
          const c = current();
          const beside = !!c && !c.temporary;
          showAside({ conversationId: c?.id, question: !beside && answered(c) ? t('aside.recapQuestion') : undefined });
          if (beside) void sides.send({ text: t('aside.recapQuestion'), images: [], files: [] });
        }}
        // A research plan runs in Plan, which Antigravity has no level for: neither alone nor when it is the pick.
        canResearch={state().settings.webSearch !== 'off' && picked().vendor !== 'gemini' && state().vendors.some((v) => v !== 'gemini')}
        onRestore={(f) => {
          restore = f;
          queueMicrotask(() => current() && restoreRejected(current()!.id, current()!.messages.at(-1)));
        }}
        onClearRestored={(f) => (clearRestored = f)}
      />
    </Show>
  ));
  createEffect(on(newChat, () => {
    const focused = lastFocus?.deref();
    queueMicrotask(() => {
      if (focused?.matches('.composer textarea') && focused.isConnected && document.activeElement === document.body) focused.focus();
    });
  }, { defer: true }));

  // The topbar's pane buttons (R303): each puts its view in the right column, apart from the running list, and the one
  // already there closes the column when pressed again.
  const hasChanges = () => !!(changeList()?.files.length || changeList()?.incomplete);
  const toggleAside = () => {
    if (columnExit) {
      const same = !!sideAside();
      openColumn(true);
      if (same) return;
    }
    return sideAside() && colShown() ? closeColumn() : showAside({ conversationId: current()?.id });
  };
  const toggleMap = () => {
    if (columnExit) {
      const same = !!sideMap();
      openColumn(true);
      if (same) return;
    }
    return sideMap() && colShown() ? closeColumn() : showMap(current()?.id);
  };
  /** Whatever else has the column gives it up, or its view would stay in front of the changes. */
  const showChanges = (id: string | undefined) => {
    showAgent(undefined);
    showSite(undefined);
    showVisual(undefined);
    showAside(undefined);
    showFile(undefined);
    showDetails(undefined);
    showMap(undefined);
    setBackgroundOpen(false);
    setChangesOpen(id);
  };
  const toggleChanges = () => {
    if (columnExit) {
      const same = !!sideChanges();
      openColumn(true);
      if (same) return;
    }
    if (sideChanges() && colShown()) return closeColumn();
    showChanges(current()?.id);
    // The same conversation's changes again: the signal does not move, so the column is opened here.
    if (!colShown()) openColumn(true);
  };
  // What the open conversation offers both to the command palette and to its row's menu in the sidebar (R627).
  const talkOnScreen = () => !catalogOpen() && current()?.id === place().id;
  const mapOpener = () => (talkOnScreen() && current()?.area === 'project' ? toggleMap : undefined);
  const flipKeepGoing = () => {
    const on = !keepGoing();
    if (on && keepGoingWarn()) return setAskKeepGoing(true);
    setKeepGoing(on);
  };
  const keepGoingSwitch = () => (talkOnScreen() && keepGoing() !== undefined ? flipKeepGoing : undefined);
  // From the sidebar the overlay of a narrow window makes way first: what was asked for shows on the stage.
  const fromSide = (run: (() => void) | undefined) => run && (() => (closeSide(false), run()));
  // A reply can open the existing Windows browser pane in either area.
  const canBrowse = () => isWindows && !!current() && current()!.id === place().id;
  let replyPage = 0;
  // A page the person asked for is on its way: the profile's automatic opening waits for none of it and never replaces it.
  let replyLoading = 0;
  const openReplyPage = async (id: string, url: string, title: string) => {
    const here = () => canBrowse() && current()?.id === id;
    if (!here()) return undefined;
    const request = ++replyPage;
    setRefused(undefined);
    pauseReplyMedia();
    let opened: boolean;
    replyLoading++;
    try { opened = await api.siteOpen(id, url); }
    catch (err) { if (!here() || replyPage !== request) return undefined; throw err; }
    finally { replyLoading--; }
    if (!here() || replyPage !== request) return undefined;
    if (!opened) return false;
    showSite({ conversationId: id, url, title });
    return true;
  };
  const toggleSite = async () => {
    if (columnExit) {
      const site = sideSite();
      openColumn(true);
      if (site && !site.restoring) return;
    } else if (sideSite() && colShown()) return closeColumn();
    const c = current();
    if (!c) return;
    // The tab in front when the pane last showed this conversation's pages (kept in its file, so it outlives a restart),
    // else the page its agent last opened, else an empty page with its address field.
    const pending = { conversationId: c.id, url: '', title: '', restoring: true };
    showSite(pending);
    const stillOpening = () => current()?.id === c.id && openedSite() === pending && !columnExit;
    const tabs = await api.siteTabs(c.id).catch(() => null);
    if (!stillOpening()) return;
    const kept = tabs?.tabs.find((tab) => tab.id === tabs.front);
    const last = kept ? { url: kept.url, title: kept.title ?? '' } : sitesOf(c.messages.flatMap((m) => m.tools ?? [])).at(-1)?.site;
    const opened = !!last && (await api.siteOpen(c.id, last.url).catch(() => false));
    if (!stillOpening()) return;
    showSite(opened && last ? { conversationId: c.id, ...last } : { conversationId: c.id, url: '', title: '' });
  };

  const knownChangeCount = () => {
    const list = changeList();
    return list && !list.incomplete ? list.files.length : undefined;
  };
  const workingContext = () => {
    const conversation = current();
    if (conversation?.id !== place().id || conversation?.area !== 'project') return undefined;
    return conversation.copy?.branch || conversation.workingFolder || conversation.copy?.path;
  };
  const openCommandSlot = (slot: true | 'terminal' | 'pr') => {
    showAgent(undefined);
    showSite(undefined);
    showVisual(undefined);
    showAside(undefined);
    showFile(undefined);
    showDetails(undefined);
    showMap(undefined);
    setChangesOpen(undefined);
    setBackgroundOpen(slot);
    if (!byUser()) {
      closeSide(false);
      setByUser(true);
    }
    queueMicrotask(() => column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus());
  };
  // The conversation whose terminal was asked for by name: its tab starts it, once.
  const [shellFor, setShellFor] = createSignal<string>();
  const openTerminalTab = () => {
    openCommandSlot('terminal');
    if (!colShown()) openColumn(true);
  };
  const terminalView = () => {
    const c = current();
    if (!c || backgroundOpen() !== 'terminal' || c.id !== place().id || c.area !== 'project') return undefined;
    const id = c.id;
    return {
      conversationId: id,
      messages: c.messages,
      onPreview: async (url: string) => {
        const opened = await api.siteOpen(id, url).catch(() => false);
        if (opened) showSite({ conversationId: id, url, title: '' });
        return opened;
      },
      settings: { shell: state().settings.terminalShell ?? 'auto', fontSize: state().settings.terminalFontSize ?? 13, scrollback: state().settings.terminalScrollback ?? 5000 },
      windows: isWindows,
      wanted: shellFor() === id,
      onWanted: () => setShellFor(undefined),
    };
  };
  // The profile the first run asked for (board F01): Chat and browser opens Faber's browser on an app the agent started once
  // the still-running command announces its address; Chat, browser and tools also opens a project's Terminal when its agent
  // starts a command that keeps running. Only commands that start while their conversation is on screen count, each once.
  // An automatic opening never takes the focus, pauses nothing, and keeps out of the person's way (`paneMayOpen`).
  const panesSeen = new Set((props.initial.background?.items ?? []).flatMap((item) => [`${item.id}:site`, `${item.id}:terminal`]));
  // The first address each command announced: its output keeps only the last lines, which a chatty server soon pushes out.
  const appAt = new Map<string, string>();
  let panesRetry: ReturnType<typeof setTimeout> | undefined;
  // The command whose page loads by itself now: one automatic load at a time, the next address waits for its decision.
  let loadingFor: string | undefined;
  const panesLater = (then: () => void, wait: number) => {
    clearTimeout(panesRetry);
    panesRetry = setTimeout(then, wait + 20);
  };
  const shownChat = () => {
    const c = current();
    return c && c.id === place().id ? c : undefined;
  };
  const paneVerdict = (c: Conversation, want: 'site' | 'terminal') =>
    (want === 'site' ? canBrowse() : c.area === 'project') ? paneMayOpen({
      profile: state().settings.profile,
      want,
      catalog: catalogOpen(),
      focus: focus(),
      closedHere: closedHere.has(c.id),
      docked: docked(),
      shown: !colShown() ? false : backgroundOpen() === 'terminal' ? 'terminal' : 'other',
      wait: heldPointers.size ? 300 : autoOpen.quietIn(Date.now()),
    }) : 'never';
  const openPanesByProfile = () => {
    const c = shownChat();
    const mine: BackgroundCommand[] = [];
    // A separate pass first, so an early return below never leaves another conversation's command unseen.
    for (const item of state().background?.items ?? []) {
      if (!c || item.conversationId !== c.id) {
        panesSeen.add(`${item.id}:site`);
        panesSeen.add(`${item.id}:terminal`);
      } else if (item.state === 'running') {
        const url = announcedApp(item.output);
        if (url && !appAt.has(item.id)) appAt.set(item.id, url);
        mine.push(item);
      }
    }
    if (!c || loadingFor) return;
    clearTimeout(panesRetry);
    for (const item of mine) {
      const url = appAt.get(item.id);
      const want = url ? 'site' : 'terminal';
      const key = `${item.id}:${want}`;
      if (panesSeen.has(key)) continue;
      const verdict = paneVerdict(c, want);
      if (typeof verdict === 'number') {
        panesLater(openPanesByProfile, verdict);
        return;
      }
      panesSeen.add(key);
      if (verdict === 'never') continue;
      if (url) void openSiteQuietly(c.id, item.id, url);
      else openTerminalQuietly();
      return;
    }
  };
  createEffect(on([() => state().background?.items, () => current()?.id, () => place().id], () => openPanesByProfile(), { defer: true }));
  onCleanup(() => clearTimeout(panesRetry));
  // A page the person asked for wins: nothing opens by itself while one loads or after one is shown. The load takes seconds,
  // so the rules are asked again once it ends, and nothing shows once its command stopped.
  // shortcut: a page that may not show leaves its tab in front, restore it only once the host can tell whose load it was.
  const openSiteQuietly = async (id: string, command: string, url: string) => {
    if (replyLoading || sideSite()) return;
    loadingFor = command;
    const done = () => {
      loadingFor = undefined;
      openPanesByProfile();
    };
    if (!(await api.siteOpen(id, url).catch(() => false))) return done();
    const decide = () => {
      const c = shownChat();
      const running = state().background?.items.some((item) => item.id === command && item.state === 'running');
      const verdict = !running || !c || c.id !== id || replyLoading || sideSite() ? 'never' : paneVerdict(c, 'site');
      if (typeof verdict === 'number') return panesLater(decide, verdict);
      if (verdict === 'now') {
        quietView = true;
        showSite({ conversationId: id, url, title: t('site.app') });
      }
      done();
    };
    decide();
  };
  const openTerminalQuietly = () => {
    showAgent(undefined);
    showSite(undefined);
    showVisual(undefined);
    showAside(undefined);
    showFile(undefined);
    showDetails(undefined);
    showMap(undefined);
    setChangesOpen(undefined);
    setBackgroundOpen('terminal');
    openColumn(false);
  };
  // The pull request the project conversation on screen follows or followed last: its PR tab (board 5-17).
  const followed = () => {
    const c = current();
    return c?.area === 'project' && c.id === place().id ? c.messages.findLast((m) => m.follow)?.follow : undefined;
  };
  const prView = () => {
    const follow = followed();
    const id = current()?.id;
    if (!follow || !id || backgroundOpen() !== 'pr') return undefined;
    return {
      id,
      follow,
      onAsk: (text: string) => {
        // The box sits behind a modal column: the column makes way first, so the box can take the request. What the person
        // already wrote stays, with the request after it.
        if (trapped()) closeColumn();
        queueMicrotask(() => fill?.(text, true));
      },
      onChanges: hasChanges() ? toggleChanges : undefined,
    };
  };
  const sideChat = () => (
    <SideChat
      main={current()!}
      sides={sides}
      state={state()}
      items={items()}
      options={options()}
      visuals={sideAnswers()}
      names={conversationNames()}
      models={{ accounts: composerAccounts(), openAccounts: openSetupFor, checkAccounts: checkComposerAccounts, openInstructions: () => openSettings('instructions') }}
      commandsVersion={commandsVersion()}
      defaultMode={defaultMode()}
      replyWeb={{
        mode: state().settings.webSearch,
        blocked: state().settings.blockedHosts ?? [],
        canOpen: canBrowse(),
        // A page shows in the browser of the conversation on the stage: the column has one.
        open: (url, title) => openReplyPage(current()!.id, url, title),
        onError: (reason) => fail(reason),
        onSettings: () => openSettings('access'),
      }}
      onAccess={changeAccess}
      onAccessSettings={() => openSettings('access')}
      onOpenConversation={openSummary}
      onAccounts={openSetup}
      onError={fail}
      onDelete={(id) => void remove(id)}
      onTell={(text) => {
        if (trapped() || wide()) closeColumn();
        queueMicrotask(() => startMessage(text, null));
      }}
    />
  );
  const runningColumn = () => (
    <Running
      items={items()}
      runningCount={workingCount()}
      needsCount={needing()}
      changeCount={knownChangeCount()}
      onRunningTab={() => openRunningList(false)}
      onChangesTab={current()?.id === place().id && hasChanges() ? toggleChanges : undefined}
      onBrowserTab={canBrowse() ? () => void toggleSite() : undefined}
      agentAsks={agentAsks()}
      onOpenAsk={(id) => { const c = state().conversations.find((item) => item.id === id); if (c) { if (!docked()) closeColumn(); openSummary(c); } }}
      done={done()}
      waiting={parked()}
      projects={state().projects}
      conversations={state().conversations}
      background={state().background?.items ?? []}
      commands={backgroundOpen() === true}
      onCommands={() => openCommandSlot(true)}
      terminal={terminalView()}
      onTerminalTab={current()?.id === place().id && current()?.area === 'project' ? () => openCommandSlot('terminal') : undefined}
      terminalOpen={terminalIsOpen(current()?.id)}
      pr={prView()}
      onPrTab={followed() ? () => openCommandSlot('pr') : undefined}
      prFailing={followed()?.state === 'failing' ? (followed()?.failing || followed()?.failed?.length || undefined) : undefined}
      modal={trapped()}
      onOpen={openRunning}
      onDetails={(item) => void openRunning(item)?.then(() => {
        if (current()?.id === item.conversationId && place().id === item.conversationId) showDetails(item.conversationId);
      })}
      onOpenDone={(c) => {
        if (!docked()) closeColumn();
        openSummary(c);
      }}
      onDismiss={(c) => void (async () => {
        for (const task of c.followUps ?? []) await api.followUp(c.id, task.file, true);
        await api.seen(c.id);
      })().catch(fail)}
      onFollowUp={async (c, file, dismiss) => {
        await api.followUp(c.id, file, dismiss);
        if (!dismiss) openSummary(c);
      }}
      onClose={closeColumn}
      details={sideDetails() ? { conversationId: sideDetails()!.id, messages: sideDetails()!.messages, copy: current()?.id === place().id ? sideDetails()!.copy : undefined,
        plan: sideDetails()!.plan, conversationNames: conversationNames(), onOpenConversation: openPlanConversation,
        background: state().background?.items ?? [], changes: { id: sideDetails()!.id, files: changeList()?.files ?? [], loading: changes.loading,
          incomplete: changeList()?.incomplete, failed: changeList()?.failed, loadingMore: loadingMoreChanges(), onMore: () => void moreChanges() } } : undefined}
      map={sideMap() ? {
        conversationId: sideMap()!.id, messages: sideMap()!.messages, folders: [sideMap()!.copy?.path, sideMap()!.workingFolder],
        // Back to the answer that last changed a room: the thread opens at it, the map stays beside it.
        onGoBack: (index) => void go(place(), index),
        onAsk: (text) => {
          // The box sits behind a modal column: the column makes way first, so the box can take the question.
          if (trapped()) closeColumn();
          queueMicrotask(() => fill?.(text));
        },
      } : undefined}
      agent={sideAgent()}
      site={sideSite()}
      runApp={current()?.area === 'project' && current()?.id === sideSite()?.conversationId}
      visual={sideVisual()}
      aside={sideAside() && !sideChatOn() ? { conversation: current(), vendors: state().vendors, options: options() } : undefined}
      side={sideChatOn() ? sideChat : undefined}
      onSideTab={canSide() ? () => showAside({ conversationId: current()?.id }) : undefined}
      file={sideFile()}
      changes={sideChanges() ? { id: sideChanges()!, files: changeList()?.files ?? [], incomplete: changeList()?.incomplete ?? false, failed: changeList()?.failed, loading: changes.loading, loadingMore: loadingMoreChanges(), onMore: () => void moreChanges(), sending: pendingSends().has(composerKey()),
        commit: current()?.copy ? { repo: state().projects.find((p) => p.id === current()?.projectId)?.name, base: current()!.copy!.base, branch: current()!.copy!.branch, message: current()!.messages.findLast((m) => m.role === 'assistant')?.id, onSaved: () => void readChanges() } : undefined, onSend: current()?.copy ? () => {
        // The review step of the commit box: the conversation's AI prepares the pull request and waits for the person to say go.
        closeColumn();
        const copy = current()!.copy!;
        void send({ text: t('commit.sendRequest', { base: (copy.base ?? 'main').replace(/^refs\/(?:heads|remotes)\//, ''), branch: copy.branch ?? '' }), images: [], files: [] });
      } : undefined, onReview: canReview() ? (security) => {
        if (!canReview()) return;
        const text = t(security ? 'changes.reviewSecurityRequest' : 'changes.reviewRequest');
        // The column goes, so the findings stream in the conversation the topbar's button opened it over.
        closeColumn();
        void send({ text, images: [], files: [] });
      } : undefined } : undefined}
      onBack={() => {
        showAgent(undefined);
        showSite(undefined);
        showVisual(undefined);
        showAside(undefined);
        showFile(undefined);
        showDetails(undefined);
        showMap(undefined);
        setChangesOpen(undefined);
        setBackgroundOpen(false);
        // The back button is gone with the subagent or the page: focus stays in the column, on the list's first control.
        queueMicrotask(() => column?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus());
      }}
      onTell={(text) => {
        // The box sits behind a modal column: the column makes way first, so the box can take focus.
        if (trapped()) closeColumn();
        queueMicrotask(() => startMessage(text));
      }}
      wide={wide()}
      onWide={() => {
        if (sideSite()) toggleSiteWide();
        else if (sideAside()) setSideWide(!sideWide());
        else toggleAgentWide();
        // The column is drawn again where it now sits: focus goes back to the button that was pressed.
        queueMicrotask(() => column?.querySelector<HTMLElement>('.agent-wide, .site-wide, .side-wide')?.focus());
      }}
      resize={wide() ? undefined : { value: runWidth(), limits: runLimits(), fallback: autoWidth(), onChange: (px) => setPaneWidth(paneKind(), px === autoWidth() ? undefined : px) }}
      ref={(el) => (column = el)}
    />
  );

  return (
    <div class="app" ref={(el) => { animateList(el); animateDetails(el); }}>
      {/* The title bar is the window's title bar: empty space drags the window, double click maximizes. */}
      <header class="top" classList={{ mac }} data-tauri-drag-region>
        <span class="brand" data-tauri-drag-region>
          <Mark size={17} /><b>{testEdition ?? t('brand.name')}</b>
        </span>
        <Show when={testEdition}>
          <span class="test-edition" title={t('window.testEditionHint')} data-tauri-drag-region>{t('window.testEdition')}</span>
        </Show>
        <Show when={!step() && !setupOpen() && !settingsOpen() && !notesOpen()}>
          <button
            type="button"
            class="iconbtn side-toggle"
            ref={(el) => (menuButton = el)}
            aria-label={t(sidebarVisible() ? 'side.hide' : 'side.show')}
            aria-expanded={sidebarVisible()}
            aria-haspopup={narrow() ? 'dialog' : undefined}
            aria-controls="main-sidebar"
            title={`${t(sidebarVisible() ? 'side.hide' : 'side.show')} (${keysOf('focus')})`}
            inert={trapped() || tourOpen()}
            onClick={toggleSidebar}
            onPointerEnter={peekIn}
            onPointerLeave={peekOut}
          >
            <Icon name="panel" small />
          </button>
        </Show>
        {/* In Settings the same button puts away the list of sections (boards 6-20 to 6-25). */}
        <Show when={settingsOpen() && !setupOpen()}>
          <button
            type="button"
            class="iconbtn side-toggle"
            aria-label={t(settingsNav() ? 'side.hide' : 'side.show')}
            aria-expanded={settingsNav()}
            aria-controls="settings-nav"
            title={t(settingsNav() ? 'side.hide' : 'side.show')}
            onClick={() => setSettingsNav(!settingsNav())}
          >
            <Icon name="panel" small />
          </button>
        </Show>
        <Show when={!step() && !setupOpen() && !notesOpen()}>
          <div class="crumb" data-tauri-drag-region>
            <Switch>
              <Match when={settingsOpen()}><b data-tauri-drag-region>{t('settings.open')}</b></Match>
              <Match when={catalogOpen()}><b data-tauri-drag-region>{t('area.catalog')}</b></Match>
              <Match when={area() === 'project'}>
                <Show when={project()} fallback={<span data-tauri-drag-region>{t('crumb.project')}</span>}>
                  <button type="button" class="crumb-link" aria-label={t('crumb.allProjects')} title={t('crumb.allProjects')} onClick={() => void fresh({ area: 'project', projectId: undefined }).catch(fail)}>{t('crumb.project')}</button>
                </Show>
                <Show when={project()?.name}>
                  <span class="sep" aria-hidden="true" data-tauri-drag-region>/</span>
                  <Show when={place().id} fallback={<b class="crumb-project" data-tauri-drag-region>{project()?.name}</b>}>
                    <button type="button" class="crumb-link crumb-project" onClick={() => void fresh({ area: 'project', projectId: project()?.id }).catch(fail)}>{project()?.name}</button>
                  </Show>
                </Show>
                <Show when={place().id}>
                  <span class="sep" aria-hidden="true" data-tauri-drag-region>/</span>
                  <b data-tauri-drag-region>{title() ?? ''}</b>
                </Show>
              </Match>
              <Match when={true}>
                <span data-tauri-drag-region>{t('area.chat')}</span>
                <Show when={groupForChat()?.name}>
                  <span class="sep" aria-hidden="true" data-tauri-drag-region>/</span>
                  <span class="crumb-project" data-tauri-drag-region>{groupForChat()?.name}</span>
                </Show>
                <span class="sep" aria-hidden="true" data-tauri-drag-region>/</span>
                <b data-tauri-drag-region>{place().id ? (temporary() ? t('chat.temporary') : title() ?? '') : groupPage()?.name ?? t('crumb.new')}</b>
              </Match>
            </Switch>
          </div>
        </Show>
        <WindowControls />
      </header>
      {/* What the app says over any screen: one column, so a second notice never hides the first. */}
      <div class="toasts" ref={animateList}>
        <Show when={stopAsk()}>
          {(ask) => (
            <div class="toast" role="alert">
              <span>{t('access.stopAsk', { n: ask().live() })}</span>
              <button type="button" class="toast-retry" onClick={() => ask().answer(false)}>{t('access.stopKeep')}</button>
              <button type="button" class="toast-retry" onClick={() => ask().answer(true)}>{t('access.stopApply')}</button>
            </div>
          )}
        </Show>
        <Show when={fullAsk()}>
          {(ask) => (
            <div class="toast" role="alert">
              <span>{t('access.fullConfirm.default')}</span>
              <button type="button" class="toast-retry" onClick={() => ask()(false)}>{t('access.stopKeep')}</button>
              <button type="button" class="toast-retry" onClick={() => ask()(true)}>{t('access.fullYes')}</button>
            </div>
          )}
        </Show>
        <Show when={saveError() || storageNotice()}>
          <div class="toast" role={saveError() ? 'alert' : 'status'}>
            <span>{saveError() || t(storageNotice() ?? 'reason.storage.default')}</span>
            <Show when={saveError() === t('composer.draftRemoveFailed')}>
              <button type="button" class="toast-retry" disabled={retryingDraftRemoval()} onClick={() => void retryRemovedDrafts()}>{t('changes.retry')}</button>
            </Show>
            <button type="button" aria-label={t('toast.dismiss')} onClick={() => {
              if (saveError()) setSaveError(undefined);
              else setStorageNotice(undefined);
            }}>
              <Icon name="close" small />
            </button>
          </div>
        </Show>
        <Show when={refused()}>
          <div class="toast" role="alert">
            <span>{refused()}</span>
            <button type="button" aria-label={t('toast.dismiss')} onClick={() => setRefused(undefined)}>
              <Icon name="close" small />
            </button>
          </div>
        </Show>
      </div>
      <Show
        when={!step() && !setupOpen()}
        fallback={
          <Show when={step() !== 'storage'} fallback={<StorageQuestion onDone={() => setStep('first')} onError={(error) => setSaveError(failureText(error))} />}>
          <Show
            when={step() === 'first'}
            fallback={
              <Setup
                mode="manage"
                first={setupVendor}
                onFinish={(result) =>
                  void saveSettings(setupPatch(result)).then((saved) => {
                    if (!saved) return;
                    closeSetup();
                    void refresh();
                  })
                }
              />
            }
          >
            <FirstStart
              access={state().settings.permissions ?? 'dontAsk'}
              onContinue={async (profile) => {
                // An AI installed or signed in inside Customize installation counts, so the state is read again first.
                await refresh().catch(() => undefined);
                const saved = await saveSettings(firstPatch(profile, state().settings.tutorialDone, state().vendors.length));
                if (saved) {
                  // The first conversation is a new one, whatever place was remembered from an older version.
                  setFirstReceipt(state().settings);
                  setStep(undefined);
                  void fresh({ area: 'chat' });
                  void refresh();
                }
                return saved;
              }}
            />
          </Show>
          </Show>
        }
      >
        <>
          <Show when={settingsOpen()}>
            <Settings
              look={state().look}
              saved={state().settings}
              saving={savingSettings() > 0}
              vendors={state().vendors}
              models={state().models}
              antigravityModels={state().antigravityModels}
              localModels={state().localModels}
              quotas={quotas()}
              usage={state().usage ?? []}
              projects={state().projects}
              now={clock()}
              running={liveTurns()}
              version={state().version}
              navHidden={!settingsNav()}
              start={back()?.section ?? settingsAt()}
              kept={back()?.draft}
              onSave={saveSettings}
              chatFolder={current()?.workingFolder}
              chatFolderLocked={!!current()?.messages.length || loading()}
              onChatFolder={area() === 'chat' ? async (scratch, path) => {
                try {
                  const conversation = await api.chatFolder(current()?.id, scratch, path);
                  if (conversation) {
                    await refresh();
                    await go({ area: 'chat', id: conversation.id });
                  }
                } catch (err) { setSaveError(failureText(err)); }
              } : undefined}
              onError={(err) => setSaveError(failureText(err))}
              onClose={closeSettings}
              onCatalogItem={(id) => { showInCatalog(id); closeSettings(); closeSide(false); setFocus(false); setCatalogOpen(true); }}
              onTour={() => {
                // The tutorial plays again where it starts, a new conversation, once Settings has gone.
                void saveSettings({ tutorialDone: false }).then((saved) => {
                  if (!saved) return;
                  setTourEnded(false);
                  closeSettings();
                  closeSide(false);
                  void fresh(place()).catch(fail);
                });
              }}
              onOpenSetup={(keep) => {
                setBack(keep);
                // The cards remember the focused control before Settings is taken off the screen with it.
                openSetup();
                setSettingsOpen(false);
              }}
            />
          </Show>
          <div
            class="shell"
            data-screen={catalogOpen() ? 'catalog' : `${area() === 'chat' ? 'chat' : 'project'}.${newChat() ? 'new' : 'thread'}`}
            classList={{ docked: colShown() && docked() && !wide(), focus: focus(), folded: folded(), glide: glide(), floated: peeking(), under: settingsOpen(), 'home-menu': composerMenu() }}
            style={{ '--side-w': `${sideWidth()}px`, '--run-w': `${runWidth()}px`, ...(folded() ? { '--side-track': '0px' } : {}) }}
            inert={tourOpen() || notesOpen() || settingsOpen()}
            ref={animateList}
          >
            <aside
              class="side"
              id="main-sidebar"
              data-surface="sidebar"
              classList={{ shown: sideOverlay() }}
              ref={(el) => (sideEl = el)}
              aria-label={t('side.label')}
              role={sideOverlay() ? 'dialog' : undefined}
              aria-modal={sideOverlay() ? 'true' : undefined}
              inert={trapped() || (narrow() && !sideOverlay()) || (away() && !peeking())}
              aria-hidden={(narrow() && !sideOverlay()) || (away() && !peeking()) ? 'true' : undefined}
              onPointerEnter={peekIn}
              onPointerLeave={peekOut}
              onFocusOut={() => queueMicrotask(settlePeek)}
            >
              <Sidebar
                onClose={narrow() ? closeSide : undefined}
                conversations={talks()}
                groups={state().groups}
                onGroup={(groupId) => { closeSide(false); void go({ area: 'chat', groupId }); }}
                onNewGroupChat={(id) => { closeSide(false); void newGroupChat(id).catch(fail); }}
                onGroupsChanged={() => void refresh()}
                onMutate={mutate.run}
                projects={state().projects}
                vendors={state().vendors}
                version={state().version}
                update={update()}
                onRestart={restartForUpdate}
                runningCount={workingCount()}
                attentionCount={needing()}
                needs={needSet()}
                onRunning={openRunningList}
                onPalette={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: SHORTCUTS.palette.ctrl, ctrlKey: !mac, metaKey: mac, cancelable: true }))}
                // A Skip on the account cards means "later": with one AI connected, the sidebar offers the other until the cards
                // are opened and closed (which saves `done`) or both are in. With none, the No AI screen already says it.
                remindConnect={state().settings.setup === 'skipped' && state().vendors.length === 1}
                onConnect={openSetup}
                place={place()}
                catalogOpen={catalogOpen()}
                onCatalog={() => { closeSide(false); setFocus(false); setCatalogOpen(true); }}
                running={items()}
                quotas={quotas()}
                usage={state().usage ?? []}
                now={clock()}
                onNew={() => (closeSide(false), void newConversation().then(focusComposer).catch(fail))}
                onTemporary={() => { closeSide(false); void temporaryChat().catch(fail); }}
                onArea={switchArea}
                onProject={(id) => (closeSide(false), void fresh({ area: 'project', projectId: id }))}
                onNewIn={(id) => (closeSide(false), void fresh({ area: 'project', projectId: id }).then(focusComposer))}
                onAddProject={() => attempt(addProject)}
                onFindProjectFolder={(id) => findProjectFolder(id)}
                onRemoveProject={(id) => removeProjectFromFaber(id)}
                onProjectTerminal={(id) => openProjectTask(id, 'terminal')}
                onMap={fromSide(mapOpener())}
                onKeepGoing={fromSide(keepGoingSwitch())}
                keepGoingOn={!!keepGoing()}
                onOpen={openSummary}
                onMoved={(c) => {
                  void refresh();
                  if (place().id === c.id) void go({ area: 'project', projectId: c.projectId, id: c.id });
                }}
                onMessage={(hit) => {
                  const c = state().conversations.find((c) => c.id === hit.conversationId);
                  if (!c) return;
                  if (mainOf(c)) return void openBeside(c);
                  closeSettings();
                  closeSide(false);
                  void go(openPlace(place(), c), hit.messageIndex);
                }}
                onRemove={remove}
                onSettings={(at, from) => (closeSide(false), openSettings(at, from))}
                onError={(err) => setSaveError(failureText(err))}
              />
              <Show when={!narrow()}>
                <Grip edge="side" label={t('side.resize')} value={sideWidth()} limits={sideLimits()} fallback={SIDE.fallback} onChange={setSideWidth} />
              </Show>
            </aside>
            <Show when={away()}>
              <div class="side-edge" aria-hidden="true" onPointerEnter={peekIn} onPointerLeave={peekOut} />
            </Show>
            <Show when={sideOverlay()}>
              <button class="scrim" tabindex="-1" aria-label={t('side.hide')} onClick={() => closeSide()} />
            </Show>
            <main class="main" classList={{ covered: catalogOpen() }} inert={sideOverlay()}>
              {/* A new conversation has no top bar, as the boards draw it: what it held (the running pills) is the tray at the foot of the sidebar. */}
              <Show when={!newChat()}>
              <div class="topbar" inert={trapped()}>
                <Show when={workingContext()}>{(context) => <span class="working-context"><Icon name={current()?.copy?.branch ? 'branch' : 'folder'} small /><span title={context()}>{context()}</span><Show when={current()?.copy}><span class="working-copy" role="img" aria-label={t('top.separateCopy')} title={t('top.separateCopy')}><Icon name="copy" small /><span class="working-copy-label">{t('top.separateCopy')}</span></span></Show></span>}</Show>
                <div class="right">
                  <Show when={picked().vendor === 'local' ? picked().model : undefined}>
                    {(model) => <LocalMeter id={model()} name={prettyModel(model())} busy={state().running.items.some((i) => i.conversationId === place().id)} onFail={fail} onFreed={() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()} />}
                  </Show>
                  <Show when={metered()}>
                    <ContextMeter
                      id={place().id!}
                      fill={(current() && contextOf(current()!)) || undefined}
                      vendor={current()?.messages.findLast((m) => m.role === 'assistant' && m.vendor)?.vendor}
                      // As the engine allows it: nothing at work, and the last reply ended well.
                      busy={
                        state().running.items.some((i) => i.conversationId === place().id) ||
                        current()?.messages.at(-1)?.status !== 'done'
                      }
                      onFail={fail}
                      onCatalog={openInCatalog}
                    />
                  </Show>
                  <Show when={current()?.id === place().id && current()}>
                    {/* The boards' five panes (4-11): browser, changes, terminal, PR and the running list, and the side conversation (R654).
                        The map opens from the command palette. */}
                    <div class="panes" role="group" aria-label={t('panes.label')}>
                      {/* Open beside the stage, the column's own tabs carry the browser and the changes (board 5-15). */}
                      <Show when={canSide()}>
                        <button class="btn ghost stage-pane pane-side" hidden={colShown() && docked() && !leaving()} aria-pressed={sideChatOn() && colShown()} aria-label={t('beside.title')} title={`${t('beside.title')} (${keysOf('aside')})`} onClick={toggleAside}>
                          <Icon name="chats" small /><span class="pane-label">{t('beside.tab')}</span>
                        </button>
                      </Show>
                      <Show when={canBrowse()}>
                        <button class="btn ghost stage-pane pane-site" hidden={colShown() && docked() && !leaving()} aria-pressed={!!sideSite() && colShown()} aria-label={t('site.browser')} title={`${t('site.browser')} (${keysOf('browser')})`} onClick={() => void toggleSite()}>
                          <Icon name="globe" small /><span class="pane-label">{t('pane.browser')}</span>
                        </button>
                      </Show>
                      <Show when={hasChanges()}>
                        <button class="btn ghost stage-pane pane-changes" hidden={colShown() && docked() && !leaving()} aria-pressed={!!sideChanges() && colShown()} aria-label={t('changes.title')} title={`${t('changes.title')} (${keysOf('changes')})`} onClick={toggleChanges}>
                          <Icon name="changes" small /><span class="pane-label">{t('changes.title')}</span>
                          <Show when={knownChangeCount()}>{(count) => <span class="pane-count">{count()}</span>}</Show>
                        </button>
                      </Show>
                    </div>
                  </Show>
                  <Show when={!(colShown() && docked()) || leaving()}>
                  <button
                    class="run-btn"
                    classList={{ need: needing() > 0 }}
                    ref={(el) => (runButton = el)}
                    aria-expanded={colShown()}
                    aria-pressed={colShown() && runningListActive()}
                    aria-controls="running"
                    title={t('run.toggle')}
                    onClick={toggleColumn}
                  >
                    {/* In a conversation it is one quiet control: the word, how many run or wait as a number, and in amber
                        the words for what waits for the person. The full words stay for a screen reader. */}
                    <Show when={!newChat()}>
                      <span class="stage-run-label"><Icon name="list" small /><span>{t('pane.running')}</span></span>
                    </Show>
                    <Show when={items().length > 0 || agentAsks().length > 0} fallback={<Show when={needing() === 0}><span class="seg">{t('run.none')}</span></Show>}>
                      <Show when={workingCount() > 0}><span class="seg">
                        <span class="live" aria-hidden="true" />
                        {t('run.running', { n: workingCount() })}
                      </span></Show>
                      <Show when={waitingCount() > 0}><span class="seg wait">
                        <span class="hold" aria-hidden="true" />
                        {t('run.waitingCount', { n: waitingCount() })}
                      </span></Show>
                    </Show>
                    <Show when={needing() > 0}>
                      <span class="seg ask">
                        <Icon name="ask" small />
                        {t('run.needs', { n: needing() })}
                      </span>
                    </Show>
                  </button>
                  </Show>
                </div>
              </div>
              </Show>
              <div class="work" classList={{ under: colShown() && !docked() }} ref={(el) => { work = el; animateList(el); }}>
                <Show when={closingPrivate()}><p class="note" role="status">{t('feedback.openingConversation')}</p></Show>
                <Show when={temporary() && !state().vendors.length}>
                  <p class="hint" data-temporary-chat role="status">{t('chat.temporaryLine')}</p>
                </Show>
                <Show when={groupPage()?.id} keyed fallback={
                <Show
                  when={needsProject()}
                  fallback={
                    <>
                      {/* Dark Room's homes are still, as the boards draw them (2-04, 2-05): no beam, no hole, no dust. The other looks keep the effects of their own. */}
                      <Show when={newChat() && appliedLook()?.appearance.base !== 'sala'}>
                        {/* The effects of the look sit behind the greeting; dust keeps clear of the text and the composer. */}
                        <Ambient variant={area() === 'project' ? 'project' : 'chat'} vendors={state().vendors} avoid={() => [...work!.querySelectorAll('.hello, .lead, .composer, .try, .resume')]} />
                        {/* A project's new conversation is a work screen: no beam, and in Dark Room the black hole sits behind its column. */}
                        <Show when={area() === 'project'}>
                          <Hole avoid={() => [...work!.querySelectorAll('.welcome-grid .peek, .welcome-grid .w-main')]} />
                        </Show>
                      </Show>
                      <div class="thread" classList={{ welcome: newChat() }} ref={(el) => {
                        thread = el;
                        onMount(() => {
                          // Keep the tail visible as the composer grows, without pulling a reader back down.
                          tailWatch().observe(el);
                          el.addEventListener('scrollend', saveReading);
                          onCleanup(() => { tailWatch().unobserve(el); el.removeEventListener('scrollend', saveReading); });
                        });
                      }} onScroll={(e) => onScroll(e.currentTarget)} onClick={openedHere} inert={trapped() || (colShown() && wide())}
                        role={orphan() ? 'region' : undefined} aria-label={orphan() ? title() : undefined} tabindex={orphan() ? -1 : undefined}>
                        <Show
                          when={newChat()}
                          fallback={
                            <div class="col" ref={(el) => {
                              onMount(() => {
                                tailWatch().observe(el);
                                onCleanup(() => tailWatch().unobserve(el));
                              });
                            }}>
                              <MissingFolder project={area() === 'project' ? project() : undefined} onFind={(id) => findProjectFolder(id)} onRemove={(id) => removeProjectFromFaber(id)} />
                              <Show
                                when={current()?.messages.length || current()?.rewindNotice ? current() : undefined}
                                fallback={<Show when={!loading()} fallback={<Show when={!visibleSend()}><div class="note" role="status">{t('feedback.openingConversation')}</div></Show>}><NoAiOrProject vendors={state().vendors.length} area={area()} project={project()} onConnect={openSetup} />{setupReceipt()}<Show when={area() === 'project' && project() && project()!.state !== 'missing' && project()!.state !== 'disconnected' ? project() : undefined}>{(project) => <><ProjectGoals projectId={project().id} /><ProjectMemory projectId={project().id} /></>}</Show></Show>}
                              >
                                {(c) => {
                                  // Every answer on screen reads these. The open conversation is a new value for each piece of text that arrives, so
                                  // each is kept on its own: only what changed is worked out again.
                                  const still = {
                                    id: createMemo(() => c().id),
                                    area: createMemo(() => c().area),
                                    earlier: createMemo(() => c().earlier),
                                    temporary: createMemo(() => c().temporary),
                                    // What a step names is told from the folder the AI works in: a chat's own, a project's copy or the project itself.
                                    workingFolder: createMemo(() => c().workingFolder ?? c().copy?.path ?? state().projects.find((project) => project.id === c().projectId)?.path),
                                    plan: createMemo(() => c().plan),
                                  };
                                  return (<>
                                  <Show when={state().conversations.find((row) => row.id === c().summaryOrigin?.conversationId)}>
                                    {(origin) => <button type="button" class="btn" onClick={() => openSummary(origin())}>{t('requestWork.origin')}</button>}
                                  </Show>
                                  <Thread
                                    temporary={still.temporary()}
                                    archived={archived()}
                                    conversations={linkedConversations()}
                                    running={items()}
                                    onOpenChild={openSummary}
                                    workingFolder={still.workingFolder()}
                                    replyWeb={{
                                      mode: state().settings.webSearch,
                                      blocked: state().settings.blockedHosts ?? [],
                                      canOpen: canBrowse(),
                                      open: (url, title) => openReplyPage(c().id, url, title),
                                      onError: (reason) => fail(reason),
                                      onSettings: () => openSettings('access'),
                                    }}
                                    messages={c().messages}
                                    earlier={still.earlier()}
                                    endState={state().conversations.find((conversation) => conversation.id === still.id())?.state}
                                    background={state().background?.items ?? []}
                                    rewindNotice={c().rewindNotice}
                                    onRewind={() => go(place())}
                                    conversationNames={conversationNames()}
                                    queued={c().queued}
                                    noConnectedAccounts={state().vendors.length === 0}
                                    busy={checking()}
                                    onError={fail}
                                    area={still.area()}
                                    onQueuedRecovered={showRecoveredQueue}
                                    usage={state().usage ?? []}
                                    from={from()}
                                    until={until()}
                                    searchIndex={searchIndex()}
                                    conversationId={still.id()}
                                    waitingOn={state().conversations.find((conversation) => conversation.id === still.id())?.waitingOn}
                                    onOpenWaitAccounts={openSetup}
                                    onWriteWaitMessage={showDock() ? focusWaitDraft : undefined}
                                    onFollow={() => { stick = true; }}
                                    options={options()}
                                    choice={picked()}
                                    onBranch={(messageId, text, chosen) => void branch(messageId, text, chosen ?? picked())}
                                    onBranchHere={(messageId) => void branchHere(messageId)}
                                    onDeliveries={still.area() === 'project' ? (request) => setRequestWork({ id: c().id, request }) : undefined}
                                    onContinueSummary={still.area() === 'project' && summaryDestinations().length ? (sourceMessage) => setRequestWork({ id: c().id, sourceMessage }) : undefined}
                                    versions={versions()}
                                    visuals={visualAnswers()}
                                    onVersion={(to, index, by) => {
                                      versionFocus = { index, by };
                                      void go({ ...place(), id: to.conversationId }, index);
                                    }}
                                    plan={still.plan()}
                                    onOpenConversation={openPlanConversation}
                                    sending={pendingSends().has(composerKey())}
                                    onReply={(text) => void send({ text, images: [], files: [] })}
                                    onActChange={(target) => {
                                      if (target === 'composerModel') document.querySelector<HTMLButtonElement>('.composer .model-chip')?.focus();
                                      else if (target === 'keepGoing') document.querySelector<HTMLButtonElement>('.composer .keep')?.focus();
                                      else if (target === 'toolKit') { closeSide(false); setFocus(false); setCatalogOpen(true); }
                                      else openSettings(target === 'checks' ? 'projects' : 'general');
                                    }}
                                  />
                                </>);
                                }}
                              </Show>
                              {sendPreview()}
                              <For each={agentAsks().filter((ask) => ask.conversation === current()?.id)}>{(ask) => <AgentAskCard ask={ask} onAnswered={removeAgentAsk} />}</For>
                              <Show when={error()}>
                                <div class="note err" role="alert">
                                  {error()}
                                </div>
                              </Show>
                            </div>
                          }
                        >
                          <Welcome
                            recent={talks().filter((c) => !c.reason)}
                            running={items()}
                            needs={needSet()}
                            projects={state().projects}
                            project={area() === 'project' ? project() : undefined}
                            onProjects={() => switchArea('project')}
                            onShowProject={() => { const id = projectId(); if (id) void api.showProject(id).catch(fail); }}
                            onOpen={openSummary}
                            onReview={(c) => { panes[c.id] = 'changes'; openSummary(c); }}
                            terminal={terminalHere() ? fromTerminal : undefined}
                            uncleanExit={state().uncleanExit}
                            gitReason={state().gitReason}
                            onDismissUncleanExit={dismissUncleanExit}
                            onOpenLogFolder={openLogFolder}
                            onFindProjectFolder={(id) => findProjectFolder(id)}
                            onRemoveProject={(id) => removeProjectFromFaber(id)}
                            sending={!!visibleSend()}
                          >
                            {sendPreview()}
                            {pausedLine()}
                            {composer()}
                            {setupReceipt()}
                          </Welcome>
                          <Show when={error()}>
                            <div class="note err" role="alert">
                              {error()}
                            </div>
                          </Show>
                        </Show>
                      </div>
                      <Show when={!newChat() && !needsProject()}>
                        <ToEnd thread={() => thread} conversation={() => current()?.id} total={() => (current()?.earlier ?? 0) + (current()?.messages.length ?? 0)} onGo={(first) => {
                          // Going to the first new message is still reading: the thread follows the tail again only at its end.
                          stick = first === undefined;
                          keepReading(); saveReading();
                          const local = first === undefined ? 0 : first - (current()?.earlier ?? 0);
                          // Already drawn: the window stays, so nothing above the reader is let go before the scroll.
                          if (first !== undefined && until() === undefined && from() <= local) return;
                          setFrom(Math.max(0, Math.min(first === undefined ? Infinity : local, (current()?.messages.length ?? 0) - PAGE)));
                          setUntil(undefined);
                        }} />
                      </Show>
                      <Show when={showDock()}>
                        <div class="dock" inert={trapped()} onInput={() => setQueuedNotice(undefined)}>
                          <Show when={queuedNotice() && queuedNotice() === current()?.id}>
                            <p class="note" role="status">{t('queue.editRecovered')}</p>
                          </Show>
                          <Show when={current() ? current()!.projectId : area() === 'project' ? projectId() : undefined}>
                            {(id) => <ProjectRulesCard projectId={id()} worksIn={current()?.id} vendor={picked().vendor} conversationId={current() && !current()!.copy && !current()!.workingFolder ? current()!.id : undefined} turn={busy()} onError={fail} />}
                          </Show>
                          <KeepGoingNote
                            warning={keepGoingWarn()}
                            on={!!keepGoing()}
                            asking={askKeepGoing()}
                            onYes={() => setKeepGoing(true)}
                            onNo={() => setAskKeepGoing(false)}
                          />
                          <Show when={orphan()} fallback={
                            <Show when={archived() && !busy()} fallback={<>{pausedLine()}{composer()}</>}>
                              <div class="archived-bar" role="status">
                                <span>{t('archive.line')}</span>
                                <button type="button" class="btn" onClick={unarchive}>
                                  {t('menu.unarchive')}
                                </button>
                              </div>
                            </Show>
                          }>
                            <div class="archived-bar" role="status"><span>{t('thread.folderGone')}</span></div>
                          </Show>
                        </div>
                      </Show>
                    </>
                  }
                >
                  <CrashNote exit={state().uncleanExit} onDismiss={dismissUncleanExit} onOpenLogs={openLogFolder} />
                  <For each={state().projects.filter((p) => p.state === 'missing' || p.state === 'disconnected')}>
                    {(p) => <MissingFolder project={p} onFind={(id) => findProjectFolder(id)} onRemove={(id) => removeProjectFromFaber(id)} />}
                  </For>
                  <Projects
                    vendors={state().vendors}
                    projects={state().projects}
                    recent={talks().filter((c) => !c.reason)}
                    running={items()}
                    needs={needSet()}
                    onOpen={openSummary}
                    onAdd={() => attempt(addProject)}
                    onOpened={openProjects}
                    onError={fail}
                  />
                </Show>
                }>{(id) => <ChatGroup group={state().groups?.find((g) => g.id === id)!} inert={trapped() || (colShown() && wide())} onChanged={changeGroup} onNew={() => newGroupChat(id)} onReady={(wait) => { groupReady = wait ? { id, wait } : undefined; }} />}</Show>
                <Show when={colShown() && (!docked() || wide())}>{runningColumn()}</Show>
              </div>
              <Find enabled={!catalogOpen() && !newChat() && !needsProject() && !loading() && !!current()?.messages.length && !(colShown() && wide())} root={() => thread} />
              {/* Catalog is a layer over the stage: the thread stays mounted beneath it, so its scroll and draft survive. */}
              <Show when={catalogShown()}>
                <div class="layer" classList={{ leaving: !catalogOpen() }} inert={!catalogOpen()}>
                  <Catalog projects={state().projects} projectId={projectId()} vendors={state().vendors} conversations={talks()} onUse={(text) => void useFromCatalog(text)} />
                </div>
              </Show>
            </main>
            <Show when={colShown() && docked() && !wide()}>{runningColumn()}</Show>
          </div>
        </>
      </Show>
      <Show when={tourOpen()}>
        <Tutorial experience={state().settings.experience} onEnd={endTour} />
      </Show>
      <Show when={dropShown()}>
        {/* A file over the window: where it will go, said calmly. It never takes a click; the drop is heard by the window. */}
        <div class="dropveil" classList={{ leaving: !dropping() }} aria-hidden="true">
          <div class="dv-card">
            <Icon name="clip" />
            <span>{t('drop.attach')}</span>
          </div>
        </div>
      </Show>
      <Show when={notesOpen()}>
        <WhatsNew version={state().version} notes={notes()} onClose={closeNotes} />
      </Show>
      <Show when={requestWork()} keyed>
        {(view) => <RequestWork
          view={view}
          projects={summaryDestinations()}
          choice={picked()}
          onClose={() => setRequestWork(undefined)}
          onFile={(path) => { if (current()?.id === view.id) showFile(path); }}
          onContinue={(projectId, id) => {
            setRequestWork(undefined);
            void go({ area: 'project', projectId, id }).catch(fail);
          }}
        />}
      </Show>
      <Palette
        enabled={!step() && !setupOpen() && !tourOpen() && !notesOpen() && !shortcutsOpen()}
        conversations={talks()}
        projects={state().projects}
        onOpen={openSummary}
        onProject={(id) => (closeSettings(), closeSide(false), void fresh({ area: 'project', projectId: id }))}
        onNew={() => (closeSettings(), closeSide(false), void newConversation().then(focusComposer).catch(fail))}
        onArea={switchArea}
        onCatalog={() => { closeSettings(); closeSide(false); setFocus(false); setCatalogOpen(true); queueMicrotask(() => landOnPage('.catalog-ask input')); }}
        area={place().area}
        onSearchMessages={(text) => {
          closeSettings();
          if (!sidebarVisible()) toggleSidebar();
          // A column over the stage, or a wide view that folds the sidebar, keeps it inert until gone: no exit to wait for.
          if (trapped() || folded()) {
            closeColumn();
            cancelColumnExit();
            finishColumnClose();
          }
          // After the sidebar is on screen and whoever takes focus on its way in has taken it.
          queueMicrotask(() => document.dispatchEvent(new CustomEvent(SIDEBAR_SEARCH, { detail: text })));
        }}
        onSettings={(at) => (settingsOpen() ? (closeSettings(), queueMicrotask(() => openSettings(at))) : openSettings(at))}
        onRunning={() => (closeSettings(), toggleColumn())}
        onAddProject={() => (closeSettings(), attempt(addProject))}
        needsYou={(c) => !c.archived && needSet().has(c.id)}
        // The rows below exist only while the same key would act (see the key handler above).
        sidebarOpen={narrow() ? sideOverlay() : !focus() && !folded()}
        onSidebar={paletteShell() ? toggleSidebar : undefined}
        onBrowser={paletteShell() && !catalogOpen() && canBrowse() ? () => void toggleSite() : undefined}
        onChanges={paletteShell() && !catalogOpen() && current()?.id === place().id && hasChanges() ? toggleChanges : undefined}
        onTerminal={paletteShell() && !catalogOpen() && current()?.id === place().id && current()?.area === 'project' ? openTerminalTab : undefined}
        onAside={paletteShell() && !catalogOpen() && current()?.id === place().id && !newChat() ? toggleAside : undefined}
        onKeepGoing={paletteShell() ? keepGoingSwitch() : undefined}
        keepGoingOn={!!keepGoing()}
        onMap={paletteShell() ? mapOpener() : undefined}
        onProjectChanges={(id) => openProjectTask(id, 'changes')}
        onProjectTerminal={(id) => openProjectTask(id, 'terminal')}
        onModel={paletteShell() && !catalogOpen() && !trapped() && !sideOverlay() && modelChip() ? () => openModelMenu() : undefined}
      />
      <Shortcuts enabled={!step() && !setupOpen() && !tourOpen() && !notesOpen()} />
    </div>
  );
}

function NoAiOrProject(props: {
  vendors: number;
  area: Place['area'];
  project?: { name: string; path: string };
  onConnect: () => void;
}) {
  return (
    <Switch>
      <Match when={props.vendors === 0}>
        <Empty
          scene="noAi"
          title={t('empty.noAiTitle')}
          line={t(props.area === 'project' ? 'empty.noAiProjectsBody' : 'empty.noAiBody')}
          button={{ label: t('empty.noAiButton'), onClick: props.onConnect, restore: 'connect' }}
        />
      </Match>
      <Match when={props.area === 'project'}>
        <Empty scene="emptyProject" title={props.project?.name ?? ''} line={t('empty.projectBody', { path: props.project?.path ?? '' })} />
      </Match>
    </Switch>
  );
}
