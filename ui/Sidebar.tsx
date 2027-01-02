import { confirmProjectRemoval } from './RecoveryNotes.tsx';
import { createComputed, createEffect, createMemo, createSignal, createUniqueId, For, type JSX, on, onCleanup, Show } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { fitHint, Kept } from './controls.tsx';
import { UpdateFailed, UpdateLine } from './UpdateStage.tsx';
import { api, type Area, type ChatGroup, type Conversation, type MessageHit, type Project, type RunningItem, type Summary, type Unsaved, type UpdateStatus, type Vendor, type VendorUsage } from './api.ts';
import { windowHidden } from './appearance.ts';
import * as opt from './optimistic.ts';
import { openMenu, type MenuItem } from './contextmenu.ts';
import { Icon, VendorMark } from './Glyphs.tsx';
import { StateGlyph, stateKind } from './icons/kinds.tsx';
import { percent, t } from './i18n.ts';
import { keysOf } from './keys.ts';
import { en, type Key } from './locales/en.ts';
import { Peek } from './Mark.tsx';
import { animateList, keepForExit } from './motion.ts';
import { vendorName } from './models.ts';
import { forgetProject } from './projects.ts';
import { type Place, isWaiting, stateWords, waitNeedsAttention, waitWords } from './running.ts';
import { planWords } from './Plan.tsx';
import { ageOf, floorOnly, type FoldItem, foldHelpers, freshness, groupChats, lineReading, matches, otherReadings, pinned, type Quotas, showsChats, tailOf, weeklyAvailable } from './sidebar.ts';

/** What was typed in each open rename box, by what it renames: a row rebuilt while its box is open (its conversation changed,
 * say a reply ended) opens the box again with these words instead of losing them. */
const renameDrafts = new Map<string, string>();

/** The name of a conversation while it is being renamed: Enter keeps it, Esc and leaving the box too when nothing changed.
 * `id` names what is renamed, for the draft kept across a rebuilt row; a box with none keeps no draft. */
function RenameBox(props: { id?: string; title: string; label?: Key; onDone: (title?: string) => void }) {
  let done = false;
  let box: HTMLInputElement | undefined;
  const draft = props.id === undefined ? undefined : renameDrafts.get(props.id);
  // Read once: news of the conversation must not write over what is being typed.
  const start = draft ?? props.title;
  // Enter and Esc give focus back to the row; leaving the box by a click leaves focus where the click put it.
  const finish = (title?: string, refocus = false) => {
    if (done) return;
    done = true;
    if (props.id !== undefined) renameDrafts.delete(props.id);
    const row = box?.closest('.crow, .prow');
    // A new group's box is in no row yet: focus goes back to the button that opened it.
    const back = row ? row.querySelector<HTMLElement>('.item') : box?.closest('.chat-groups')?.querySelector<HTMLElement>('[data-action=new-group]');
    props.onDone(title);
    if (refocus) queueMicrotask(() => (row ? row.querySelector<HTMLElement>('.item') : back)?.focus());
  };
  return (
    <input
      class="field sm rename"
      value={start}
      maxLength={120}
      aria-label={t(props.label ?? 'menu.renameLabel')}
      placeholder={t(props.label ?? 'menu.renameLabel')}
      ref={(el) => ((box = el), queueMicrotask(() => {
        if (!el.isConnected) return;
        el.focus();
        // A box opened again keeps going where the typing was; a new one starts with the whole name chosen.
        if (draft === undefined) el.select();
        else el.setSelectionRange(el.value.length, el.value.length);
      }))}
      onInput={(e) => props.id !== undefined && renameDrafts.set(props.id, e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.isComposing) finish(e.currentTarget.value, true);
        else if (e.key === 'Escape') finish(undefined, true);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      // The browser also reports a blur when the box leaves the page with its row: that is a rebuilt row, not the person
      // leaving, so only a box still on the page finishes.
      onBlur={(e) => {
        const el = e.currentTarget;
        queueMicrotask(() => el.isConnected && finish(el.value));
      }}
    />
  );
}

function ConversationGroup(props: { label: string; pinned?: boolean; dim?: boolean; children: JSX.Element }) {
  const heading = createUniqueId();
  return (
    <section aria-labelledby={heading} classList={{ dim: props.dim }} ref={animateList}>
      <h2 class="group-h" id={heading}>{props.pinned && <Icon name="pin" small />}{props.label}</h2>
      {props.children}
    </section>
  );
}

/** "5 h", "3 d 13 h": how long until a reset, hours rounded up, so it agrees with the bar's time mark. */
export function untilReset(resetsAt: number): string {
  const hours = Math.ceil((resetsAt * 1000 - Date.now()) / 3_600_000);
  if (hours <= 0) return t('quota.now');
  if (hours < 24) return t('quota.hours', { n: hours });
  const days = Math.floor(hours / 24);
  return hours % 24 ? t('quota.daysHours', { d: days, h: hours % 24 }) : t('quota.days', { n: days });
}

/** "now", "4 min ago": how long ago a reading was taken, in plain words. */
export function ageWords(readAt: number, nowMs: number): string {
  const { key, n } = ageOf(readAt, nowMs);
  return t(key, { n });
}

export function windowName(window: string): string {
  const key = `quota.${window}`;
  return key in en ? t(key as Key) : window.replace('_', ' ');
}

interface Props {
  conversations: Summary[];
  groups?: ChatGroup[];
  onGroup?: (id: string) => void;
  onNewGroupChat?: (id: string) => void;
  onGroupsChanged?: () => void;
  projects: Project[];
  vendors: Vendor[];
  version: string;
  /** The shell's view of the update (`src/desktop/update.ts`): a download or an install, one kept for a restart, or a failed install. */
  update?: UpdateStatus;
  onRestart?: () => void;
  runningCount?: number;
  attentionCount?: number;
  /** The conversations waiting for the person, one set for every place that says so (running.ts `needsYouSet`). */
  needs?: ReadonlySet<string>;
  onRunning?: (attention: boolean) => void;
  onPalette?: () => void;
  place: Place;
  catalogOpen?: boolean;
  onCatalog?: () => void;
  running: RunningItem[];
  quotas: Quotas;
  /** What the engine knows about how current each vendor's number is. */
  usage?: VendorUsage[];
  /** The time now in milliseconds, which the screen moves on every minute: the groups of chats and the quota readings age. */
  now: number;
  /** A new conversation in the area and project the user is in. */
  onNew: () => void;
  onTemporary?: () => void;
  onClose?: () => void;
  onArea: (area: Area) => void;
  /** The user picked a project: its row is selected and no conversation is open. */
  onProject: (id: string) => void;
  /** A new conversation in this project. */
  onNewIn: (id: string) => void;
  onAddProject: () => void;
  onFindProjectFolder?: (id: string) => void;
  onRemoveProject?: (id: string) => void;
  /** Opens the terminal of the project's latest conversation. */
  onProjectTerminal?: (id: string) => void;
  /** The project map and Keep going of the conversation on screen (`place`), offered in its row's menu. */
  onMap?: () => void;
  /** Opens the map of a whole project. */
  onAtlas?: (projectId: string) => void;
  onKeepGoing?: () => void;
  keepGoingOn?: boolean;
  onOpen: (conversation: Summary) => void;
  onMoved?: (conversation: Conversation) => void;
  onMessage?: (hit: MessageHit) => void;
  /** Deletes a conversation; answers what would be lost when its copy holds work found nowhere else, which needs `discard`. */
  onRemove: (id: string, discard?: boolean) => Promise<Unsaved | undefined> | void;
  /** Opens Settings; the quota of a vendor opens it at the usage limits. */
  onSettings: (section?: 'usage', from?: HTMLElement) => void;
  /** Something a menu asked for was refused (a folder that is gone, a project still working). */
  onError?: (err: unknown) => void;
  /** Runs a row action with its change shown first (ui/optimistic.ts); without it the action just runs and the list follows. */
  onMutate?: <T>(patch: opt.Patch, call: () => Promise<T>, until?: 'read' | 'answer') => Promise<T>;
  /** The person skipped the account cards and one AI is still not connected: a quiet line offers it until the cards close. */
  remindConnect?: boolean;
  onConnect?: () => void;
}

/** The open projects and groups, stored with the widths in `faber.layout` (`open`), so a restart shows the list as it was left. */
export function openFolded(): string[] {
  try {
    const open = (JSON.parse(localStorage.getItem('faber.layout') ?? 'null') as { open?: unknown } | null)?.open;
    return Array.isArray(open) ? open.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
/** Whether the person has ever folded or opened anything: until then every project shows its conversations, as the boards draw it. */
function leftAsFound(): boolean {
  try {
    return !Array.isArray((JSON.parse(localStorage.getItem('faber.layout') ?? 'null') as { open?: unknown } | null)?.open);
  } catch {
    return true;
  }
}
function keepOpen(open: ReadonlySet<string>): void {
  try {
    const held = JSON.parse(localStorage.getItem('faber.layout') ?? 'null') as Record<string, unknown> | null;
    localStorage.setItem('faber.layout', JSON.stringify({ ...held, open: [...open] }));
  } catch { /* per-viewer convenience only */ }
}

/** The sidebar: new conversation, the two areas, the projects with their conversations, the chats by day, and at the
 * bottom Settings and the quota of each connected vendor. */
/** Asks the sidebar on screen to search the messages for the words in the event's detail: the command box's last row. */
export const SIDEBAR_SEARCH = 'faber:search-messages';

export function Sidebar(props: Props) {
  let cancelRowFocus: (() => void) | undefined;
  let disposed = false;
  onCleanup(() => { disposed = true; cancelRowFocus?.(); });
  const followRowFocus = (list: Element, id: string) => {
    cancelRowFocus?.();
    if (disposed || !props.conversations.some((c) => c.id === id)) return;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      observer.disconnect();
      document.removeEventListener('focusin', stop);
      cancelRowFocus = undefined;
    };
    const restore = () => {
      if (stopped) return;
      if (!list.isConnected || document.activeElement !== document.body) return stop();
      const title = list.querySelector<HTMLButtonElement>(`[data-conversation-id="${CSS.escape(id)}"] .item`);
      if (!title) return;
      stop();
      title.focus({ preventScroll: true });
      title.scrollIntoView({ block: 'nearest' });
    };
    // A moved row may arrive in a later snapshot. Observe only until it exists or the person chooses another focus.
    const observer = new MutationObserver(restore);
    observer.observe(list, { childList: true, subtree: true });
    document.addEventListener('focusin', stop);
    cancelRowFocus = stop;
    queueMicrotask(restore);
  };
  // A row that only changes place is moved in the page, which drops its focus.
  createComputed(on(() => props.conversations, () => {
    const id = list?.contains(document.activeElement) ? document.activeElement!.closest<HTMLElement>('.crow')?.dataset.conversationId : undefined;
    if (id) followRowFocus(list!, id);
  }, { defer: true }));
  const [confirming, setConfirming] = createSignal<string>();
  // A delete refused because the conversation's copy holds work found nowhere else: the same row asks once more.
  const [losing, setLosing] = createSignal<Unsaved & { id: string }>();
  const loss = () => {
    const { files, changes } = losing() ?? {};
    return files ? t(changes ? 'side.unsavedWork' : 'side.unsavedFiles', { files }) : t('side.unsavedCopy');
  };
  const [renaming, setRenaming] = createSignal<string>();
  const [newGroup, setNewGroup] = createSignal(false);
  const [moving, setMoving] = createSignal<string>();
  const [moveFocus, setMoveFocus] = createSignal<{ id: string; groupId: string }>();
  let list: HTMLDivElement | undefined;
  const [groupRows, setGroupRows] = createStore<ChatGroup[]>([]);
  createComputed(() => setGroupRows(reconcile(props.groups ?? [], { key: 'id' })));
  const groups = () => groupRows;
  const membership = (id: string) => groups().find((g) => g.conversationIds.includes(id));
  createEffect(() => {
    const pending = moveFocus();
    if (!pending) return;
    const cancel = (event: FocusEvent) => { if (event.target !== document.body) setMoveFocus(undefined); };
    document.addEventListener('focusin', cancel);
    onCleanup(() => document.removeEventListener('focusin', cancel));
    if (membership(pending.id)?.id !== pending.groupId) return;
    // The destination's row is drawn after the membership arrives, possibly after the picker has already gone.
    queueMicrotask(() => {
      if (moveFocus() !== pending) return;
      const target = list?.querySelector<HTMLButtonElement>(`[data-chat-group-id="${CSS.escape(pending.groupId)}"] [data-conversation-id="${CSS.escape(pending.id)}"] .item`);
      if (!target) return;
      setMoveFocus(undefined);
      if (document.activeElement === document.body) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      }
    });
  });
  const mutate = <T,>(patch: opt.Patch, call: () => Promise<T>, until?: 'read' | 'answer') => props.onMutate ? props.onMutate(patch, call, until) : call();
  const changed = () => props.onGroupsChanged?.();
  const changeGroup = (job: Promise<unknown>) => void job.then(changed, (err) => props.onError?.(err));
  // Titles filter immediately; message text is searched after a short pause.
  const [query, setQuery] = createSignal('');
  const [filterOpen, setFilterOpen] = createSignal(false);
  let filterButton: HTMLButtonElement | undefined;
  let filterInput: HTMLInputElement | undefined;
  const toggleFilter = () => {
    if (filterOpen()) {
      setFilterOpen(false);
      setQuery('');
      filterButton?.focus();
    } else {
      setFilterOpen(true);
      filterInput?.focus();
    }
  };
  const searchFor = (event: Event) => {
    setFilterOpen(true);
    setQuery((event as CustomEvent<string>).detail);
    filterInput?.focus();
  };
  document.addEventListener(SIDEBAR_SEARCH, searchFor);
  onCleanup(() => document.removeEventListener(SIDEBAR_SEARCH, searchFor));
  const runs = createMemo(() => new Map(props.running.map((item) => [item.conversationId, item])));
  const rowState = (c: Summary): 'waiting' | 'working' | undefined => {
    if (c.archived) return undefined;
    const item = runs().get(c.id);
    if (props.needs ? props.needs.has(c.id) : item?.state === 'needsYou' || (!item && c.state === 'waiting')) return 'waiting';
    if (item ? !isWaiting(item) : c.state === 'working') return 'working';
    return undefined;
  };
  const searching = () => query().trim() !== '';
  // Which conversations the list holds. Never stored: a list that opens without the active ones reads as lost work.
  const [view, setView] = createSignal<'active' | 'archived' | 'all'>('active');
  const archivedOnly = () => view() === 'archived';
  // A search and the archived view look for conversations wherever they are folded, so every fold opens.
  const narrowed = () => searching() || archivedOnly();
  const viewName = () => t('side.view', { view: t(`side.view.${view()}`) });
  const viewMenu = (e: MouseEvent & { currentTarget: HTMLButtonElement }) =>
    openMenu(e, (['active', 'archived', 'all'] as const).map((id) => ({
      id, label: t(`side.view.${id}`), checked: view() === id, run: () => void setView(id),
    })), e.currentTarget);
  const ViewButton = () => (
    <button type="button" class="plus list-view" classList={{ on: view() !== 'active' }} aria-haspopup="menu" aria-label={viewName()} title={viewName()} onClick={viewMenu}>
      <Icon name="filter" small />
    </button>
  );
  const unarchive = (id: string) => void mutate(opt.archived(id, false), () => api.archive(id, false)).catch((err) => props.onError?.(err));
  // In the archived view the row leaves with the click: the next one takes the focus first, so it never falls to the page.
  const unarchiveHere = (id: string, button: HTMLElement) => {
    if (archivedOnly() && document.activeElement === button) {
      const rows = [...list!.querySelectorAll<HTMLElement>('.crow')];
      const at = rows.indexOf(button.closest<HTMLElement>('.crow')!);
      ((rows[at + 1] ?? rows[at - 1])?.querySelector<HTMLElement>('.item') ?? list!.querySelector<HTMLElement>('.list-view'))?.focus();
    }
    unarchive(id);
  };
  const [hits, setHits] = createStore<(MessageHit & { key: string })[]>([]);
  const [waiting, setWaiting] = createSignal(false);
  const [searchFailed, setSearchFailed] = createSignal(false);
  const searchArea = createMemo(() => props.place.area);
  let previousSearch: { text: string; area: Area } | undefined;
  createEffect(() => {
    const text = query().trim();
    const area = searchArea();
    const conversations = props.conversations;
    const hidden = windowHidden();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (!text || previousSearch?.text !== text || previousSearch.area !== area) setHits([]);
    previousSearch = { text, area };
    setSearchFailed(false);
    setWaiting(!!text);
    const search = async () => {
      try {
        const result = await api.searchMessages(text, area);
        if (cancelled) return;
        setHits(reconcile(result.hits.filter((hit) => hit.area === area && conversations.some((c) => c.id === hit.conversationId))
          .map((hit) => ({ ...hit, key: `${hit.conversationId}:${hit.messageIndex}` })), { key: 'key' }));
        setWaiting(!result.ready);
        if (!result.ready) timer = setTimeout(() => void search(), 700);
      } catch {
        if (!cancelled) { setWaiting(false); setSearchFailed(true); }
      }
    };
    if (text && !hidden) timer = setTimeout(() => void search(), 180);
    onCleanup(() => { cancelled = true; clearTimeout(timer); });
  });
  // The projects whose conversations show. The project the user is in starts open.
  const [open, setOpenNow] = createSignal<ReadonlySet<string>>(new Set([...(leftAsFound() ? props.projects.map((p) => p.id) : openFolded()), ...(props.place.projectId ? [props.place.projectId] : [])]));
  const setOpen = (change: (held: ReadonlySet<string>) => ReadonlySet<string>) => {
    setOpenNow(change(open()));
    keepOpen(open());
  };
  const toggle = (id: string, on: boolean) =>
    setOpen((held) => {
      const next = new Set(held);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  // A conversation opened from elsewhere (a row of the running column) opens its project too, so the marked row is in view.
  createEffect(
    on(
      () => props.place.id,
      (id) => {
        if (id && props.place.area === 'project' && props.place.projectId) toggle(props.place.projectId, true);
        const group = id && membership(id);
        if (group) toggle(group.id, true);
        // A helper the person opened, or wrote in, stays on its own row after they leave it.
        if (id && props.conversations.some((c) => c.id === id && c.startedBy)) toggle(`seen:${id}`, true);
      },
    ),
  );
  // An archived conversation leaves the active list; a search from there still finds it.
  const listed = (c: Summary) => (archivedOnly() ? !!c.archived : view() === 'all' || !c.archived || searching()) && matches(c.title, query());
  const inProject = (p: Project) => props.conversations.filter((c) => c.area === 'project' && c.projectId === p.id && listed(c));
  // The project's conversations with helpers folded, split into the pinned starters (with their folds) and the rest. A search
  // opens every fold, so a match inside one shows.
  const projectItems = (p: Project) => {
    const here = inProject(p);
    const all = foldHelpers(searching() ? here : [...pinned(here), ...here.filter((c) => c.pinnedAt === undefined)], (id) => narrowed() || open().has(`helpers:${id}`), (c) => c.id === props.place.id || open().has(`seen:${c.id}`) || rowState(c) === 'waiting' || c.state === 'failed');
    const split: { pins: typeof all; rest: typeof all } = { pins: [], rest: [] };
    let pins = false;
    for (const item of all) {
      if ('row' in item && !item.child) pins = !searching() && item.row.pinnedAt !== undefined;
      (pins ? split.pins : split.rest).push(item);
    }
    return split;
  };
  // A project shows when its name or one of its conversations holds the search, and then opens on those conversations.
  const projects = () => props.projects.filter((p) => inProject(p).length > 0 || (!archivedOnly() && (!searching() || matches(p.name, query()))));
  const chats = createMemo(() => groupChats(props.conversations.filter((c) => c.area === 'chat' && (narrowed() || !membership(c.id)) && listed(c)), props.now, !searching()));
  // The one rule for a project showing its conversations: the user opened it, or the search found something in it. The
  // list and aria-expanded both read it, so they never disagree.
  const expanded = (p: Project) => showsChats(open().has(p.id), narrowed(), inProject(p).length);
  // Each area lists only its own: Chat its conversations, Projects its projects with theirs.
  const inChat = () => props.place.area === 'chat';
  const shownHits = () => (archivedOnly() ? hits.filter((hit) => props.conversations.find((c) => c.id === hit.conversationId)?.archived) : hits);
  const nothing = () => searching() && !waiting() && !searchFailed() && shownHits().length === 0;
  const noneArchived = () => archivedOnly() && !searching() && (inChat() ? chats().length === 0 : props.projects.length > 0 && projects().length === 0);
  // The first click asks, the second deletes. When the copy holds unsaved work the row asks a third time, saying so.
  // A double click is one gesture: it asks, and never answers the question it has just raised. `clicks` is how many clicks the
  // system counts in that gesture, because the person may have set a slower double click than the half second kept here.
  let askedAt = 0;
  const remove = (id: string, clicks: number) => {
    if (losing()?.id !== id && confirming() !== id) {
      askedAt = Date.now();
      return setConfirming(id);
    }
    if (clicks > 1 || Date.now() - askedAt < 500) return;
    if (losing()?.id === id) {
      setLosing(undefined);
      return void props.onRemove(id, true);
    }
    setConfirming(undefined);
    void ask(id);
  };
  const ask = async (id: string) => {
    const unsaved = await props.onRemove(id);
    if (!unsaved) return;
    askedAt = Date.now();
    setLosing({ ...unsaved, id });
  };

  const asked = () => {
    if (losing()) return loss();
    const row = props.conversations.find((c) => c.id === confirming());
    return row ? t('side.confirmDeleteName', { title: row.title }) : '';
  };

  // One quiet line for the helpers a conversation started; the choice is kept per parent in the same stored set as the projects.
  const HelperFold = (f: { parent: string; kids: Summary[]; open: boolean }) => {
    const busy = () => f.kids.filter((k) => rowState(k) === 'working').length;
    return (
      <button type="button" class="helper-fold" aria-expanded={f.open} data-helpers-of={f.parent} onClick={() => toggle(`helpers:${f.parent}`, !f.open)}
        onContextMenu={(e) => openMenu(e, [{ id: 'helpers', key: 'h', label: t(f.open ? 'side.hideHelpers' : 'side.showHelpers'), run: () => toggle(`helpers:${f.parent}`, !f.open) }])}>
        {t('side.helpers', { n: f.kids.length })}{busy() > 0 ? ` · ${t('side.helpersBusy', { w: busy() })}` : ''}
      </button>
    );
  };

  type Line = Extract<FoldItem<Summary>, { row: unknown }>;
  type Fold = Exclude<FoldItem<Summary>, Line>;
  const Folded = (p: { items: FoldItem<Summary>[] }) => <Kept each={p.items} key={(item) => ('row' in item ? item.row.id : `fold:${item.fold}`)}>{(item) => 'row' in item()
    ? <Row c={(item() as Line).row} child={(item() as Line).child} />
    : <HelperFold parent={(item() as Fold).fold} kids={(item() as Fold).kids} open={(item() as Fold).open} />}</Kept>;
  const Rows = (p: { chats: Summary[] }) => <Kept each={p.chats} key={(c) => c.id}>{(c) => <Row c={c()} />}</Kept>;

  const Row = (row: { c: Summary; child?: boolean }) => {
    let rowEl: HTMLDivElement | undefined;
    const [confirmDamaged, setConfirmDamaged] = createSignal<number>();
    const [removingDamaged, setRemovingDamaged] = createSignal(false);
    const removeDamaged = async () => {
      const askedAt = confirmDamaged();
      if (askedAt === undefined) return void setConfirmDamaged(Date.now());
      if (Date.now() - askedAt < 500 || removingDamaged()) return;
      setRemovingDamaged(true);
      try {
        await api.removeDamagedConversation(row.c.id);
      } catch (err) {
        props.onError?.(err);
      } finally {
        setRemovingDamaged(false);
        setConfirmDamaged(undefined);
      }
    };
    onCleanup(() => {
      // Focus on any control of the row (its title or its ×) goes back to the recreated row's title.
      if (!rowEl || !rowEl.contains(document.activeElement)) return;
      const list = rowEl.closest('.side-scroll');
      if (list) followRowFocus(list, row.c.id);
    });
    // One list for the right-click and the ⋯ button, so neither knows an action the other lacks.
    const actions = (e: MouseEvent): MenuItem[] => [
      { id: 'rename', key: 'r', label: t('menu.rename'), run: () => (renameDrafts.delete(row.c.id), setRenaming(row.c.id)) },
      ...(!row.c.archived ? [{
        key: 'p', id: row.c.pinnedAt === undefined ? 'pin' : 'unpin',
        label: t(row.c.pinnedAt === undefined ? 'menu.pin' : 'menu.unpin'),
        run: () => void mutate(opt.pinned(row.c.id, row.c.pinnedAt === undefined), () => api.pin(row.c.id, row.c.pinnedAt === undefined)).catch((err) => props.onError?.(err)),
      }] : []),
      { id: 'export', key: 'e', label: t('menu.export'), run: () => void api.exportConversation(row.c.id, { you: t('export.you'), auto: t('model.auto'), attachments: t('export.attachments'), files: t('export.files'), view: t('view.copied', { name: '{name}' }) }).catch((err) => props.onError?.(err)) },
      ...(row.c.id === props.place.id && props.onMap ? [{ id: 'map', key: 'm', label: t('map.title'), run: props.onMap }] : []),
      ...(row.c.id === props.place.id && props.onKeepGoing ? [{
        id: 'keep-going', key: 'k', label: t(props.keepGoingOn ? 'palette.keepGoing.off' : 'palette.keepGoing.on'), hint: t('composer.keepGoing.line'), run: props.onKeepGoing,
      }] : []),
      ...(row.c.area === 'chat' ? [
        { id: 'move-group', key: 'g', label: t('menu.moveToGroup'), disabled: groups().filter((g) => g.id !== membership(row.c.id)?.id).length === 0, run: () => setMoving(row.c.id) },
        ...(membership(row.c.id) ? [{ id: 'ungroup', key: 'u', label: t('menu.removeFromGroup'), run: () => changeGroup(mutate(opt.movedToGroup(row.c.id), () => api.moveChatToGroup(row.c.id))) }] : []),
      ] : []),
      ...(row.c.area === 'chat' && !row.c.archived && props.projects.length ? [{
        id: 'move', key: 'm', label: t('menu.moveToProject'),
        run: () => openMenu(e, props.projects.map((p) => ({
          // The screen goes along with the open chat only; any other one just leaves this list.
          id: p.id, label: p.name, follows: props.place.id === row.c.id,
          run: () => void mutate(opt.movedToProject(row.c.id, p.id), () => api.moveToProject(row.c.id, p.id)).then((c) => {
            setQuery('');
            toggle(p.id, true);
            props.onMoved?.(c);
          }, (err) => props.onError?.(err)),
        })), rowEl?.querySelector('.item') ?? null),
      }] : []),
      row.c.archived
        ? { id: 'unarchive', key: 'a', label: t('menu.unarchive'), run: () => unarchive(row.c.id) }
        : { id: 'archive', key: 'a', label: t('menu.archive'), run: () => void mutate(opt.archived(row.c.id, true), () => api.archive(row.c.id, true)).catch((err) => props.onError?.(err)) },
      { id: 'delete', key: 'd', label: t('menu.delete'), danger: true, confirm: t('side.confirmDelete'), run: () => void ask(row.c.id) },
    ];
    return (
    <Show when={!row.c.reason} fallback={
      <div class="damaged-conversation" data-conversation-id={row.c.id} onMouseLeave={() => setConfirmDamaged(undefined)} onKeyDown={(e) => {
        if (e.key === 'Escape') setConfirmDamaged(undefined);
      }}>
        <Show when={row.c.reason === 'reason.conversation_damaged'} fallback={<span>{t('reason.conversation_unreadable')}</span>}>
          <span>{t('reason.conversation_damaged')}</span>
          <div class="damaged-actions">
            <button class="quiet sm" onClick={() => void api.showDamagedConversation(row.c.id).catch((err) => props.onError?.(err))}>{t('damaged.showFile')}</button>
            <button class="quiet sm" disabled={removingDamaged()} onClick={() => void removeDamaged()}>{t(confirmDamaged() === undefined ? 'damaged.remove' : 'damaged.confirmRemove')}</button>
          </div>
        </Show>
      </div>
    }>
    <div
      ref={(el) => (rowEl = el)}
      class="crow"
      classList={{ moving: moving() === row.c.id, child: row.child, archived: row.c.archived }}
      data-conversation-id={row.c.id}
      onContextMenu={(e) => openMenu(e, actions(e))}
    >
      <Show when={moving() === row.c.id}>
        <select class="field sm" aria-label={t('menu.moveToGroup')} ref={(el) => queueMicrotask(() => el.focus())} onBlur={() => setMoving(undefined)} onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); setMoving(undefined); rowEl?.querySelector<HTMLButtonElement>('.item')?.focus(); }
        }} onChange={(e) => {
          const id = e.currentTarget.value;
          const pending = id && document.activeElement === e.currentTarget ? { id: row.c.id, groupId: id } : undefined;
          setMoveFocus(pending);
          setMoving(undefined);
          if (id) {
            toggle(id, true);
            void mutate(opt.movedToGroup(row.c.id, id), () => api.moveChatToGroup(row.c.id, id)).then(changed, (err) => {
              if (moveFocus() === pending) setMoveFocus(undefined);
              props.onError?.(err);
            });
          }
        }}>
          <option value="">{t('group.choose')}</option>
          <For each={groups().filter((g) => g.id !== membership(row.c.id)?.id)}>{(g) => <option value={g.id}>{g.name}</option>}</For>
        </select>
      </Show>
      <Show
        when={renaming() !== row.c.id}
        fallback={
          <RenameBox
            id={row.c.id}
            title={row.c.title}
            onDone={(title) => {
              setRenaming(undefined);
              if (title?.trim() && title.trim() !== row.c.title) void mutate(opt.renamed(row.c.id, title), () => api.rename(row.c.id, title)).catch((err) => props.onError?.(err));
            }}
          />
        }
      >
        <button class="item" classList={{ 'needs-you': rowState(row.c) === 'waiting' }} aria-current={!props.catalogOpen && row.c.id === props.place.id} title={row.c.plan?.total ? `${row.c.title} · ${planWords(row.c.plan)}` : undefined} onClick={() => props.onOpen(row.c)}>
          <span class="conversation-title" title={waitWords(row.c.waitingOn)}>{row.c.title}<Show when={row.child && !row.c.archived && row.c.state === 'failed'}><small class="conversation-wait wait-attention">{t('run.doneFailed')}</small></Show><Show when={waitWords(row.c.waitingOn)}>{(words) => <small class="conversation-wait" classList={{ 'wait-attention': !row.c.archived && waitNeedsAttention(row.c.waitingOn) }}>{words()}</small>}</Show></span>
          <span class="row-status">
            <Show when={rowState(row.c)}>{(state) => <span class="state-mark" data-state={state()}>
              <Show when={state() === 'waiting'} fallback={<i class="activity-dot" aria-hidden="true" />}><Icon name="ask" small /></Show>
              <span class="sr">{t(state() === 'waiting' ? 'run.needsYou' : 'side.running')}</span>
            </span>}</Show>
          </span>
          <Show when={!row.c.archived && !rowState(row.c) && stateWords(row.c.state)}>
            {(words) => <span class="state-mark" data-state={row.c.state} title={words()}><StateGlyph state={stateKind(row.c.state!)} small /><span class="sr">{words()}</span></span>}
          </Show>
          <Show when={row.c.archived && !archivedOnly()}>
            <span class="tag-quiet">{t('archive.tag')}</span>
          </Show>
          <Show when={row.c.ended && row.c.id !== props.place.id}>
            <span class="unseen" role="img" aria-label={t(row.c.ended?.kind === 'unconcluded' ? 'run.unconcluded' : 'side.unseen')} title={t(row.c.ended?.kind === 'unconcluded' ? 'run.unconcluded' : 'side.unseen')} />
          </Show>
          <Show when={runs().get(row.c.id)?.waitUntil}>{(at) => <span class="waiting-label" title={t('run.waiting', { when: untilReset(at()) })}>{t('run.waiting', { when: untilReset(at()) })}</span>}</Show>
        </button>
      </Show>
      <button class="more" aria-haspopup="menu" aria-label={t('side.actions', { name: row.c.title })} title={t('side.actions', { name: row.c.title })} onClick={(e) => openMenu(e, actions(e), e.currentTarget)}>
        <Icon name="more" small />
      </button>
      <button
        class="x"
        classList={{ confirm: confirming() === row.c.id || losing()?.id === row.c.id }}
        aria-label={losing()?.id === row.c.id ? loss() : t(confirming() === row.c.id ? 'side.confirmDeleteName' : 'side.delete', { title: row.c.title })}
        onClick={(e) => remove(row.c.id, e.detail)}
        // A key held down repeats its click: only a new press answers the question.
        onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}
      >
        {losing()?.id === row.c.id ? t('side.confirmDiscard') : confirming() === row.c.id ? t('side.confirmDelete') : <Icon name="close" small />}
      </button>
      <Show when={row.c.archived}>
        <button type="button" class="unarchive" aria-label={t('side.unarchive', { title: row.c.title })} title={t('menu.unarchive')} onClick={(e) => unarchiveHere(row.c.id, e.currentTarget)}>
          <Icon name="unarchive" small />
        </button>
      </Show>
    </div>
    {/* The button already says it to a screen reader. */}
    <Show when={losing()?.id === row.c.id}><p class="hint crow-loss" aria-hidden="true">{loss()}</p></Show>
    </Show>
    );
  };

  return (
    <>
      <div class="side-start">
        <button class="newchat" ref={fitHint} onClick={() => props.onNew()}>
          <Icon name="edit" small />
          <span>{t('side.new')}</span>
          <kbd>{keysOf('new')}</kbd>
        </button>
        <Show when={inChat() && !props.catalogOpen && props.onTemporary}>
          <button class="iconbtn reveal" aria-label={t('side.newMenu')} aria-haspopup="menu" onClick={(e) => openMenu(e, [
            { id: 'new-chat', label: t('side.new'), run: props.onNew },
            { id: 'temporary-chat', label: t('chat.temporary'), run: () => props.onTemporary?.() },
          ], e.currentTarget)}><Icon name="down" /></button>
        </Show>
        <Show when={props.onClose}>
          <button class="iconbtn side-close" aria-label={t('side.hide')} title={t('side.hide')} onClick={() => props.onClose?.()}>
            <Icon name="close" />
          </button>
        </Show>
      </div>
      <div class="areas seg-ctl" role="group" aria-label={t('area.label')}>
        <button class="area" title={keysOf('chat')} aria-pressed={!props.catalogOpen && props.place.area === 'chat'} onClick={() => props.onArea('chat')}>
          <Icon name="chat" />
          <span>{t('area.chat')}</span>
        </button>
        <button class="area" data-tour="projects" title={keysOf('projects')} aria-pressed={!props.catalogOpen && props.place.area === 'project'} onClick={() => props.onArea('project')}>
          <Icon name="folder" />
          <span>{t('area.projects')}</span>
        </button>
      </div>
      <Show when={props.onPalette}>
        <div class="side-search">
          <button type="button" class="field palette-trigger" ref={fitHint} aria-haspopup="dialog" onClick={props.onPalette}>
            <Icon name="search" small /><span>{t('side.commandSearch')}</span><kbd>{keysOf('palette')}</kbd>
          </button>
          <button type="button" class="iconbtn" ref={(el) => (filterButton = el)} aria-label={t('side.messageSearch')} title={t('side.messageSearch')} aria-expanded={filterOpen()} onClick={toggleFilter}><Icon name="down" small /></button>
        </div>
      </Show>
      <Show when={!props.onPalette || filterOpen()}>
        <label class="field search">
          <Icon name="search" small />
          <input ref={(el) => (filterInput = el)} type="search" placeholder={t('side.search')} aria-label={t('side.search')} value={query()} onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={(e) => {
            if (e.key === 'Escape' && filterOpen()) { e.stopPropagation(); toggleFilter(); }
          }} />
        </label>
      </Show>
      {/* A place of its own, in words: what the AI can be given, never one more icon among the usage lines. */}
      <Show when={props.onCatalog}>
        <button type="button" class="side-place" ref={fitHint} data-catalog-tab aria-pressed={!!props.catalogOpen} onClick={props.onCatalog}>
          <Icon name="puzzle" small /><span>{t('area.catalog')}</span><small>{t('area.catalogHint')}</small>
        </button>
      </Show>
      {/* Outside the list, so it stays in sight however far the list scrolls. */}
      <div role="status">
        <Show when={view() !== 'active'}>
          <p class="view-note">
            <span>{t(view() === 'all' ? 'side.showingAll' : 'side.showingArchived')}</span>
            <button type="button" class="quiet sm" onClick={() => { setView('active'); list?.querySelector<HTMLElement>('.list-view')?.focus(); }}>{t('side.showActive')}</button>
          </p>
        </Show>
      </div>
      {/* Each keystroke of a search filters the list: rows change at once instead of sliding on every letter. */}
      <div class="side-scroll" data-motion={query() ? 'none' : undefined} onKeyDown={(e) => {
        if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const row = e.target instanceof HTMLButtonElement && e.target.matches('.item, .helper-fold') ? e.target : undefined;
        if (!row) return;
        const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button.item, button.helper-fold')]
          .filter((button) => !button.disabled && !button.closest('[inert], [aria-hidden="true"]') && button.getClientRects().length > 0);
        const index = rows.indexOf(row);
        if (index < 0) return;
        let next: HTMLButtonElement | undefined;
        if (e.key === 'ArrowDown') next = rows[Math.min(index + 1, rows.length - 1)];
        else if (e.key === 'ArrowUp') next = rows[Math.max(index - 1, 0)];
        else if (e.key === 'Home') next = rows[0];
        else if (e.key === 'End') next = rows.at(-1);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const parent = row.closest<HTMLElement>('.proj');
          const head = parent?.querySelector<HTMLButtonElement>(':scope > .prow > .item');
          const id = parent?.dataset.projectId ?? parent?.dataset.chatGroupId;
          if (!head || !id) return;
          if (row !== head) {
            if (e.key !== 'ArrowLeft') return;
            next = head;
          } else if (e.key === 'ArrowLeft') toggle(id, false);
          else if (head.getAttribute('aria-expanded') !== 'true') toggle(id, true);
          else next = rows[index + 1]?.closest('.proj') === parent ? rows[index + 1] : head;
        } else return;
        e.preventDefault();
        if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }
      }} onMouseLeave={() => (setConfirming(undefined), setLosing(undefined))} ref={(el) => { list = el; animateList(el, true); }}>
        <Show when={!inChat()}>
        <section class="projects" aria-labelledby="side-projects" ref={(el) => animateList(el, true)}>
          <div class="group-h">
            <h2 id="side-projects">{t('side.projectFolders')}</h2>
            <Show when={props.projects.length > 0}><ViewButton /></Show>
            <button class="plus" data-action="add-project" aria-label={t('side.addProject')} title={t('side.addProject')} onClick={() => props.onAddProject()}>
              <Icon name="plus" small />
            </button>
          </div>
          <Show
            when={props.projects.length > 0}
            fallback={
              <div class="side-empty">
                <p>{t('empty.openProjectBody')}</p>
                <Peek />
                <span>{t('side.noProjects')}</span>
              </div>
            }
          >
            <Kept each={projects()} key={(p) => p.id}>
              {(p) => {
                const tail = () => tailOf(props.running, p().id);
                const count = createMemo(() => inProject(p()).length);
                const here = () => props.place.area === 'project' && props.place.projectId === p().id;
                const shown = keepForExit(() => expanded(p()));
                const gone = () => p().state === 'missing' || p().state === 'disconnected';
                const findFolder = () => (props.onFindProjectFolder ? props.onFindProjectFolder(p().id) : void api.repointProject(p().id).catch((err) => props.onError?.(err)));
                const removeFromFaber = () => (props.onRemoveProject ? props.onRemoveProject(p().id) : void api.removeProject(p().id).then(() => forgetProject(p().id), (err) => props.onError?.(err)));
                const pause = (on: boolean) => void mutate(opt.projectPaused(p().id, on), () => api.projectPause(p().id, on)).catch((err) => props.onError?.(err));
                // One list for the right-click and the ⋯ button, so neither knows an action the other lacks.
                const actions = (): MenuItem[] => gone()
                  ? [
                      { id: 'find', label: t('projects.findFolder'), run: findFolder },
                      { id: 'remove', label: t('projects.removeFromFaber'), danger: true, confirm: t('menu.removeConfirm'), disabled: () => tail().running, run: removeFromFaber },
                    ]
                  : [
                      { id: 'new', label: t('menu.newHere'), run: () => (toggle(p().id, true), props.onNewIn(p().id)) },
                      ...(props.onAtlas ? [{ id: 'atlas', label: t('atlas.title'), run: () => props.onAtlas?.(p().id) }] : []),
                      { id: 'open', label: t('menu.openFolder'), run: () => void api.showProject(p().id).catch((err) => props.onError?.(err)) },
                      // The terminal belongs to a conversation, so a project without one has none to open.
                      ...(props.onProjectTerminal && count() > 0 ? [{ id: 'terminal', label: t('menu.openTerminal'), run: () => props.onProjectTerminal?.(p().id) }] : []),
                      // A pause also cuts a reply that waits for an answer, a helper or a command, so any of them makes it ask once more.
                      p().paused
                        ? { id: 'resume', label: t('menu.resumeProject'), run: () => pause(false) }
                        : { id: 'pause', label: t('set.projects.pause'), confirm: props.running.some((i) => i.area === 'project' && i.projectId === p().id) ? t('projects.pauseConfirm') : undefined, run: () => pause(true) },
                      { id: 'remove', label: t('menu.removeProject'), danger: true, confirm: t('menu.removeConfirm'), disabled: () => tail().running, run: () => void mutate(opt.withoutProject(p().id), () => api.removeProject(p().id)).then(() => forgetProject(p().id), (err) => props.onError?.(err)) },
                    ];
                return (
                  <div class="proj" data-project-id={p().id} data-folder-state={p().state ?? 'present'}>
                    <div
                      class="prow"
                      classList={{ gone: gone() }}
                      onContextMenu={(e) => openMenu(e, actions())}
                    >
                      <button
                        class="item"
                        aria-current={here() && !props.catalogOpen ? (props.place.id ? 'location' : 'true') : undefined}
                        aria-expanded={expanded(p())}
                        title={p().path}
                        onClick={() => {
                          // A second click on the project the user is in folds its conversations.
                          toggle(p().id, !(here() && open().has(p().id)));
                          props.onProject(p().id);
                        }}
                      >
                        <Icon name="folder" small /><span class="t">{p().name}</span>
                        <Show when={p().paused}><span class="paused-tag">{t('projects.paused')}</span></Show>
                        <span class="project-count num" aria-label={t('side.conversationCount', { n: count() })}>{count()}</span>
                        <Show when={!expanded(p()) && tail().running && tail().needs === 0}>
                          <StateGlyph state="working" small label={t('side.running')} />
                        </Show>
                        {/* Amber always comes with its words, as on the run button and in the running column. */}
                        <Show when={!expanded(p()) && tail().needs > 0}>
                          <span class="tail amber-tag">
                            <Icon name="ask" small />
                            {t('run.needs', { n: tail().needs })}
                          </span>
                        </Show>
                      </button>
                      <button class="more" aria-haspopup="menu" aria-label={t('side.actions', { name: p().name })} title={t('side.actions', { name: p().name })} onClick={(e) => openMenu(e, actions(), e.currentTarget)}>
                        <Icon name="more" small />
                      </button>
                      <button class="plus" aria-label={t('side.newIn', { name: p().name })} title={t('side.newIn', { name: p().name })} onClick={() => (toggle(p().id, true), props.onNewIn(p().id))}>
                        <Icon name="plus" small />
                      </button>
                    </div>
                    <Show when={gone()}>
                      <div class="proj-missing" role="status">
                        <p>{t(p().state === 'disconnected' ? 'projects.disconnectedNote' : 'projects.missingNote', { path: p().path })}</p>
                        <div class="proj-missing-actions">
                          <button type="button" class="btn" data-action="find-folder" onClick={findFolder}>
                            {t('projects.findFolder')}
                          </button>
                          <button type="button" class="btn ghost" data-action="remove-project" disabled={tail().running} onClick={(e) => confirmProjectRemoval(e, removeFromFaber)}>
                            {t('projects.removeFromFaber')}
                          </button>
                        </div>
                      </div>
                    </Show>
                    <div class="fold" classList={{ open: expanded(p()) }} inert={!expanded(p())}>
                      <div class="fold-inner">
                        <Show when={shown()}>
                          <div class="proj-chats" ref={animateList}>
                            <Show when={projectItems(p()).pins.length > 0}>
                              <ConversationGroup label={t('side.pinned')}>
                                <Folded items={projectItems(p()).pins} />
                              </ConversationGroup>
                            </Show>
                            {/* Conversations an agent started fold into one line under the one that started them. */}
                            <Folded items={projectItems(p()).rest} />
                          </div>
                        </Show>
                      </div>
                    </div>
                  </div>
                );
              }}
            </Kept>
          </Show>
        </section>
        </Show>
        <Show when={inChat()}>
          <section class="chat-groups" classList={{ "no-groups": groups().length === 0 }} aria-labelledby="side-chat-groups">
            <div class="group-h"><span id="side-chat-groups">{t('side.chatHistory')}</span><ViewButton /><button class="plus" data-action="new-group" aria-label={t('group.create')} title={t('group.create')} onClick={() => (setView('active'), setNewGroup(true))}><Icon name="plus" small /></button></div>
            <Show when={newGroup()}><RenameBox title="" label="group.nameLabel" onDone={(name) => {
              setNewGroup(false);
              if (name?.trim()) void mutate(opt.withGroup({ id: `pending-${Date.now()}`, name: name.trim(), instructions: '', files: [], conversationIds: [] }), () => api.createChatGroup(name), 'answer').then((g) => { changed(); props.onGroup?.(g.id); toggle(g.id, true); }, (err) => props.onError?.(err));
            }} /></Show>
            <For each={groups().filter((g) => !archivedOnly() && (!searching() || matches(g.name, query())))}>{(g) => {
              const here = () => props.place.groupId === g.id || !!props.place.id && g.conversationIds.includes(props.place.id);
              const expanded = () => !searching() && open().has(g.id);
              const shown = keepForExit(expanded);
              const rows = () => props.conversations.filter((c) => c.area === 'chat' && g.conversationIds.includes(c.id) && listed(c));
              const sections = createMemo(() => groupChats(rows(), props.now, !searching()));
              const actions = (): MenuItem[] => [
                  { id: 'rename', key: 'r', label: t('menu.rename'), run: () => (renameDrafts.delete(`group:${g.id}`), setRenaming(g.id)) },
                  { id: 'delete', key: 'd', label: t('menu.delete'), danger: true, confirm: t('group.confirmDelete'), run: () => changeGroup(mutate(opt.withoutGroup(g.id), () => api.removeChatGroup(g.id))) },
                ];
              return <div class="proj" data-chat-group-id={g.id}>
                <div class="prow" onContextMenu={(e) => openMenu(e, actions())}>
                  <Show when={renaming() !== g.id} fallback={<RenameBox id={`group:${g.id}`} title={g.name} label="group.nameLabel" onDone={(name) => { setRenaming(undefined); if (name?.trim() && name.trim() !== g.name) changeGroup(mutate(opt.groupNamed(g.id, name), () => api.saveChatGroup(g.id, name))); }} />}>
                    <button class="item" aria-current={here() && !props.catalogOpen ? 'location' : undefined} aria-expanded={expanded()} onClick={() => { toggle(g.id, !(props.place.groupId === g.id && expanded())); props.onGroup?.(g.id); }}><Icon name="folder" small /><span class="t">{g.name}</span></button>
                  </Show>
                  <button class="more" aria-haspopup="menu" aria-label={t('side.actions', { name: g.name })} title={t('side.actions', { name: g.name })} onClick={(e) => openMenu(e, actions(), e.currentTarget)}><Icon name="more" small /></button>
                  <button class="plus" aria-label={t('group.newIn', { name: g.name })} title={t('group.newIn', { name: g.name })} onClick={() => { toggle(g.id, true); props.onNewGroupChat?.(g.id); }}><Icon name="plus" small /></button>
                </div>
                <div class="fold" classList={{ open: expanded() }} inert={!expanded()}><div class="fold-inner"><Show when={shown()}><div class="proj-chats" ref={animateList}>
                  <For each={sections().map((section) => section.group)}>{(group) => <ConversationGroup label={t(`side.${group}` as Key)} pinned={group === 'pinned'} dim={group !== 'pinned' && group !== 'today'}><Rows chats={sections().find((section) => section.group === group)?.chats ?? []} /></ConversationGroup>}</For>
                </div></Show></div></div>
              </div>;
            }}</For>
          </section>
          <div class="list" ref={(el) => animateList(el, true)}>
            {/* The groups are keyed by their name and the rows by their conversation, so a refresh builds again only what changed. */}
            <For each={chats().map((g) => g.group)}>
              {(group) => (
                <ConversationGroup label={t(`side.${group}` as Key)} pinned={group === 'pinned'} dim={group !== 'pinned' && group !== 'today'}>
                  <Rows chats={chats().find((g) => g.group === group)?.chats ?? []} />
                </ConversationGroup>
              )}
            </For>
          </div>
        </Show>
        <Show when={noneArchived()}>
          <div class="side-empty none-archived">{t(inChat() ? 'side.noArchived' : 'side.noArchivedProjects')}</div>
        </Show>
        <Show when={searching()}>
          <section class="message-hits" aria-labelledby="side-message-hits" aria-busy={waiting()}>
            <div class="group-h" id="side-message-hits">{t('side.messages')}</div>
            <Show when={waiting()}><div class="side-empty" role="status">{t('side.searching')}</div></Show>
            <Show when={searchFailed()}><div class="side-empty" role="status">{t('side.searchFailed')}</div></Show>
            <For each={shownHits()}>{(hit) => (
              <button type="button" class="message-hit" onClick={() => props.onMessage?.(hit)}>
                <span class="hit-heading">
                  <span class="hit-title">{hit.title}</span>
                  <Show when={props.conversations.find((c) => c.id === hit.conversationId)?.archived}>
                    <span class="tag-quiet">{t('archive.tag')}</span>
                  </Show>
                </span>
                <span class="hit-snippet">
                  <For each={hit.highlights}>{(range, i) => <>
                    {hit.snippet.slice(i() ? hit.highlights[i() - 1]!.end : 0, range.start)}
                    <mark>{hit.snippet.slice(range.start, range.end)}</mark>
                  </>}</For>
                  {hit.snippet.slice(hit.highlights.at(-1)?.end ?? 0)}
                </span>
              </button>
            )}</For>
            <Show when={nothing()}><div class="side-empty" role="status">{t('side.noMatch')}</div></Show>
          </section>
        </Show>
      </div>
      <div class="side-foot" data-tour="run">
        <Show when={props.onRunning}>
          <Show when={(props.runningCount ?? 0) > 0}>
          <button type="button" class="foot-status" aria-controls="running" onClick={() => props.onRunning?.(false)}>
            <span class="live" aria-hidden="true" /><span>{t('side.running')}</span><span class="num">{props.runningCount ?? 0}</span><Icon name="right" small />
          </button>
          </Show>
          <Show when={(props.attentionCount ?? 0) > 0}>
          <button type="button" class="foot-status needs-you" aria-controls="running" onClick={() => props.onRunning?.(true)}>
            <Icon name="ask" small /><span>{t('run.needsYou')}</span><span class="num">{props.attentionCount ?? 0}</span><Icon name="right" small />
          </button>
          </Show>
        </Show>
        <div class="foot-row">
        <div class="usage" role="group" aria-label={t('quota.label')}>
          <Show when={props.vendors.length > 0}><span class="usage-h">{t('quota.heading')}</span></Show>
          <For each={props.vendors}>
            {(v) => {
              const q = () => lineReading(props.quotas, v, props.now);
              const fresh = () => freshness(props.usage, v, q()?.window);
              const free = () => Math.max(0, Math.min(1, 1 - (q()?.used ?? 1)));
              // Old readings can overstate how much is left while new use is still being counted (C010).
              const share = () => floorOnly(fresh(), props.now) ? t('quota.atMost', { share: percent(free()) }) : percent(free());
              const low = () => props.usage?.find((u) => u.vendor === v)?.state === 'low';
              const today = () => {
                const reading = q();
                const available = reading && weeklyAvailable(reading, props.now);
                return available === undefined ? '' : t('quota.availableToday', { share: percent(available, 2) });
              };
              const details = () =>
                q()
                  ? [
                      `${t('quota.window', { window: windowName(q()!.window) })} · ${untilReset(q()!.resetsAt)}`,
                      today(),
                      ...otherReadings(props.quotas, v, props.now, q()).map((o) => `${t('quota.window', { window: windowName(o.window) })}: ${percent(o.used)}`),
                      fresh().uncountedPoints ? t('quota.uncounted', { share: `${fresh().uncountedPoints}%` }) : '',
                      fresh().readAt !== undefined ? t('quota.read', { when: ageWords(fresh().readAt!, props.now) }) : '',
                      fresh().counting ? t('quota.counting') : '',
                    ]
                  : [...otherReadings(props.quotas, v, props.now).map((o) => `${t('quota.window', { window: windowName(o.window) })}: ${percent(o.used)}`), t('quota.unavailable')];
              return (
                <button class="vendor" data-restore={`quota-${v}`} classList={{ low: low(), unread: !q() }} onClick={(e) => props.onSettings('usage', e.currentTarget)} title={[vendorName(v), ...details()].filter(Boolean).join(' · ')}>
                  <VendorMark vendor={v} />
                  <span class="name">{vendorName(v)}</span>
                  <Show when={q()}>
                    <span class="meter" aria-hidden="true">
                      <i style={{ 'clip-path': `inset(0 ${Math.round((1 - free()) * 100)}% 0 0)` }} />
                    </span>
                  </Show>
                  <Show when={q()}>
                    <span class="share num">{share()}</span>
                    <span class="used">{t('quota.free')}</span>
                  </Show>
                  <Show when={q() && fresh().counting}>
                    <span class="sr">{t('quota.counting')}</span>
                  </Show>
                  <Show when={today()}>{(value) => <span class="sr">{value()}</span>}</Show>
                  <Show when={!q()}><span class="unavailable">{t('side.usage')}</span></Show>
                </button>
              );
            }}
          </For>
          <Show when={props.vendors.length === 0}>
            <span class="note">{t('side.noAi')}</span>
          </Show>
          <Show when={props.remindConnect}>
            <button type="button" class="vendor more" data-restore="connect-more" onClick={() => props.onConnect?.()}>
              <Icon name="plus" small />
              <span>{t('side.connectMore')}</span>
            </button>
          </Show>
        </div>
        </div>
        <button type="button" class="side-place" data-restore="settings" aria-label={t('settings.open')} title={`${t('settings.open')} (${keysOf('settings')}) · ${t('side.version', { version: props.version })}`} onClick={(e) => props.onSettings(undefined, e.currentTarget)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
            <path d="m10 3 4 0 1 3 2 1 3 0 2 4-2 2v2l1 2-3 3-3-1-2 1-1 2-4-1-1-3-2-1-3-1v-4l3-1 1-2 0-3 3-2Z" /><circle cx="12" cy="12" r="3" />
          </svg>
          <span>{t('settings.open')}</span>
        </button>
        {/* The update: a calm line while one downloads at open, a quiet control once one waits for a restart. */}
        <UpdateFailed status={props.update ?? { phase: 'none' }} version={props.version} />
        <UpdateLine status={props.update ?? { phase: 'none' }} />
        <Show when={props.update?.phase === 'ready'}>
          <button
            type="button"
            class="upd act"
            title={t('update.readyHint')}
            onClick={() => props.onRestart?.()}
          >
            {t(props.update?.failed ? 'update.restartRetry' : 'update.ready')}
          </button>
        </Show>
      </div>
      {/* The question a conversation's cross asks is heard too: the button under the focus changes without a word. */}
      <div class="sr-only delete-said" role="status">{asked()}</div>
    </>
  );
}
