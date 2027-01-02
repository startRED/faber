import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { Dynamic } from 'solid-js/web';
import { api, failureOf, type OpenHit, type OwnServerDraft, type Project, type RemovedSkill, type SkillDraft, type SkillMode, type ToolKit, type ToolRow, type Vendor } from './api.ts';
import { Toggle } from './controls.tsx';
import { Icon, type GlyphName } from './Glyphs.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { catalogName, failureText, fromEngine, lang, nameOwnSkills, t } from './i18n.ts';
import { about, computer, ComputerCard, credit, glyph, glyphs, hasCopy, hasMode, isSkill, job, lineOf, shortOf, megabytes, mine, MODES, modeOf, ModeSelect, needsChrome, needsNode, needsPerson, needsUv, NODE, outdated, plugin, PluginLimits, removedCopy, retired, RuntimeInfo, stuck, subjectName, SUBJECTS, unavailable, words, written } from './catalog-rows.tsx';
import { CatalogInventory } from './CatalogInventory.tsx';
import { OutsideTools } from './OutsideTools.tsx';
import { CatalogGuides, matchingGuides } from './CatalogGuides.tsx';
import { catalogPipeline, CatalogPipelineDetail, CatalogPipelineRows, matchingPipelines } from './CatalogPipelines.tsx';
import { type Kit, type KitActions, kitAbout, KitDetail, kitName, KitRows, KitShelf, leaving } from './CatalogKits.tsx';
import { McpServers, OwnServers } from './McpServers.tsx';
import { findWords } from './find-words.ts';
import { keysOf, pressed } from './keys.ts';
import { Peek } from './Mark.tsx';
import { animateList } from './motion.ts';
import { askAi, asks, CREATE, dropAsk, forgetAsks, keepRequest, keepSkill, keptSkill, NEW, stopAsking } from './skill-draft.ts';
import { AskPanel, SkillCompare, SkillCreate, SkillEditor } from './SkillEditor.tsx';
import { SkillGlance, SkillReader } from './SkillReader.tsx';

const PAGE = 48;
/** Where the person is: the first screen, what they have, or one subject. */
type View = 'kits' | 'installed' | (string & {});
/** What of their own shelf the person looks at. */
const FILTERS = ['all', 'own', 'needs', 'off'] as const;
type Filter = typeof FILTERS[number];
type Batch = 'install' | 'on' | 'off' | 'remove' | 'update';
// The actions that replace or delete files ask once for the whole selection.
type Asked = 'remove' | 'update';
const fits = (row: ToolRow, action: Batch) => computer(row) && (action === 'install' || action === 'on' || action === 'update') ? false
  : action === 'install' ? !unavailable(row) && (!hasCopy(row) || removedCopy(row)) && !row.installed
  : action === 'update' ? outdated(row)
  : action === 'remove' ? row.installed && !row.own : row.installed && !stuck(row) && (row.enabled === false) === (action === 'on');

// What was filtered, searched, paged and selected, held while Faber runs: leaving the Catalog and coming back finds it as it was.
const held: { query: string; source: string; view: View; filter: Filter; page: number; trail: string[] } = { query: '', source: '', view: 'kits', filter: 'all', page: 0, trail: [] };

// The work itself, held the same way: a download of minutes goes on when the person leaves, and the Catalog that opens
// next shows it, its queue and what failed. A quick change (a switch, a removal, a question) holds the others off with
// `busy`; a download holds only its own item.
const [busy, setBusy] = createSignal(false);
const [downloading, setDownloading] = createSignal<string[]>([]);
const [failures, setFailures] = createSignal<{ id: string; action: 'install' | 'replace'; text: string }[]>([]);
const [picked, setPicked] = createSignal<string[]>([]);
/** The running batch: what is left of it starts with the item in hand. */
const [batch, setBatch] = createSignal<{ action: Batch; left: string[]; total: number }>();
/** The kit whose button started the running batch. */
const [batchKit, setBatchKit] = createSignal<string>();
const [batchError, setBatchError] = createSignal<{ text: string; action: Batch }>();
// Stop asked during a batch: the item in hand finishes, the rest stay selected.
const [stopping, setStopping] = createSignal(false);
/** What this item failed at is over: it was seen on its page, tried again or changed in another way. */
const forgive = (id?: string) => setFailures((list) => list.filter((one) => one.id !== id));
const downloads = (action?: Batch) => action === 'install' || action === 'update';
/** Whether this item's files are on their way now, by its own button or as the batch's item in hand. */
const fetching = (id: string) => downloading().includes(id) || (downloads(batch()?.action) && batch()!.left[0] === id);
const taken = (id: string) => downloading().includes(id) || !!batch()?.left.includes(id);
/** The Catalog on screen reads the store again: how work started in one that closed reaches the one open now. */
let reread: (() => void) | undefined;

/** Back to an unfiltered list with no work, for the screen checks that each start from a fresh Catalog. */
export const forgetCatalogView = (): void => {
  Object.assign(held, { query: '', source: '', view: 'kits', filter: 'all', page: 0, trail: [] });
  forgetAsks();
  setBusy(false); setDownloading([]); setFailures([]); setPicked([]); setBatch(undefined); setBatchError(undefined); setStopping(false);
};

/** The next Catalog opens on this item's detail: the context meter's list of the tools a conversation has links here. */
export const showInCatalog = (id: string): void => { held.trail = [id]; };

/** Browse only while open: no CLI launch, polling or hidden list. `onUse` starts a conversation with these words. */
export function Catalog(props: { projects: Project[]; projectId?: string; vendors: Vendor[]; conversations?: readonly { id: string; title: string }[]; onUse?: (text: string) => void }) {
  const [rows, setRows] = createStore<ToolRow[]>([]);
  const [drafts, setDrafts] = createSignal<SkillDraft[]>([]);
  const [deleted, setDeleted] = createSignal<RemovedSkill[]>([]);
  const [error, setError] = createSignal<string>();
  const [retry, setRetry] = createSignal<() => void>();
  const [loading, setLoading] = createSignal(true);
  const [query, setQuery] = createSignal(held.query);
  const [source, setSource] = createSignal(held.source);
  const [kitList, setKitList] = createSignal<ToolKit[]>([]);
  const [view, setView] = createSignal<View>(held.view);
  const [filter, setFilter] = createSignal<Filter>(held.filter);
  const [page, setPage] = createSignal(held.page);
  /** The pages opened one from another, the one on screen last: an item from a kit, its editor from the item. */
  const [trail, setTrail] = createSignal<string[]>(held.trail);
  const selected = () => trail().at(-1);
  createEffect(() => { Object.assign(held, { query: query(), source: source(), view: view(), filter: filter(), page: page(), trail: trail() }); });
  const [confirming, setConfirming] = createSignal(false);
  // What the person was about to do with computer control, while its card waits for their answer.
  const [asking, setAsking] = createSignal<'install' | 'toggle' | 'restore'>();
  const [replacement, setReplacement] = createSignal<Awaited<ReturnType<typeof api.toolsPrepareReplacement>>>();
  /** While the question is about a whole kit: its name and how many items another kit keeps. Missing for items picked by hand. */
  const [staying, setStaying] = createSignal<{ name?: string; n: number }>();
  let preparation = 0;
  let cancelReplacement: HTMLButtonElement | undefined;
  const [removed, setRemoved] = createSignal<{ id: string; enabled: boolean; own?: 'copy' | 'whole'; name?: string }>();
  /** Said on the page of a skill just saved. */
  const [saved, setSaved] = createSignal<string>();
  createEffect(() => { if (saved() === t('skill.savedNow') || saved() === t('skill.savedOff')) { const timer = setTimeout(() => setSaved(undefined), 6000); onCleanup(() => clearTimeout(timer)); } });
  const [tab, setTab] = createSignal<'about' | 'read'>('about');
  const [version, setVersion] = createSignal<string>();
  const [revision, setRevision] = createSignal(0);
  const [confirmingBatch, setConfirmingBatch] = createSignal<Asked>();
  // "Check for updates": what the one look found, shown until the next press or the next batch.
  const [looked, setLooked] = createSignal<{ busy?: boolean; updates?: number; app?: boolean; error?: string }>();
  /** Whose rules the list shows: every project's, or one project's. */
  const [projectChoice, setProjectChoice] = createSignal('');
  // The open shelf: public directories, asked only when the person submits the search, never on open or while typing.
  const [found, setFound] = createSignal<{ query: string; hits?: OpenHit[]; error?: string }>();
  let asked = 0;
  const projectId = () => props.projects.some((p) => p.id === projectChoice()) ? projectChoice() : undefined;
  let gone = false;
  let stop: (() => void) | undefined;
  let readStarted = false;
  let read = 0;
  let reading = 0;
  let refreshAfterAction = false;
  let search: HTMLInputElement | undefined;
  let surface: HTMLElement | undefined;
  let results: HTMLElement | undefined;
  let detail: HTMLHeadingElement | undefined;
  let undo: HTMLButtonElement | undefined;
  let cancelBatch: HTMLButtonElement | undefined;
  let returnCard: HTMLElement | undefined;
  const take = (list: ToolRow[]) => {
    nameOwnSkills(Object.fromEntries(list.filter(written).map((row) => [row.id, row.own!.name])));
    setRows(reconcile(list));
    rememberRemoved(list);
  };
  /** What waits for the person or can still come back, beside the rows. */
  const readDrafts = () => Promise.all([
    api.skillDrafts().then((list) => { if (!gone) setDrafts(list); }, () => {}),
    api.skillRemoved().then((list) => { if (!gone) setDeleted(list); }, (e) => { if (!gone) setError(failureText(e)); }),
  ]);
  const load = async () => {
    setLoading(true);
    setError(undefined);
    try {
      await api.toolsClearRemoved();
      readStarted = true;
      const current = ++read;
      const [list, found] = await Promise.all([api.toolsList(), api.toolsKits().catch(() => [])]);
      if (!gone) setKitList(found);
      if (!gone && current === read) take(list);
      void readDrafts();
    } catch (err) {
      if (!gone) { setError(failureText(err)); setRetry(() => () => void load()); }
    } finally { if (!gone) setLoading(false); }
  };
  // The screen's optimistic rows and the engine's replies differ in shape (absent or null status, the flag of a removed item): compare what the screen shows.
  const same = (list: readonly ToolRow[]) => JSON.stringify(list.map((r) => [r.id, r.installed, r.installed ? r.enabled !== false : true, r.status ?? null, !!r.older, hasCopy(r), r.removedEnabled ?? null, r.version ?? null, r.nodeAvailable ?? null, r.uvAvailable ?? null, r.runtimeAvailable ?? null, r.runtimeFits ?? null, r.mode ?? null, r.modes ?? null, r.own ?? null]));
  const rememberRemoved = (list: readonly ToolRow[]) => {
    const row = list.find((row) => !row.installed && typeof row.removedEnabled === 'boolean');
    if (row) setRemoved({ id: row.id, enabled: row.removedEnabled! });
  };
  const refresh = async () => {
    if (gone) return;
    if (busy()) { refreshAfterAction = true; return; }
    const current = ++read;
    reading++;
    try {
      const list = await api.toolsList();
      if (!gone && current === read) {
        // Rereading the inventory remounts the server switches: only when the catalog really changed, never for an identical catch-up read.
        const changed = same(list) !== same(rows);
        take(list);
        if (changed) setRevision((v) => v + 1);
      }
      void readDrafts();
    } catch (err) {
      if (!gone && current === read) { setError(failureText(err)); setRetry(() => () => void refresh()); }
    } finally { reading--; }
  };
  // A finished change shows at once in the rows it was made from. A list read before it ended is stale: it is read again.
  const settle = (id: string, change: (row: ToolRow) => Partial<ToolRow>) => {
    forgive(id);
    if (gone) return reread?.();
    const at = rows.findIndex((row) => row.id === id);
    if (at >= 0) setRows(at, change(rows[at]));
    if (reading) void refresh();
  };
  // The end of any work, whether or not the Catalog that started it is still open.
  const finish = () => {
    if (gone) reread?.();
    else if (refreshAfterAction && !busy()) { refreshAfterAction = false; void refresh(); }
  };
  // The end of a download moves the focus only when its own button held it, never from someone reading or typing.
  const unheld = () => { const at = document.activeElement; return !at || at === document.body || !!at.closest('.catalog-hero-actions, .catalog-act, .catalog-batch, [data-catalog-replacement]'); };
  const onReread = () => void refresh();
  reread = onReread;
  onMount(() => {
    void api.on((event) => { if (event.type === 'catalog') void refresh(); }).then((unlisten) => {
      if (gone) unlisten();
      else { stop = unlisten; if (readStarted) void refresh(); }
    }).catch(() => {});
    void load();
  });
  const key = (event: KeyboardEvent) => {
    if (surface?.closest('[inert]') || document.querySelector('.pal-scrim, .keys-sheet, .cmenu')) return;
    if (pressed(event, 'find')) {
      event.preventDefault();
      setTrail([]);
      queueMicrotask(() => search?.focus());
    }
    if (event.defaultPrevented || event.key !== 'Escape') return;
    // A field keeps its own Escape: the search clears what was typed, and one being written never closes its page.
    const typing = event.target instanceof HTMLElement && event.target.matches('textarea, input:not([type=checkbox], [type=radio]), select');
    if (selected()) {
      if (typing) return;
      event.preventDefault();
      if (confirmingBatch()) unask();
      else if (replacement()) { setReplacement(undefined); ++preparation; queueMicrotask(focusDetail); }
      else if (asking()) setAsking(undefined);
      else if (confirming()) setConfirming(false);
      else back();
    } else if (event.target !== search && chosen().length && !busy() && !batch()) { event.preventDefault(); if (confirmingBatch()) unask(); else setPicked([]); }
    else if (!typing && (inSubject() || source())) { event.preventDefault(); go('kits'); queueMicrotask(() => search?.focus()); }
  };
  window.addEventListener('keydown', key);
  onCleanup(() => { gone = true; if (reread === onReread) reread = undefined; stop?.(); window.removeEventListener('keydown', key); });
  const kits = createMemo<Kit[]>(() => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    return kitList().map(({ id, items }) => ({ id, rows: items.flatMap((one) => byId.get(one) ?? []) })).filter((kit) => kit.rows.length);
  });
  const left = createMemo(() => rows.filter((row) => retired(row) && row.installed));
  const inSubject = () => view() !== 'kits' && view() !== 'installed';
  const subjects = createMemo(() => {
    const count = new Map<string, number>();
    for (const row of rows) if (!retired(row) && !written(row)) count.set(job(row), (count.get(job(row)) ?? 0) + 1);
    const known = [...SUBJECTS.filter((id) => count.has(id)), ...[...count.keys()].filter((id) => !SUBJECTS.includes(id))];
    return known.map((id) => ({ id, name: subjectName(id), n: count.get(id)! }));
  });
  const text = () => query().trim().toLocaleLowerCase();
  const owner = (row: ToolRow) => row.repo.split('/')[0]!;
  const owners = createMemo(() => [...new Set(rows.filter((row) => !retired(row) && !written(row)).map(owner))].sort((a, b) => a.localeCompare(b)));
  const fromSource = (row: ToolRow) => !source() || (source() === 'own' ? !!row.own : !written(row) && source() === `repo:${owner(row)}`);
  const showBuiltIns = () => view() !== 'installed' && !page() && (source() === 'faber' || !source() && text());
  const guides = createMemo(() => showBuiltIns() ? matchingGuides(text()) : []);
  const project = () => props.projects.find((one) => one.id === projectId());
  /** How the AI uses a skill where the person is looking. */
  const modeHere = (row: ToolRow): SkillMode => (projectId() ? row.modes?.[projectId()!] : undefined) ?? modeOf(row);
  const isOff = (row: ToolRow) => row.installed && (hasMode(row) ? modeHere(row) === 'off' : row.enabled === false);
  const holds = (row: ToolRow, one: Filter) => mine(row) && (one === 'all' || (one === 'own' ? !!row.own : one === 'needs' ? needsPerson(row) : isOff(row)));
  const matching = createMemo(() => {
    if (view() === 'kits' && !text() && !source()) return [];
    const here = rows.filter((row) => view() === 'installed' ? holds(row, filter()) : !retired(row) && fromSource(row) && (source() || text() || job(row) === view()) && !(inSubject() && !text() && written(row)));
    return findWords(here, query(), (row) => `${row.id} ${catalogName(row.id)} ${credit(row)} ${lineOf(row)} ${subjectName(row.job)} ${subjectName(job(row))} ${row.server ? t('catalog.kind.server') : ''}`);
  });
  const workflows = createMemo(() => showBuiltIns() ? matchingPipelines(text()) : []);
  /** A search answers with the kit of that work before its items. */
  const foundKits = createMemo(() => {
    if (source() || view() === 'installed' || !text() || page() !== 0) return [];
    const named = findWords(kits(), query(), ({ id }) => kitName(id));
    return (named.length ? named : findWords(kits(), query(), ({ id }) => kitAbout(id))).slice(0, 2);
  });
  createEffect(() => {
    if (loading()) return;
    const last = Math.max(0, Math.ceil(ordered().length / PAGE) - 1);
    if (page() > last) setPage(last);
  });
  /** Their own shelf in the order it is read: what waits for them, what they wrote, then each subject. A search keeps its own order. */
  const groupOf = (row: ToolRow) => needsPerson(row) ? 'needs' : written(row) ? 'own' : job(row);
  const inGroups = (list: readonly ToolRow[]) => {
    const order = ['needs', 'own', ...subjects().map((subject) => subject.id)];
    const at = (row: ToolRow) => { const i = order.indexOf(groupOf(row)); return i < 0 ? order.length : i; };
    return [...list].sort((a, b) => at(a) - at(b));
  };
  /** The skills read before every task have places of their own above the rest, unless one asks for the person. */
  const always = createMemo(() => rows.filter((row) => mine(row) && hasMode(row) && !stuck(row) && modeHere(row) === 'always'));
  const placed = () => view() === 'installed' && !text() && filter() === 'all' && rows.some((row) => mine(row) && hasMode(row));
  const ordered = createMemo(() => {
    if (placed()) { const above = new Set(always().filter((row) => !needsPerson(row)).map((row) => row.id)); return inGroups(matching().filter((row) => !above.has(row.id))); }
    return view() !== 'installed' || text() ? matching() : inGroups(matching());
  });
  const visible = () => ordered().slice(page() * PAGE, (page() + 1) * PAGE);
  const groups = createMemo(() => {
    if (view() !== 'installed' || text()) return [];
    const ids = [...new Set(visible().map(groupOf))];
    return ids.map((id) => ({ id, rows: visible().filter((row) => groupOf(row) === id), n: ordered().filter((row) => groupOf(row) === id).length, name: id === 'needs' ? t('catalog.filter.needs') : id === 'own' ? t('catalog.group.own') : subjectName(id) }));
  });
  /** Everything that waits for the person: skills AIs wrote, versions to look at and copies to repair. */
  const waiting = createMemo(() => rows.filter(needsPerson).length + drafts().length);
  // A new place starts at its top, without moving a person who has not scrolled past it.
  const go = (to: View, look: Filter = 'all') => {
    setView(to); setFilter(look); setSource(''); setPage(0);
    if (surface && results && surface.scrollTop > results.offsetTop) surface.scrollTop = 0;
  };
  let openTitle: HTMLElement | undefined;
  const reaching = () => !!shelf() && !shelf()!.hits && !shelf()!.error;
  const shelf = () => found()?.query === query().trim() ? found() : undefined;
  const ask = async () => {
    const text = query().trim();
    if (!text) return;
    const current = ++asked;
    setFound({ query: text });
    try {
      const hits = await api.toolsSearch(text);
      if (gone || current !== asked) return;
      const held = document.activeElement?.hasAttribute('data-catalog-ask');
      setFound({ query: text, hits });
      // The button leaves with the answer; the keyboard goes on from what came.
      if (held) queueMicrotask(() => openTitle?.focus());
    } catch (err) { if (!gone && current === asked) setFound({ query: text, error: failureText(err) }); }
  };
  // Who installed it: the person here, or the project agent in a named conversation (the agent's own install log).
  const origin = (row: ToolRow) => {
    const by = row.installedBy!;
    if (!by.conv) return t('catalog.by.you');
    const title = props.conversations?.find((c) => c.id === by.conv)?.title.trim();
    return title ? t(by.fullAccess ? 'catalog.by.aiFull' : 'catalog.by.ai', { title }) : t('catalog.by.aiSomewhere');
  };
  /** `id`, `kit:id`, `pipeline:id`, `edit:id` (or `edit:` for a new skill), `join:id`, `compare:id`, `draft:id` or `create`. */
  const opened = (kind: string) => { const at = selected(); return at?.startsWith(`${kind}:`) ? at.slice(kind.length + 1) : undefined; };
  const item = () => rows.find((r) => r.id === selected());
  const pipeline = () => catalogPipeline(selected());
  const kit = () => kits().find(({ id }) => id === opened('kit'));
  const rowOf = (id: string | undefined) => id ? rows.find((row) => row.id === id) : undefined;
  const status = (id: string) => { const row = rows.find((one) => one.id === id); return row && stuck(row); };
  const hasServer = (row: ToolRow, name: string) => (row.server && `faber-${row.id}` === name) || row.pluginParts?.some((part) => part.kind === 'server' && `faber-${row.id}--${part.id}` === name);
  const serverStatus = (name: string) => rows.find((row) => hasServer(row, name))?.status ?? undefined;
  const available = (name: string) => rows.some((r) => hasServer(r, name) && r.installed && r.enabled !== false && !r.status);
  const state = (row: ToolRow) => {
    if (stuck(row)) return fromEngine(row.status!);
    if (needsNode(row)) return t('catalog.needsNode');
    const now = t(row.installed ? row.enabled === false ? 'catalog.off' : 'catalog.on' : 'catalog.notInstalled');
    return row.status ? `${now} · ${fromEngine(row.status)}` : now;
  };
  const site = (row: ToolRow) => void api.openLink(row.home).catch((e) => setError(failureText(e)));
  // Rows the engine no longer lists drop out of the selection by themselves.
  const chosen = createMemo(() => rows.filter((row) => picked().includes(row.id)));
  const able = (action: Batch) => chosen().filter((row) => fits(row, action) && !taken(row.id));
  const unask = () => {
    setConfirmingBatch(undefined);
    // Nobody picked a kit's items one by one, so they do not stay picked.
    if (staying() !== undefined) { setStaying(undefined); setPicked([]); }
  };
  const pick = (id: string, on: boolean) => { setStaying(undefined); setConfirmingBatch(undefined); setBatchError(undefined); setPicked((list) => on ? [...list, id] : list.filter((x) => x !== id)); };
  const allShown = () => visible().length > 0 && visible().every((row) => picked().includes(row.id));
  const pickShown = () => {
    const ids = visible().map((row) => row.id), all = allShown();
    setConfirmingBatch(undefined); setBatchError(undefined);
    setPicked((list) => all ? list.filter((id) => !ids.includes(id)) : [...new Set([...list, ...ids])]);
  };
  const focusCard = (id: string) => queueMicrotask(() => !gone && unheld() && [...document.querySelectorAll<HTMLElement>('[data-catalog-card]')].find((el) => el.dataset.catalogCard === id)?.focus());
  // A kit is a selection made for the person: the same queue, Stop, failures and question as items picked by hand.
  const kitActions: KitActions = {
    able: (kit, action) => kit.rows.filter((row) => fits(row, action) && !taken(row.id)),
    held: () => busy() || !!batch(),
    working: (kit) => !!batch() && batchKit() === kit.id,
    run(kit, action, only) {
      if (busy() || batch()) return;
      setPicked(kitActions.able(kit, action).map((row) => row.id).filter((id) => !only || only.includes(id)));
      setBatchKit(kit.id);
      void runBatch(action).finally(() => setBatchKit(undefined));
    },
    remove(kit) {
      if (busy() || batch()) return;
      const out = leaving(kit, kits());
      if (out.length) askRemove(out, { name: kitName(kit.id), n: kit.rows.filter((row) => row.installed).length - out.length });
    },
  };
  const askRemove = (list: readonly ToolRow[], stays: { name?: string; n: number }) => {
    setStaying(stays);
    setBatchError(undefined);
    setPicked(list.map((row) => row.id));
    setConfirmingBatch('remove');
    queueMicrotask(() => cancelBatch?.focus());
  };
  // One item after another through the same store calls as the detail. Done items leave the selection; failed ones and
  // the ones the action did not fit stay, and the failure shows in the bar beside them, where the person is looking.
  const runBatch = async (action: Batch) => {
    const ids = able(action).map((row) => row.id);
    if (busy() || batch() || !ids.length) return;
    if (!downloads(action)) { ++read; setBusy(true); }
    setError(undefined); setRetry(undefined); setBatchError(undefined); setConfirmingBatch(undefined); setStaying(undefined); setStopping(false); setLooked(undefined);
    // Undo keeps only the latest single removal: a group removal says so in its question, and any group action on the
    // item waiting for Undo makes that Undo stale.
    if (action === 'remove' || ids.includes(removed()?.id ?? '')) setRemoved(undefined);
    const done: string[] = [];
    let reason = '';
    let stopped = 0;
    // It runs to its end with the Catalog closed too.
    for (const [index, id] of ids.entries()) {
      if (stopping()) { stopped = ids.length - index; break; }
      setBatch({ action, left: ids.slice(index), total: ids.length });
      try {
        // An update is the single item's review and replacement in one step: a fresh plan each time, never a stale one,
        // and each item through its own journal, so a failure or a crash never undoes the items already done.
        if (action === 'update') {
          const plan = await api.toolsPrepareReplacement(id);
          // Already at the checked pin (the agent updated it meanwhile): replacing again would only overwrite its backup.
          if (plan.from !== plan.to) await api.toolsReplace(plan.plan);
          done.push(id);
          settle(id, () => ({ installed: true, hasCopy: true, enabled: plan.enabled, status: undefined, older: undefined, version: plan.to }));
          continue;
        }
        // The last one removed is still here for Undo: bringing it back is the install, with its own on/off choice.
        if (action === 'install') await (removedCopy(rows.find((row) => row.id === id)!) ? api.toolsRestore(id) : api.toolsInstall(id));
        else if (action === 'remove') await api.toolsRemove(id);
        else if (hasMode(rows.find((row) => row.id === id)!)) await api.skillMode(id, action === 'on' ? 'auto' : 'off');
        else await api.toolsSetEnabled(id, action === 'on');
        done.push(id);
        // An install from this screen is logged as the person's; a removal clears the origin with the copy.
        settle(id, (row) => ({ installed: action !== 'remove', hasCopy: action !== 'remove', removedEnabled: undefined, enabled: action === 'install' ? row.enabled !== false : action !== 'off', ...(action === 'on' || action === 'off' ? { mode: action === 'on' ? 'auto' as const : 'off' as const } : {}), ...((action === 'on' || action === 'off') && row.older ? {} : { status: undefined, older: undefined }), installedBy: action === 'install' ? { fullAccess: false } : action === 'remove' ? undefined : row.installedBy }));
      } catch (err) { reason = failureText(err); }
    }
    const failed = ids.length - done.length - stopped;
    setBatch(undefined); setStopping(false);
    setPicked((list) => list.filter((id) => !done.includes(id)));
    if (failed) setBatchError({ text: `${t('catalog.batchFailed', { n: failed })} ${reason}`, action });
    else if (stopped) setBatchError({ text: t('catalog.batchStopped', { n: stopped }), action });
    else if (action === 'update' && !selected()) queueMicrotask(() => { if (!gone && unheld()) search?.focus(); });
    else focusCard(ids[0]);
    setRevision((v) => v + 1);
    if (!downloads(action)) setBusy(false);
    finish();
  };
  // One look: the inventory read again against the checked pins, and the app's own update check, which brings newer
  // checked pins with it. Nothing downloads from an item's source here.
  const lookForUpdates = async () => {
    if (busy() || batch() || looked()?.busy) return;
    setLooked({ busy: true }); setError(undefined); setRetry(undefined);
    const current = ++read;
    reading++;
    const app = api.updateCheck().then((status) => status.phase === 'ready', () => false);
    try {
      const list = await api.toolsList();
      const ready = await app;
      // A batch that started meanwhile changes what this look found: its answer is dropped, never shown stale.
      if (gone || busy() || batch()) { if (!gone) setLooked(undefined); return; }
      if (current === read) { take(list); setRevision((v) => v + 1); }
      const updates = list.filter(outdated).length;
      setLooked({ updates, app: ready });
      // Every update is listed: words or a kind still chosen would hide some.
      if (updates) { setQuery(''); go('installed', 'needs'); }
    } catch (err) { if (!gone) setLooked({ error: failureText(err) }); } finally { reading--; }
  };
  const updateAll = () => {
    if (busy() || batch()) return;
    setBatchError(undefined);
    setPicked(rows.filter((row) => outdated(row) && !taken(row.id)).map((row) => row.id));
    setConfirmingBatch('update');
    queueMicrotask(() => cancelBatch?.focus());
  };
  const focusDetail = () => {
    if (gone) return;
    detail?.focus({ preventScroll: true });
    detail?.closest('[data-catalog]')?.scrollTo(0, 0);
  };
  /** Leaves every question of the page that closes. */
  const quiet = () => { ++preparation; setReplacement(undefined); setRetry(undefined); setConfirming(false); setAsking(undefined); setError(undefined); setSaved(undefined); setTab('about'); setVersion(undefined); };
  const show = (id: string, instead = false) => { quiet(); setTrail((all) => [...(instead ? all.slice(0, -1) : all).filter((one) => one !== id), id]); queueMicrotask(focusDetail); };
  const open = (id: string, button: HTMLElement) => { if (!selected()) returnCard = button; show(id); };
  const back = () => {
    const id = selected();
    quiet(); forgive(id);
    setTrail((all) => all.slice(0, -1));
    queueMicrotask(() => {
      const card = [...(surface?.querySelectorAll<HTMLElement>('[data-catalog-card], [data-catalog-pipeline], [data-catalog-kit]') ?? [])]
        .find((el) => el.dataset.catalogCard === id || `pipeline:${el.dataset.catalogPipeline}` === id || `kit:${el.dataset.catalogKit}` === id);
      (card ?? (selected() ? detail : returnCard?.isConnected ? returnCard : search))?.focus();
    });
  };
  /** The words of the way back: the page it returns to. */
  const backTo = () => {
    const before = trail().at(-2);
    if (before?.startsWith('kit:')) return kitName(before.slice(4));
    if (before === 'create') return t('skill.create.title');
    return before && rowOf(before) ? catalogName(before) : view() === 'installed' ? t('catalog.installed') : view() === 'kits' ? t('catalog.discover') : subjectName(view());
  };
  // One item's files on their way, from its own button. Its failure waits in a notice that names it, for whoever comes back.
  const download = async (id: string, action: 'install' | 'replace', bring: () => Promise<void>, after: (row: ToolRow) => Partial<ToolRow>): Promise<boolean> => {
    setError(undefined); setRetry(undefined); forgive(id);
    setDownloading((list) => [...list, id]);
    try {
      await bring();
      settle(id, after);
      if (removed()?.id === id) setRemoved(undefined);
      if (!gone && selected() === id && unheld()) queueMicrotask(focusDetail);
      setRevision((v) => v + 1);
      return true;
    } catch (err) {
      setFailures((list) => [...list, { id, action, text: failureText(err) }]);
      return false;
    } finally { setDownloading((list) => list.filter((one) => one !== id)); finish(); }
  };
  const change = async (id: string, action: 'install' | 'remove' | 'toggle' | 'restore', enabled = true, read_card = false): Promise<boolean> => {
    // Installing holds only its own item: the rest of the Catalog goes on during a long download.
    if (taken(id) || (busy() && action !== 'install')) return false;
    const row = rows.find((r) => r.id === id);
    if (row && computer(row) && !read_card && action !== 'remove' && !(action === 'toggle' && !enabled)) {
      if (selected() !== id) open(id, document.activeElement as HTMLElement);
      setAsking(action);
      return false;
    }
    setAsking(undefined);
    if (action === 'install') return download(id, 'install', () => api.toolsInstall(id), (row) => ({ installed: true, hasCopy: true, removedEnabled: undefined, enabled: row.enabled !== false, status: undefined, older: undefined, installedBy: { fullAccess: false } }));
    ++read;
    const wasEnabled = rows.find((r) => r.id === id)?.enabled !== false;
    const restoring = removed();
    setBusy(true); setError(undefined); setRetry(undefined);
    try {
      if (action === 'remove') await api.toolsRemove(id);
      else if (action === 'restore') await api.toolsRestore(id);
      else await api.toolsSetEnabled(id, enabled);
      forgive(id);
      if (gone) return true;
      // Update fields in place so a successful toggle keeps its native input and focus.
      const index = rows.findIndex((r) => r.id === id);
      // A removal clears the origin, and Undo writes no line, so it shows none.
      const by = action === 'toggle' ? rows[index]?.installedBy : undefined;
      if (index >= 0) setRows(index, { installed: action !== 'remove', hasCopy: action !== 'remove', removedEnabled: action === 'remove' ? wasEnabled : undefined, enabled: action === 'toggle' ? enabled : action === 'restore' ? restoring?.enabled !== false : true, ...(action === 'toggle' && rows[index]?.older ? {} : { status: undefined, older: undefined }), installedBy: by });
      if (action === 'remove') { setRemoved({ id, enabled: wasEnabled }); setConfirming(false); queueMicrotask(() => undo?.focus()); }
      else if (removed()?.id === id) setRemoved(undefined);
      if (action === 'restore') rememberRemoved(rows);
      if (action === 'restore') queueMicrotask(focusDetail);
      setRevision((v) => v + 1);
      return true;
    } catch (err) {
      if (!gone) { setError(failureText(err)); setRetry(() => () => void change(id, action, enabled, read_card)); }
      return false;
    } finally { setBusy(false); finish(); }
  };
  const prepareReplacement = async (id: string) => {
    if (busy() || taken(id)) return;
    const request = ++preparation;
    setBusy(true); setReplacement(undefined); setError(undefined); setRetry(undefined);
    try {
      const next = await api.toolsPrepareReplacement(id);
      if (!gone && request === preparation && selected() === id) {
        setReplacement(next);
        queueMicrotask(() => cancelReplacement?.focus());
      }
    } catch (err) {
      if (!gone && request === preparation && selected() === id) { setError(failureText(err)); setRetry(() => () => void prepareReplacement(id)); }
    } finally { setBusy(false); finish(); }
  };
  const replace = async (id: string) => {
    const prepared = replacement();
    if (busy() || taken(id) || !prepared) return;
    setReplacement(undefined);
    // A failed or stale plan is never submitted again: Try again prepares a new question.
    await download(id, 'replace', () => api.toolsReplace(prepared.plan), () => ({ installed: true, hasCopy: true, enabled: prepared.enabled, status: undefined, older: undefined, version: prepared.to }));
  };
  // ---- The person's own skills ----
  /** One quick change of a skill; the list is read again after it, so versions and what waits are true. */
  const own = async (work: () => Promise<unknown>, again: () => void): Promise<boolean> => {
    if (busy()) return false;
    ++read; setBusy(true); setError(undefined); setRetry(undefined);
    try { await work(); return true; }
    catch (err) { if (!gone) { setError(failureText(err)); setRetry(() => again); } return false; }
    finally { setBusy(false); if (gone) reread?.(); else await refresh(); }
  };
  /** The choice shows at once and goes back when it could not be saved. */
  const setMode = async (row: ToolRow, mode: SkillMode | null, where = projectId()): Promise<boolean> => {
    if (busy()) return false;
    const { id } = row, at = rows.findIndex((one) => one.id === id), before = { mode: row.mode, modes: row.modes, enabled: row.enabled };
    ++read; setBusy(true); setError(undefined); setRetry(undefined);
    setRows(at, where ? { modes: { ...before.modes, [where]: mode ?? undefined! } } : { mode: mode!, enabled: mode !== 'off' });
    try { await api.skillMode(id, mode ?? undefined, where || undefined); forgive(id); return true; }
    catch (err) {
      if (!gone) { const now = rows.findIndex((one) => one.id === id); if (now >= 0) setRows(now, { ...before, ...(where ? { modes: { ...before.modes, [where]: before.modes?.[where] ?? undefined! } } : {}) }); setError(failureText(err)); if (failureOf(err).key !== 'error.tools.own.always') setRetry(() => () => void setMode(row, mode, where)); }
      return false;
    } finally { setBusy(false); finish(); }
  };
  const aside = (id: string) => `deleted:${id}`;
  /** Never over what was typed since: those words stay, and the older ones go on waiting. */
  const wordsBack = (id: string) => { const kept = keptSkill(aside(id)); if (kept && !keptSkill(id) && keepSkill(id, kept)) keepSkill(aside(id), undefined); };
  const removeOwn = async (row: ToolRow) => {
    const { id } = row, gone_ = { id, enabled: row.enabled !== false, own: row.own!.copy ? 'copy' as const : 'whole' as const, name: catalogName(id) };
    if (!await own(() => api.skillRemove(id), () => void removeOwn(row)) || gone) return;
    // What was typed and not saved goes with the skill, and comes back with it, today or in a month.
    if (keepSkill(aside(id), keptSkill(id))) keepSkill(id, undefined);
    setRemoved(gone_);
    if (gone_.own === 'whole') setTrail((all) => all.filter((one) => one !== id && !one.endsWith(`:${id}`)));
    else setTrail((all) => all.filter((one) => !one.endsWith(`:${id}`)));
    queueMicrotask(() => undo?.focus());
  };
  const undoRemoval = async () => {
    const last = removed()!;
    if (!last.own) return void change(last.id, 'restore');
    if (await own(() => api.skillRestore(last.id), () => void undoRemoval()) && !gone) { wordsBack(last.id); setRemoved(undefined); if (selected() !== last.id) show(last.id); }
  };
  const bringBack = async (one: RemovedSkill) => {
    const { id } = one;
    if (await own(() => api.skillRestore(id), () => void bringBack(one)) && !gone) { wordsBack(id); if (removed()?.id === id) setRemoved(undefined); show(id); }
  };
  /** The checked original that waits comes first; then the person sees what is different. */
  const lookAtOriginal = async (row: ToolRow, button: HTMLElement) => {
    const { id } = row;
    if (row.own?.original === 'waiting') {
      if (!await download(id, 'replace', async () => { const plan = await api.toolsPrepareReplacement(id); if (plan.from !== plan.to) await api.toolsReplace(plan.plan); }, () => ({})) || gone) return;
      await refresh();
    }
    if (!gone) open(`compare:${id}`, button);
  };
  /** Asked on the skill's page, answered on the page that writes it. */
  const askChange = async (row: ToolRow, request: string) => {
    const { id } = row;
    try {
      const { use = '', body = '' } = keptSkill(id) ?? await api.skillRead(id);
      void askAi(id, { id, name: catalogName(id), use, body }, request);
      if (!gone && selected() === id) show(`edit:${id}`);
    } catch (e) { if (!gone) setError(failureText(e)); }
  };
  const keepTheirs = async (row: ToolRow) => { if (await own(() => api.skillKeep(row.id), () => void keepTheirs(row)) && !gone) back(); };
  const bring = async () => {
    if (busy()) return;
    let id: string | null = null;
    if (await own(async () => { id = await api.skillBring(); }, () => void bring()) && !gone && id) { show(id, true); setSaved(t('skill.brought')); }
  };
  const create = (words?: string) => { if (words) keepRequest(words); returnCard = search; show('create'); };
  const afterSave = async (id: string) => {
    ++read; await refresh();
    if (gone) return;
    // A version saved after "back to the original" is the answer to that notice.
    if (removed()?.id === id) setRemoved(undefined);
    setTrail((all) => all.filter((one) => one !== id && one !== 'create' && one !== `compare:${id}`));
    if (trail().length) show(id, true); else show(id);
    const row = rowOf(id);
    setSaved(t(row && modeOf(row) === 'off' ? 'skill.savedOff' : 'skill.savedNow'));
  };
  const dropDraft = async (draft: SkillDraft) => {
    setDrafts((list) => list.filter((one) => one.id !== draft.id));
    if (selected() === `draft:${draft.id}`) back();
    await api.skillDraftDrop(draft.id).catch((err) => { if (!gone) setError(failureText(err)); void readDrafts(); });
  };
  // A manual draft can arrive while the AI is working. Finish that draft before consuming its proposal.
  const proposal = (read: boolean) => {
    const made = asks[CREATE]?.proposal;
    if (!made) return;
    const draft = keptSkill(NEW);
    if (draft && (draft.name !== made.name || draft.body !== made.body || draft.use !== made.use || Object.keys(draft.files).length)) {
      if (read) { show('edit:'); setSaved(t('skill.started.first')); }
      return;
    }
    if (!draft) keepSkill(NEW, { name: made.name, use: made.use, body: made.body, files: {}, base: null });
    keepRequest('');
    if (read) { dropAsk(CREATE); show('edit:'); setSaved(made.note); }
  };
  createEffect(on(() => [asks[CREATE]?.state === 'ready', selected() === 'create'] as const, ([ready, here]) => { if (ready) proposal(here); }));
  const use = (row: ToolRow) => props.onUse?.(`@${row.id} `);
  const again = (failure: { id: string; action: 'install' | 'replace' }, button: HTMLElement) => {
    if (failure.action === 'install') return void change(failure.id, 'install', true, true);
    if (selected() !== failure.id) open(failure.id, button);
    forgive(failure.id);
    void prepareReplacement(failure.id);
  };
  const projectServers = (row: ToolRow, names: { serverName?: string; serverNames?: string[] }) => <>
    <h2>{t('catalog.projectServers')}</h2><p class="hint">{t('catalog.projectChoice')}</p>
    <McpServers status={serverStatus} globallyEnabled={row.enabled !== false && !row.status} revision={revision()} projectId={projectId()} projects={props.projects} {...names} onError={(e) => { setError(failureText(e)); setRetry(() => () => { setError(undefined); setRevision((v) => v + 1); }); }} />
  </>;
  const count = (action: Batch) => able(action).length;
  const fetchingText = (row: ToolRow) => megabytes(row) ? t('catalog.downloadingSize', { n: megabytes(row) }) : t('catalog.downloading');
  const uvHelp = () => <button type="button" class="link" onClick={() => void api.openLink('https://docs.astral.sh/uv/getting-started/installation/').catch((e) => setError(failureText(e)))}>{t('catalog.getUv')}</button>;
  const nodeHelp = () => <button type="button" class="link" onClick={() => void api.openLink('https://nodejs.org/en/download').catch((e) => setError(failureText(e)))}>{t('catalog.getNode')}</button>;
  const tag = (row: ToolRow) => <Show when={row.own}><span class="catalog-tag">{t(row.own!.copy ? 'skill.tag.copy' : 'skill.tag.own')}</span></Show>;
  /** The one thing to do with an item now: get it, repair it, look at what changed, or say how the AI uses it. */
  const act = (row: ToolRow) => {
    const name = () => catalogName(row.id);
    return <div class="catalog-act">
      <Show when={fits(row, 'install')}><button type="button" class="btn secondary" data-catalog-install disabled={taken(row.id)} aria-label={taken(row.id) ? undefined : t('catalog.installName', { name: name() })} onClick={() => void change(row.id, 'install').then((done) => done && focusCard(row.id))}>{t(fetching(row.id) ? 'catalog.downloading' : taken(row.id) ? 'catalog.queued' : 'catalog.install')}</button></Show>
      <Show when={needsUv(row) && !row.installed}>{uvHelp()}</Show>
      <Show when={needsNode(row) && !row.installed}>{nodeHelp()}</Show>
      <Show when={hasCopy(row) && !removedCopy(row) && (outdated(row) || stuck(row))}><button type="button" class="btn secondary" data-catalog-fix aria-label={`${t(outdated(row) ? 'catalog.update' : 'catalog.replace')}: ${name()}`} disabled={busy() || taken(row.id)} onClick={(e) => open(row.id, e.currentTarget)}>{t(fetching(row.id) ? 'catalog.downloading' : taken(row.id) ? 'catalog.queued' : outdated(row) ? 'catalog.update' : 'catalog.replace')}</button></Show>
      <Show when={row.own?.original}><button type="button" class="btn secondary" data-catalog-compare aria-label={`${t('skill.compare')}: ${name()}`} disabled={busy() || taken(row.id)} onClick={(e) => void lookAtOriginal(row, e.currentTarget)}>{t(fetching(row.id) ? 'catalog.downloading' : 'skill.compare')}</button></Show>
      <Show when={row.installed && !stuck(row) && !retired(row)}><Show when={hasMode(row)} fallback={
        <Show when={!projectId() || view() !== 'installed' || selected()} fallback={<span class="hint">{t(row.enabled === false ? 'catalog.offEverywhere' : 'catalog.onEverywhere')}</span>}><input type="checkbox" role="switch" class="sw2" aria-label={t('catalog.switchName', { name: name() })} title={t(row.enabled === false ? 'catalog.off' : 'catalog.on')} checked={row.enabled !== false} aria-disabled={busy() || taken(row.id)} aria-busy={busy()} onClick={(e) => { if (busy() || taken(row.id)) e.preventDefault(); }} onChange={async (e) => { const box = e.currentTarget; if (!(await change(row.id, 'toggle', box.checked))) box.checked = row.enabled !== false; }} /></Show>}>
        <ModeSelect label={t('skill.mode.of', { name: name() })} mode={modeOf(row)} project={view() === 'installed' && !selected() && projectId() ? { own: row.modes?.[projectId()!] } : undefined} disabled={busy() || taken(row.id)} onPick={(mode) => setMode(row, mode, view() === 'installed' && !selected() ? projectId() : undefined)} />
      </Show></Show>
    </div>;
  };
  // The row shows kind, source and one action. The page adds licence and access.
  const line = (row: ToolRow) => <li class="catalog-row" classList={{ picked: picked().includes(row.id), off: isOff(row) }}>
    <button type="button" class="catalog-card" data-catalog-card={row.id} onClick={(e) => open(row.id, e.currentTarget)}>
      <span class="catalog-icon"><Icon name={glyph(row)} small /></span>
      <span class="catalog-identity"><span class="catalog-name"><span>{catalogName(row.id)}</span>{tag(row)}</span><span class="catalog-credit">{credit(row)}</span></span>
      <span class="catalog-description"><Show when={row.own?.original} fallback={shortOf(row)}>{t(row.own!.original === 'waiting' ? 'skill.original.waiting' : 'skill.original.changed')}</Show>
        <Show when={!row.installed}><RuntimeInfo row={row} /></Show>
        <Show when={row.status || (needsNode(row) && !row.installed)}><span class="catalog-line warn">{state(row)}</span></Show></span>
    </button>
    <input type="checkbox" class="catalog-pick" disabled={!!batch()} aria-label={t('catalog.pick', { name: catalogName(row.id) })} title={t('catalog.pick', { name: catalogName(row.id) })} checked={picked().includes(row.id)} onChange={(e) => pick(row.id, e.currentTarget.checked)} />
    {act(row)}
  </li>;
  const list = (rows: readonly ToolRow[]) => <ul class="catalog-rows"><For each={rows}>{line}</For></ul>;
  const pager = () => <Show when={ordered().length > PAGE}><nav class="catalog-pages" aria-label={t('catalog.pages')}><button class="btn" disabled={!page()} onClick={() => setPage(page() - 1)}>{t('catalog.previous')}</button><span aria-live="polite">{t('catalog.page', { n: page() + 1, total: Math.ceil(ordered().length / PAGE) })}</span><button class="btn" disabled={(page() + 1) * PAGE >= ordered().length} onClick={() => setPage(page() + 1)}>{t('catalog.next')}</button></nav></Show>;
  const pickAll = () => <Show when={visible().length > 1}><button type="button" class="btn ghost" data-catalog-pick-shown disabled={!!batch()} onClick={pickShown}>{t(allShown() ? 'catalog.unpickShown' : 'catalog.pickShown')}</button></Show>;
  const place = (id: View, name: string, n?: number) => <button type="button" class="catalog-tab" data-catalog-view={id} aria-pressed={id === 'installed' ? view() === id : view() !== 'installed'} onClick={() => go(id)}>{name}<Show when={n}><span>{n}</span></Show></button>;
  // What the selection offers and how its work goes, floating over whichever list or kit is open.
  const bar = () => (
    <Show when={chosen().length || batch()}><div class="catalog-batch" role="region" aria-label={t('catalog.selection')} data-catalog-batch>
      <Show when={batchError()}>{(failure) => <span class="catalog-batch-error" role="alert">{failure().text}<button class="btn" onClick={() => void runBatch(failure().action)}>{t('catalog.retry')}</button></span>}</Show>
      <span class="catalog-batch-count" aria-live="polite">{staying()?.name && !batch() ? '' : batch() ? t('catalog.batchWorking', { n: batch()!.total - batch()!.left.length + 1, total: batch()!.total }) : t('catalog.picked', { n: chosen().length })}</span>
      <Show when={batch()}><button class="btn" data-batch="stop" disabled={stopping()} onClick={() => setStopping(true)}>{t('catalog.batchStop')}</button></Show>
      <Show when={!batch()}><Show when={confirmingBatch()} fallback={<div class="catalog-batch-actions">
        {/* Only the actions that apply to something selected. */}
        <For each={(['install', 'on', 'off'] as const).filter((action) => count(action))}>{(action) => <button class="btn" classList={{ primary: action === 'install' }} data-batch={action} onClick={() => void runBatch(action)}>{t(`catalog.batch.${action}`, { n: count(action) })}</button>}</For>
        <For each={(['update', 'remove'] as const).filter((action) => count(action))}>{(action) => <button class="btn" classList={{ primary: action === 'update' }} data-batch={action} onClick={() => { if (!busy()) { setConfirmingBatch(action); queueMicrotask(() => cancelBatch?.focus()); } }}>{t(`catalog.batch.${action}`, { n: count(action) })}</button>}</For>
        <button class="iconbtn" aria-label={t('catalog.unpick')} title={t('catalog.unpick')} onClick={() => setPicked([])}><Icon name="close" small /></button>
      </div>}>{(asked) =>
        <div class="catalog-batch-actions"><span>{staying()?.name ? t('catalog.kit.confirmRemove', { name: staying()!.name!, n: count(asked()) }) : t(asked() === 'update' ? 'catalog.confirmUpdateMany' : 'catalog.confirmRemoveMany', { n: count(asked()) })}<Show when={asked() === 'remove' && staying()?.n}> {t('catalog.kit.stays', { n: staying()?.n ?? 0 })}</Show></span><button class="btn" ref={(el) => (cancelBatch = el)} onClick={() => unask()}>{t('catalog.cancel')}</button><button class={asked() === 'update' ? 'btn primary' : 'btn danger'} data-batch={`confirm-${asked()}`} onClick={() => void runBatch(asked())}>{t(asked() === 'update' ? 'catalog.update' : 'catalog.remove')}</button></div>}
      </Show></Show>
    </div></Show>
  );
  const notices = () => <>
    <Show when={props.vendors.length === 0}><p class="hint catalog-no-ai">{t('catalog.noAi')}</p></Show>
    <Show when={downloading().length && !selected()}><div class="catalog-notice" role="status">{t('catalog.keepsDownloading', { names: downloading().map(catalogName).join(', ') })}</div></Show>
    <For each={failures()}>{(failure) => <div class="catalog-notice" role="alert"><span>{catalogName(failure.id)}: {failure.text}</span><button class="btn secondary" disabled={busy() || taken(failure.id)} onClick={(e) => again(failure, e.currentTarget)}>{t('catalog.retry')}</button></div>}</For>
    <Show when={error()}><div class="catalog-notice" role="alert"><span>{error()}</span><Show when={retry()}><button class="btn secondary" disabled={busy()} onClick={() => retry()?.()}>{t('catalog.retry')}</button></Show></div></Show>
    <Show when={removed()}>{(last) => <div class="catalog-notice" role="status"><span>{t(last().own === 'copy' ? 'skill.removed.copy' : 'catalog.removed', { name: last().name ?? catalogName(last().id) })}</span><button class="btn secondary" ref={(el) => (undo = el)} disabled={busy()} onClick={() => void undoRemoval()}>{t('catalog.undo')}</button></div>}</Show>
    <Show when={saved()}><div class="catalog-notice" role="status" data-skill-saved><span>{saved()}</span></div></Show>
    <Show when={asks[CREATE]?.state === 'ready' && selected() !== 'create' && opened('edit') !== ''}><div class="catalog-notice" role="status" data-skill-ready><span>{t('skill.create.ready')}</span><button class="btn secondary" onClick={() => proposal(true)}>{t('skill.create.read')}</button></div></Show>
  </>;

  const builtIns = (list: ReturnType<typeof matchingGuides>) => <CatalogGuides guides={list} open={(page, button) => page === 'ready' ? proposal(true) : open(page, button)} />;
  /** The first screen: what the person makes, what already comes with Faber, then every subject. */
  const [kitShown, setKitShown] = createSignal<string>();
  const discover = () => <>
    <Show when={waiting()}><div class="catalog-strip" data-catalog-waiting><Icon name={rows.some(outdated) ? 'retry' : 'sparkle'} small />
      <p>{rows.filter(outdated).length === waiting() ? t('catalog.strip.updates', { n: waiting() }) : t('catalog.strip.waiting', { n: waiting() })}</p>
      <button type="button" class="btn secondary" onClick={() => go('installed', 'needs')}>{t('catalog.strip.see')}</button></div></Show>
    <Show when={kits().length}><KitShelf kits={kits()} act={kitActions} open={open} use={props.onUse} chosen={kitShown()} choose={setKitShown} /></Show>
    {builtIns(matchingGuides(''))}
    <Show when={subjects().length}><section class="catalog-section"><h2>{t('catalog.bySubject')}</h2>
      <ul class="catalog-subjects"><For each={subjects()}>{(subject) => <li><button type="button" data-catalog-view={subject.id} onClick={() => { go(subject.id); queueMicrotask(() => heading?.focus({ preventScroll: true })); }}><Icon name={glyphs[subject.id] ?? 'wand'} small /><span>{subject.name}</span><small>{subject.n}</small></button></li>}</For></ul></section></Show>
  </>;
  let heading: HTMLHeadingElement | undefined;
  const nothing = () => <div class="catalog-empty" role="status" data-catalog-none>
    <Peek scene={text() ? 'noResults' : 'catalogEmpty'} /><p>{text() ? t('catalog.noMatchFor', { words: query().trim() }) : t(source() === 'own' ? 'catalog.none.own' : 'catalog.empty')}</p>
    <Show when={text()}><p class="hint">{t('catalog.noMatchCreate')}</p><div class="catalog-actions"><button type="button" class="btn secondary" data-catalog-create-from onClick={() => create(query().trim())}><Icon name="plus" small />{t('catalog.createFor')}</button><button type="button" class="btn ghost" onClick={() => { setQuery(''); search?.focus(); }}>{t('catalog.clear')}</button></div></Show>
  </div>;
  /** What a search found, or all of one subject. */
  const catalogList = () => <>
    <div class="catalog-bar"><Show when={!text()}><button type="button" class="btn ghost" data-catalog-up onClick={() => { go('kits'); queueMicrotask(() => search?.focus()); }}><Icon name="left" small />{t('catalog.discover')}</button></Show>
      <h2 ref={(el) => (heading = el)} tabindex="-1" aria-live="polite">{text() || source() ? t('catalog.results', { n: matching().length + workflows().length + foundKits().length + guides().length }) : subjectName(view())}</h2>{pickAll()}</div>
    <Show when={foundKits().length}><div class="kit-found"><KitRows kits={foundKits()} act={kitActions} open={open} /></div></Show>
    <Show when={visible().length}>{list(visible())}</Show>
    {pager()}
    <Show when={guides().length}>{builtIns(guides())}</Show>
    <Show when={workflows().length}><CatalogPipelineRows visible={workflows()} open={open} /></Show>
    <Show when={!matching().length && !workflows().length && !foundKits().length && !guides().length && !error() && (source() || !shelf()?.hits?.length)}>{nothing()}</Show>
    {/* Beyond what Faber checked: asked only by this button, never while the person types. */}
    <Show when={!source() && text() && !shelf()?.hits}><div class="catalog-wider" aria-busy={reaching()}>
      <p role="status">{reaching() ? t('catalog.searching') : shelf()?.error ?? t('catalog.wider')}</p>
      <Show when={visible().length}><button type="button" class="btn ghost" data-catalog-create-from onClick={() => create(query().trim())}><Icon name="plus" small />{t('catalog.createFor')}</button></Show>
      <button type="button" class="btn secondary" data-catalog-ask aria-disabled={reaching()} onClick={() => { if (!reaching()) void ask(); }}><Show when={reaching()} fallback={<Icon name={shelf()?.error ? 'retry' : 'globe'} small />}><StateGlyph state="working" small /></Show>{t(shelf()?.error ? 'catalog.retry' : 'catalog.searchOpen')}</button>
    </div></Show>
    <Show when={!source() && text() ? shelf()?.hits : undefined}>{(hits) => <section class="catalog-section" data-shelf="open">
      <h2 ref={(el) => (openTitle = el)} tabindex="-1">{t('catalog.shelf.open')}</h2><p class="hint">{t('catalog.shelf.openNote')}</p>
      <Show when={hits().length} fallback={<p role="status">{t('catalog.openNone')}</p>}>
        <ul class="catalog-open-list"><For each={hits()}>{(hit) => <li class="catalog-open" data-open-hit={hit.id}>
          <span class="catalog-name">{hit.id}</span>
          <span class="catalog-description">{t(hit.server ? 'catalog.kind.server' : 'catalog.kind.skill')}<Show when={hit.source && !hit.id.startsWith(hit.source)}> · github.com/{hit.source}</Show></span>
          <span class="catalog-tag" data-seal="unchecked">{t('catalog.seal.unchecked')}</span>
        </li>}</For></ul>
      </Show>
    </section>}</Show>
  </>;
  /** What the person has: how the AI uses each one, for every project or for one. */
  const shelfOf = (one: Filter) => rows.filter((row) => holds(row, one)).length;
  const [outside, setOutside] = createSignal<'servers' | 'away' | 'found'>();
  /** A server from outside Faber, in the form for what only the person can fill. */
  const [draft, setDraft] = createSignal<OwnServerDraft>();
  // Someone who looks for a skill by name may have deleted it: a search finds it in any filter.
  const deletedName = (one: RemovedSkill) => one.name || t('skill.yoursOf', { name: catalogName(one.id) });
  const deletedHere = () => text() ? findWords(deleted(), query(), deletedName) : filter() === 'own' ? deleted() : [];
  const waitingDrafts = () => filter() === 'needs' || filter() === 'all' ? drafts().filter((draft) => !text() || findWords([draft], query(), (one) => `${one.name} ${one.use}`).length) : [];
  const draftRow = (draft: SkillDraft) => <li class="catalog-row" data-skill-draft={draft.id}>
    <button type="button" class="catalog-card" onClick={(e) => open(`draft:${draft.id}`, e.currentTarget)}><span class="catalog-icon"><Icon name="sparkle" small /></span>
      <span class="catalog-name"><span>{draft.skill ? catalogName(draft.skill) : draft.name}</span></span>
      <span class="catalog-description">{draftFrom(draft)}{draft.note ? ` ${draft.note}` : ''}</span></button>
    <div class="catalog-act"><button type="button" class="btn ghost" disabled={busy()} aria-label={`${t('skill.offer.no')}: ${draft.name}`} onClick={() => void dropDraft(draft)}>{t('skill.offer.no')}</button><button type="button" class="btn secondary" aria-label={`${t('skill.offer.read')}: ${draft.name}`} onClick={(e) => open(`draft:${draft.id}`, e.currentTarget)}>{t('skill.offer.read')}</button></div>
  </li>;
  const draftFrom = (draft: SkillDraft) => {
    const title = props.conversations?.find((one) => one.id === draft.conversation)?.title.trim();
    return title ? t('skill.draft.from', { title }) : t('skill.draft.left');
  };
  /** Three places and no more: each is read before every task, so a fourth would crowd out the task itself. */
  let bench: HTMLElement | undefined;
  const place3 = async (row: ToolRow, mode: SkillMode, then: string) => {
    await setMode(row, mode, projectId());
    queueMicrotask(() => bench?.querySelector<HTMLElement>(then)?.focus());
  };
  const places = () => <section class="always-places" aria-labelledby="catalog-always" data-always ref={(el) => (bench = el)}>
    <div><h2 id="catalog-always">{t('skill.mode.always')}</h2><p>{t('catalog.always.note')}</p></div>
    <ul><For each={always()}>{(row) => <li data-always-place={row.id}>
      <button type="button" onClick={(e) => open(row.id, e.currentTarget)}><Icon name={glyph(row)} small /><span><b>{catalogName(row.id)}</b><small>{shortOf(row)}</small><small class="catalog-credit">{credit(row)}</small></span></button>
      <button type="button" class="iconbtn" disabled={busy() || taken(row.id)} aria-label={t('catalog.always.free', { name: catalogName(row.id) })} title={t('catalog.always.free', { name: catalogName(row.id) })} onClick={() => void place3(row, 'auto', '[data-always-add]')}><Icon name="close" small /></button></li>}</For>
      <For each={Array.from({ length: Math.max(0, 3 - always().length) }, (_, i) => i)}>{() => <li class="free"><label><Icon name="plus" small /><span><b>{t('catalog.always.place')}</b><small>{t('catalog.always.pick')}</small></span>
        <select data-always-add aria-label={t('catalog.always.pick')} disabled={busy()} onChange={(e) => { const row = rowOf(e.currentTarget.value); e.currentTarget.value = ''; if (row) void place3(row, 'always', `[data-always-place="${CSS.escape(row.id)}"] > button`); }}>
          <option value="">{t('catalog.always.pick')}</option>
          <For each={rows.filter((row) => mine(row) && hasMode(row) && !stuck(row) && modeHere(row) !== 'always')}>{(row) => <option value={row.id}>{catalogName(row.id)}</option>}</For></select></label></li>}</For></ul>
  </section>;
  const checkButton = () => <button type="button" class="btn ghost" data-catalog-check disabled={busy() || !!batch() || !!looked()?.busy || loading()} onClick={() => void lookForUpdates()}><Show when={looked()?.busy} fallback={<Icon name="retry" small />}><StateGlyph state="working" small /></Show>{t(looked()?.busy ? 'catalog.checking' : 'catalog.checkUpdates')}</button>;
  const library = () => <>
    <Show when={placed()}>{places()}</Show>
    <div class="catalog-chips"><Show when={placed()}><h2>{t('catalog.others')} <span>{shelfOf('all') - always().filter((row) => !needsPerson(row)).length}</span></h2></Show><div role="group" aria-label={t('catalog.filter')}>
      <For each={FILTERS}>{(one) => <button type="button" class="chip" data-catalog-filter={one} aria-pressed={filter() === one} onClick={() => { setFilter(one); setPage(0); }}>{t(`catalog.filter.${one}`)}<Show when={one !== 'all'}> <span>{shelfOf(one) + (one === 'needs' ? drafts().length : 0)}</span></Show></button>}</For></div>
      <Show when={ordered().some(hasMode)}><span class="catalog-how" aria-hidden="true">{t('skill.mode.title')}</span></Show></div>
    <Show when={looked() && !looked()!.busy ? looked() : undefined}>{(seen) => <p class="hint" role="status" data-catalog-looked>
      {seen().error ?? (seen().updates ? t('catalog.updatesFound', { n: seen().updates! }) : t('catalog.upToDate'))}
      <Show when={seen().app}> {t('catalog.appUpdateReady')}</Show>
    </p>}</Show>
    <Show when={project()}>{(one) => <p class="hint" data-catalog-scope-note>{t('catalog.scope.note', { name: one().name })}</p>}</Show>
    <Show when={waitingDrafts().length && !groups().some((group) => group.id === 'needs')}><section class="catalog-group"><h2>{t('catalog.filter.needs')}<span>{waitingDrafts().length}</span></h2><ul class="catalog-rows"><For each={waitingDrafts()}>{draftRow}</For></ul></section></Show>
    <Show when={text()} fallback={<For each={groups()}>{(group) => <section class="catalog-group" data-subject={group.id}>
      <div class="catalog-group-head"><h2>{group.name}<span>{group.n + (group.id === 'needs' ? waitingDrafts().length : 0)}</span></h2>
        <Show when={group.id === 'needs' && rows.some(outdated)}><button type="button" class="btn secondary" data-catalog-update-all title={t('catalog.onlyChecked')} disabled={busy() || !!batch()} onClick={updateAll}>{t('catalog.updateAll', { n: rows.filter(outdated).length })}</button></Show></div>
      <ul class="catalog-rows"><Show when={group.id === 'needs'}><For each={waitingDrafts()}>{draftRow}</For></Show><For each={group.rows}>{line}</For></ul>
    </section>}</For>}><Show when={visible().length}><div class="catalog-bar"><h2>{t('catalog.results', { n: matching().length })}</h2>{pickAll()}</div>{list(visible())}</Show></Show>
    {pager()}
    <Show when={!matching().length && !waitingDrafts().length && !error()}><div class="catalog-empty" role="status" data-catalog-none><Peek scene={text() ? 'noResults' : 'catalogEmpty'} />
      <p>{text() ? t('catalog.noMatchMine', { words: query().trim() }) : t(filter() === 'all' ? 'catalog.emptyInstalled' : `catalog.none.${filter() as 'own' | 'needs' | 'off'}`)}</p>
      <Show when={!text() && filter() === 'all'}><button type="button" class="btn primary" onClick={() => go('kits')}>{t('catalog.browse')}</button></Show>
      <Show when={!text() && filter() === 'own'}><button type="button" class="btn secondary" onClick={() => create()}><Icon name="plus" small />{t('skill.create')}</button></Show>
      <Show when={text()}><button type="button" class="btn secondary" onClick={() => { go('kits'); search?.focus(); }}>{t('catalog.searchAll')}</button></Show></div></Show>
    <Show when={deletedHere().length}><details class="catalog-fold" data-skill-deleted><summary><Icon name="right" small /><span>{t('skill.deleted')}</span><span class="hint">{t('skill.deleted.note')}</span></summary>
      <ul class="catalog-rows"><For each={deletedHere()}>{(one) => <li class="catalog-row plain"><Icon name="retry" small /><span><b>{deletedName(one)}</b> <span class="hint">{day(one.at)}</span></span>
        <button type="button" class="btn secondary" data-skill-bring-back={one.id} disabled={busy()} aria-label={`${t('skill.deleted.back')}: ${one.name || catalogName(one.id)}`} onClick={() => void bringBack(one)}>{t('skill.deleted.back')}</button></li>}</For></ul></details></Show>
    <Show when={filter() === 'all' && !loading()}>
      <details class="catalog-fold" data-catalog-servers open={outside() === 'servers'} onToggle={(e) => { if (e.currentTarget.open) setOutside('servers'); else if (outside() === 'servers') setOutside(undefined); }}><summary><Icon name="right" small /><span>{t('catalog.ownServers')}</span><span class="hint">{t('catalog.ownServersNote')}</span></summary>
        <Show when={outside() === 'servers'}><OwnServers projects={props.projects ?? []} projectId={projectId() ?? props.projectId} query={draft() ? '' : query()} draft={draft()} onDone={() => setDraft(undefined)} /></Show></details>
      <details class="catalog-fold" data-catalog-away open={outside() === 'away'} onToggle={(e) => { if (e.currentTarget.open) setOutside('away'); else if (outside() === 'away') setOutside(undefined); }}><summary><Icon name="right" small /><span>{t('catalog.outside')}</span><span class="hint">{t('catalog.outsideNote')}</span></summary>
        <Show when={outside() === 'away'}><OutsideTools revision={revision()} query={query()} onOpen={(id) => { if (rowOf(id)) open(id, search!); }} onServers={() => setOutside('servers')} onForm={(one) => { setDraft(one); setOutside('servers'); }} /></Show></details>
      <details class="catalog-fold" data-catalog-outside open={outside() === 'found'} onToggle={(e) => { if (e.currentTarget.open) setOutside('found'); else if (outside() === 'found') setOutside(undefined); }}><summary><Icon name="right" small /><span>{t('catalog.cliSees')}</span><span class="hint">{t('catalog.cliSeesNote')}</span></summary>
        <Show when={outside() === 'found'}><CatalogInventory query={query()} status={status} serverStatus={serverStatus} available={available} revision={revision()} projectId={projectId()} projects={props.projects} onOpen={(id) => { if (rowOf(id)) open(id, search!); }} /></Show></details>
    </Show>
  </>;

  // ---- One item's page ----
  const when = (row: ToolRow) => row.own?.use ?? (plugin(row) ? t('catalog.whenPlugin') : about(row, 'when'));
  /** Nothing to say beyond what the choice of how it is used already says. */
  const usual = (row: ToolRow) => isSkill(row) && when(row) === t('catalog.whenSkill') && !words(`tools.${row.id}.needs`, '');
  const day = (at: number) => new Intl.DateTimeFormat(lang(), { dateStyle: 'medium', timeStyle: 'short' }).format(at);
  const sheet = (row: () => ToolRow) => {
    const { id } = row();
    const ready = () => row().installed && !stuck(row());
    const working = () => <Show when={busy() || fetching(id)}><StateGlyph state="working" small /></Show>;
    const getButton = () => <button type="button" class="btn primary" data-catalog-get disabled={busy() || taken(id) || unavailable(row())} onClick={() => hasCopy(row()) ? void prepareReplacement(id) : void change(id, 'install')}>{working()}{fetching(id) ? fetchingText(row()) : t(busy() ? 'catalog.working' : taken(id) ? 'catalog.queued' : outdated(row()) ? 'catalog.update' : hasCopy(row()) ? 'catalog.replace' : 'catalog.install')}</button>;
    const differs = () => props.projects.filter((one) => row().modes?.[one.id]);
    let projects: HTMLElement | undefined;
    const free = () => Math.max(0, 3 - rows.filter((one) => mine(one) && hasMode(one) && modeOf(one) === 'always').length);
    const addProject = async (where: string) => { if (where && await setMode(row(), modeOf(row()), where)) queueMicrotask(() => projects?.querySelector<HTMLElement>(`[data-mode-project="${CSS.escape(where)}"] select`)?.focus()); };
    return <article class="catalog-page" data-catalog-detail={id} aria-busy={busy() || fetching(id)}>
      <div class="catalog-return"><button type="button" class="btn ghost" onClick={back}><Icon name="left" small />{backTo()}</button></div>
      <header class="catalog-hero">
        <Icon name={glyph(row())} />
        <div class="catalog-hero-text"><h1 class="display" ref={(el) => (detail = el)} tabindex="-1">{catalogName(id)}</h1>
          <p class="catalog-meta"><span>{credit(row())}</span><Show when={!written(row())}><span>{subjectName(row().job)}</span></Show>{tag(row())}<span class="catalog-state" data-tone={stuck(row()) || unavailable(row()) ? 'warn' : undefined}>{state(row())}</span></p></div>
        <div class="catalog-hero-actions">
          <Show when={ready() && !outdated(row())} fallback={<Show when={!removedCopy(row()) && !replacement() && !retired(row())}>{getButton()}</Show>}>
            <Show when={props.onUse && !isOff(row())}><button type="button" class={`btn ${isSkill(row()) ? 'secondary' : 'primary'}`} data-catalog-use onClick={() => use(row())}><Icon name="chat" small />{t('catalog.use')}</button></Show></Show>
        </div>
      </header>
      <Show when={replacement()}>{(prepared) => <div class="catalog-card-notice" data-catalog-replacement>
        <Show when={computer(row())}><ComputerCard /></Show>
        <p>{t('catalog.confirmReplace')}</p><dl><dt>{t('catalog.replaceFrom')}</dt><dd class="catalog-version">{prepared().from}</dd><dt>{t('catalog.replaceTo')}</dt><dd class="catalog-version">{prepared().to}</dd></dl><p class="hint">{t('catalog.replaceKeeps')}</p>
        <div class="catalog-actions"><button class="btn secondary" ref={(el) => (cancelReplacement = el)} disabled={busy()} onClick={() => { ++preparation; setReplacement(undefined); queueMicrotask(focusDetail); }}>{t('catalog.cancel')}</button>
          <button class="btn primary" disabled={busy()} onClick={() => void replace(id)}>{t('catalog.confirmReplaceAction')}</button></div>
      </div>}</Show>
      <Show when={asking()}>{(action) => <div class="catalog-card-notice" data-catalog-computer>
        <ComputerCard />
        <div class="catalog-actions"><button class="btn secondary" ref={(el) => queueMicrotask(() => el.focus())} disabled={busy()} onClick={() => setAsking(undefined)}>{t('catalog.cancel')}</button>
          <button class="btn primary" data-computer-on disabled={busy()} onClick={() => void change(id, action(), true, true)}>{t('catalog.computer.on')}</button></div>
      </div>}</Show>
      <Show when={row().own?.original}><div class="catalog-strip"><Icon name="retry" small /><p>{t(row().own!.original === 'waiting' ? 'skill.original.waiting' : 'skill.original.changed')}</p><button type="button" class="btn secondary" disabled={busy() || taken(id)} onClick={(e) => void lookAtOriginal(row(), e.currentTarget)}>{t(fetching(id) ? 'catalog.downloading' : 'skill.compare')}</button></div></Show>
      <Show when={tab() === 'about'} fallback={<><div class="catalog-bar"><button type="button" class="btn ghost" data-sheet="about" onClick={() => { setTab('about'); queueMicrotask(() => surface?.querySelector<HTMLElement>('[data-sheet=read]')?.focus()); }}><Icon name="left" small />{t('skill.about')}</button></div><Show when={version()}>{(old) => <div class="catalog-strip"><Icon name="read" small /><p>{t('skill.version.reading', { when: day(row().own?.versions.find((one) => one.digest === old())?.at ?? 0) })}</p><button type="button" class="btn secondary" disabled={busy()} onClick={() => { const digest = old(); void own(() => api.skillRestore(id, digest), () => {}).then((done) => { if (done && !gone) { setVersion(undefined); setSaved(t('skill.savedNow')); } }); }}>{t('skill.version.use')}</button></div>}</Show>
        <SkillReader id={id} version={version()} /></>}>
        <div class="catalog-sheet" classList={{ skill: isSkill(row()) }}><div class="catalog-main">
          <Show when={!isSkill(row())}><p class="catalog-lead">{words(`tools.${id}`, id)}</p></Show>
          <Show when={row().cliName && row().cliName !== id && !row().own}><p class="hint">{t('catalog.cliName', { name: row().cliName! })}</p></Show>
          <Show when={isSkill(row())}><section class="skill-card"><header><h2>{t('skill.reads')}</h2>
            <Show when={!stuck(row()) && !retired(row())}><button type="button" class="btn secondary" data-skill-edit disabled={busy() || taken(id)} onClick={() => show(`edit:${id}`)}><Icon name="edit" small />{t(keptSkill(id) ? 'skill.goOn' : row().own ? 'skill.edit' : 'skill.customize')}</button></Show></header>
            <Show when={row().own && ready()}><SkillGlance id={id} copy={!!row().own?.copy} version={row().own?.versions[0]?.digest} /></Show>
            <Show when={!written(row())}><div class="skill-start"><p>{t('skill.original')}<Show when={lang() !== 'en'}><small>{t('skill.glance.english')}</small></Show></p><p class="catalog-lead">{words(`tools.${id}`, id)}</p></div></Show>
            <button type="button" class="skill-all" data-sheet="read" onClick={() => { setVersion(undefined); setTab('read'); queueMicrotask(() => surface?.querySelector<HTMLElement>('[data-sheet=about]')?.focus()); }}>{t('skill.glance.all')}<Icon name="right" small /></button></section></Show>
          <Show when={ready() && isSkill(row()) && !retired(row())}>
            <Show when={asks[id]?.state === 'ready'} fallback={<AskPanel working={asks[id]?.state === 'working'} error={asks[id]?.error} ask={(request) => void askChange(row(), request)} stop={() => stopAsking(id)} />}>
              <div class="catalog-strip" data-skill-answered><Icon name="sparkle" small /><p>{t('skill.ask.ready')}</p><button type="button" class="btn secondary" onClick={() => show(`edit:${id}`)}>{t('catalog.strip.see')}</button></div></Show></Show>
          <Show when={!usual(row()) || !ready()}><section><h2>{t('catalog.when')}</h2><p>{when(row())}</p><PluginLimits row={row()} claude={props.vendors.includes('claude')} />
            <Show when={words(`tools.${id}.needs`, '')}>{(needs) => <p>{needs()}</p>}</Show></section></Show>
          <Show when={row().installed && !hasMode(row()) && !retired(row())}><Toggle id="catalog-enabled" label={t('catalog.enabled')} hint={t(busy() ? 'catalog.working' : 'catalog.nextConversation')} checked={!stuck(row()) && row().enabled !== false} disabled={busy() || taken(id) || !!replacement() || !!stuck(row())} onChange={(next) => change(id, 'toggle', next)} /></Show>
          <Show when={plugin(row())}><section><h2>{t('catalog.pluginParts')}</h2>
            <ul class="catalog-source-list"><For each={row().pluginParts}>{(part) => <li data-plugin-part={part.id}><div><span>{part.id} · {t(`catalog.part.${part.kind}`)}</span><p class="hint">{t(part.kind === 'skill' ? 'catalog.accessSkill' : part.kind === 'server' ? 'catalog.accessPluginServer' : part.kind === 'command' ? 'catalog.accessCommand' : 'catalog.accessAgent')}</p></div></li>}</For></ul></section></Show>
          <Show when={row().server && row().installed}>{projectServers(row(), { serverName: `faber-${id}` })}</Show>
          <Show when={plugin(row()) && row().installed && row().pluginParts?.some((part) => part.kind === 'server')}>{projectServers(row(), { serverNames: row().pluginParts?.filter((part) => part.kind === 'server').map((part) => `faber-${id}--${part.id}`) })}</Show>
        </div>
        <div class="catalog-rail">
          <Show when={ready() && hasMode(row()) && !retired(row())}><div class="skill-use"><fieldset class="skill-modes" disabled={busy()}><legend>{t('skill.mode.title')}</legend>
            <For each={MODES}>{(mode) => <label><input type="radio" name={`mode-${id}`} value={mode} checked={modeOf(row()) === mode} onChange={(e) => { const box = e.currentTarget; void setMode(row(), mode, '').then((done) => { if (!done && box.isConnected) box.form ?? box.closest('fieldset')?.querySelectorAll<HTMLInputElement>('input').forEach((one) => { one.checked = one.value === modeOf(row()); }); }); }} />
              <b>{t(`skill.mode.${mode}`)}</b><span>{mode === 'always' && modeOf(row()) !== 'always' ? free() ? t('skill.mode.always.left', { n: free() }) : t('skill.mode.always.full') : t(`skill.mode.${mode}.note`)}</span></label>}</For></fieldset>
            <Show when={props.projects.length}><section data-skill-projects ref={(el) => (projects = el)}><div class="catalog-group-head"><h2>{t('skill.projects')}</h2>
              <Show when={differs().length < props.projects.length}><select class="mode-pick add" data-mode-add aria-label={t('skill.projects.add')} disabled={busy()} value="" onChange={(e) => { const where = e.currentTarget.value; e.currentTarget.value = ''; void addProject(where); }}><option value="">{t('skill.projects.add')}</option><For each={props.projects.filter((one) => !row().modes?.[one.id])}>{(one) => <option value={one.id}>{one.name}</option>}</For></select></Show></div>
              <Show when={differs().length} fallback={<p class="hint">{t('skill.projects.none')}</p>}><ul class="catalog-rows"><For each={differs()}>{(one) => <li class="catalog-row plain" data-mode-project={one.id}><Icon name="folder" small /><b>{one.name}</b>
                <ModeSelect label={t('skill.mode.in', { name: one.name })} mode={row().modes?.[one.id] ?? modeOf(row())} disabled={busy()} onPick={(mode) => setMode(row(), mode, one.id)} />
                <button type="button" class="iconbtn" aria-label={t('skill.projects.drop', { name: one.name })} title={t('skill.projects.drop', { name: one.name })} disabled={busy()} onClick={() => void setMode(row(), null, one.id).then(() => projects?.querySelector<HTMLElement>('select')?.focus())}><Icon name="close" small /></button></li>}</For></ul></Show></section></Show>
          </div></Show>
          <Show when={row().own}>{(theirs) => <section class="skill-versions" data-skill-versions><h2>{t('skill.versions')}</h2><ol>
            <li data-now><b>{t('skill.compare.mine')}</b><span>{day(theirs().versions[0]?.at ?? 0)}</span><small><Icon name="check" small />{t('skill.version.now')}</small></li>
            <For each={theirs().versions.slice(1)}>{(one) => <li data-skill-version><span>{day(one.at)}</span><button type="button" class="link" onClick={() => { setVersion(one.digest); setTab('read'); }}>{t('skill.version.read')}</button></li>}</For>
            <Show when={theirs().copy}><li data-skill-first><b>{t('skill.original')}</b><p>{t('skill.version.keeps')}</p><button type="button" class="btn secondary" data-skill-compare-open disabled={busy()} onClick={(e) => void lookAtOriginal(row(), e.currentTarget)}>{t('skill.compare')}</button><button type="button" class="btn secondary" data-skill-original disabled={busy()} onClick={() => void removeOwn(row())}>{t('skill.original.back')}</button></li></Show></ol></section>}</Show>
        <Dynamic component={ready() && isSkill(row()) ? 'details' : 'div'} class="catalog-about"><Show when={ready() && isSkill(row())}><summary><Icon name="right" small /><span>{t('skill.details')}</span></summary></Show>
        <dl class="catalog-facts">
          <Show when={row().installed}><div><dt>{t('catalog.fact.state')}</dt><dd><Show when={row().own} fallback={<span data-installed-by={row().installedBy ? row().installedBy?.conv ? 'ai' : 'you' : undefined}>{row().installedBy ? origin(row()) : t('catalog.onPc')}</span>}>{(theirs) => <>{t(theirs().copy ? 'skill.fact.copy' : 'skill.fact.own', { when: day(theirs().versions[0]?.at ?? 0) })}</>}</Show></dd></div></Show>
          <Show when={kits().some((one) => one.rows.some((held) => held.id === id))}><div><dt>{t('catalog.inKits')}</dt><dd><div class="skill-chips"><For each={kits().filter((one) => one.rows.some((held) => held.id === id))}>{(one) => <button type="button" class="chip" onClick={() => show(`kit:${one.id}`)}>{kitName(one.id)}</button>}</For></div></dd></div></Show>
          <div><dt>{t('catalog.access')}</dt><dd>{plugin(row()) ? t('catalog.accessPlugin') : about(row(), 'access')}</dd></div>
          <Show when={!written(row())}>
            <Show when={!row().installed || row().runtime}><div><dt>{t('catalog.howInstall')}</dt><dd><RuntimeInfo row={row()} /><Show when={!row().installed}><span class="catalog-line">{t('catalog.safeInstall')}</span></Show>
              <Show when={needsUv(row())}>{uvHelp()}</Show></dd></div></Show>
            <Show when={row().installed && !row().runtime}><RuntimeInfo row={row()} /></Show>
            <Show when={needsNode(row())}><div><dt>{t('catalog.needsNode')}</dt><dd>{plugin(row()) ? t('catalog.pluginNodeHelp') : t('catalog.nodeHelp', { version: NODE[id] ?? '20.19' })}<Show when={needsChrome(row())}> {t('catalog.chromeHelp')}</Show> {nodeHelp()}</dd></div></Show>
            <Show when={!row().own}><div><dt>{t('catalog.version')}</dt><dd><span class="catalog-version" title={row().version}>{/^[0-9a-f]{40}$/.test(row().version ?? '') ? row().version!.slice(0, 7) : row().version}</span><span class="catalog-line">{t('catalog.licensed', { license: row().license })}</span></dd></div></Show>
            <div><dt>{t('catalog.source')}</dt><dd><button class="link" onClick={() => site(row())}>{row().repo}<Icon name="external" small /></button><Show when={row().own}><span class="catalog-line">{t('catalog.licensed', { license: row().license })}</span></Show></dd></div>
          </Show>
          <Show when={written(row())}><div><dt>{t('catalog.remove')}</dt><dd><button type="button" class="link danger" data-skill-remove disabled={busy()} onClick={() => void removeOwn(row())}>{t('skill.remove')}</button></dd></div></Show>
          <Show when={row().installed && !row().own}><div><dt>{t('catalog.remove')}</dt><dd><Show when={confirming()} fallback={<button type="button" class="link danger" data-catalog-remove disabled={busy() || taken(id) || !!replacement()} onClick={() => setConfirming(true)}>{t('catalog.removeHere')}</button>}>
            <span class="catalog-line">{t('catalog.confirmRemove', { name: catalogName(id) })}</span><span class="catalog-actions"><button class="btn secondary" disabled={busy()} ref={(el) => queueMicrotask(() => el.focus())} onClick={() => setConfirming(false)}>{t('catalog.cancel')}</button><button class="btn danger" data-catalog-confirm disabled={busy()} onClick={() => void change(id, 'remove')}>{t('catalog.remove')}</button></span></Show></dd></div></Show>
        </dl></Dynamic></div></div>
      </Show>
    </article>;
  };
  const editing = () => { const id = opened('edit') ?? opened('join'); return id === undefined ? undefined : { id, row: rowOf(id), join: opened('join') !== undefined }; };
  const drafted = () => drafts().find((one) => one.id === opened('draft'));
  const page_ = () => {
    const at = selected();
    if (at === undefined) return undefined;
    if (at === 'create' || at === 'edit:') return at;
    return item() || pipeline() || kit() || drafted() || editing()?.row || rowOf(opened('compare'))?.own ? at : undefined;
  };
  const talk = props.onUse && ((words: string) => props.onUse!(words));
  const setHeading = (el: HTMLHeadingElement) => { detail = el; };
  return (
    <section class="catalog" ref={(el) => (surface = el)} data-catalog data-picking={chosen().length ? '' : undefined} aria-label={t('area.catalog')}>
      {/* The list and a page cross-fade: the one that leaves is an inert copy (animateList). */}
      <div class="catalog-content" ref={animateList}>
        <Show when={page_()} keyed fallback={<div class="catalog-list">
          <header class="catalog-head">
            <h1 class="display">{t('area.catalog')}</h1>
            <div class="catalog-tabs" role="group" aria-label={t('catalog.places')}>{place('kits', t('catalog.discover'))}{place('installed', t('catalog.installed'), rows.filter(mine).length)}</div>
            <Show when={view() === 'installed'}>{checkButton()}</Show>
            <button type="button" class="btn secondary" data-catalog-create onClick={() => create()}><Icon name="plus" small />{t('skill.create')}</button>
          </header>
          <form class="catalog-ask" role="search" onSubmit={(e) => { e.preventDefault(); results?.querySelector<HTMLElement>('.catalog-card, [data-catalog-guide] summary')?.focus(); }}>
            <label class="sr-only" for="catalog-search">{t(view() === 'installed' ? 'catalog.askMine' : 'catalog.ask')}</label>
            <div class="field catalog-search"><Icon name="search" /><input id="catalog-search" ref={(el) => (search = el)} type="search" placeholder={t(view() === 'installed' ? 'catalog.askMine' : 'catalog.askExample')} value={query()} onInput={(e) => { setQuery(e.currentTarget.value); setPage(0); }} /><kbd>{keysOf('find')}</kbd></div>
            <Show when={view() !== 'installed'}><label class="field catalog-scope"><span>{t('catalog.origin')}</span><select data-catalog-source onChange={(e) => { const value = e.currentTarget.value; go('kits'); setSource(value); }}>
              <option value="" selected={!source()}>{t('catalog.everySource')}</option>
              <option value="faber" selected={source() === 'faber'}>{t('catalog.builtIn')}</option>
              <option value="own" selected={source() === 'own'}>{t('catalog.personal')}</option>
              <optgroup label={t('catalog.repositories')}><For each={owners()}>{(name) => <option value={`repo:${name}`} selected={source() === `repo:${name}`}>{name}</option>}</For></optgroup>
            </select></label></Show>
            <Show when={view() === 'installed' && props.projects.length}><label class="field catalog-scope"><span>{t('catalog.scope')}</span><select data-catalog-scope value={projectId() ?? ''} onChange={(e) => { setProjectChoice(e.currentTarget.value); setPage(0); }}>
              <option value="">{t('catalog.scope.all')}</option><For each={props.projects}>{(one) => <option value={one.id}>{one.name}</option>}</For></select></label></Show>
          </form>
          {notices()}
          <Show when={left().length && !batch() && !inSubject() && !text() && !source()}><div class="catalog-strip" data-catalog-left><Icon name="end" small />
            <p>{t('catalog.left', { n: left().length })}</p>
            <button type="button" class="btn secondary" disabled={busy()} onClick={() => askRemove(left(), { n: 0 })}>{t('catalog.leftRemove', { n: left().length })}</button>
          </div></Show>
          <div class="catalog-results" ref={(el) => (results = el)}>
            <Show when={!loading()} fallback={<div class="catalog-empty" role="status"><Peek /><p>{t('catalog.loading')}</p></div>}>
              <Show when={view() === 'installed'} fallback={<Show when={text() || source() || inSubject()} fallback={discover()}>{catalogList()}</Show>}>{library()}</Show>
            </Show>
          </div>
          {bar()}
        </div>}>{(at) => <div class="catalog-open-page" data-catalog-page={at}>
          {notices()}
          <Show when={at === 'create'}><SkillCreate rows={rows} back={back} backTo={backTo()} heading={setHeading} busy={busy()} write={() => show('edit:')} from={(id) => show(`edit:${id}`)} bring={() => void bring()} /></Show>
          <Show when={editing() && (at === 'edit:' || editing()!.row)}><SkillEditor row={editing()!.row} join={editing()!.join} back={back} backTo={backTo()} heading={setHeading} saved={(id) => void afterSave(id)} dropped={() => {}} talk={talk} /></Show>
          <Show when={at.startsWith('draft:') && drafted()} keyed>{(draft) => <SkillEditor row={rowOf(draft.skill)} draft={draft} back={back} backTo={backTo()} heading={setHeading} saved={(id) => void afterSave(id)} dropped={(one) => void dropDraft(one)} talk={talk} />}</Show>
          <Show when={at.startsWith('compare:') && rowOf(at.slice(8))}>{(row) => <SkillCompare row={row()} back={back} backTo={backTo()} heading={setHeading} busy={busy()} keep={() => void keepTheirs(row())} original={() => void removeOwn(row())} join={() => show(`join:${row().id}`, true)} edit={() => show(`edit:${row().id}`, true)} />}</Show>
          <Show when={kit()}>{(one) => <><KitDetail kit={one()} act={kitActions} back={back} backTo={backTo()} heading={setHeading} row={line} use={props.onUse}>
            <Show when={one().id === 'roblox'}><CatalogPipelineRows visible={matchingPipelines('')} open={open} /></Show></KitDetail>{bar()}</>}</Show>
          <Show when={pipeline()}>{(entry) => <CatalogPipelineDetail pipeline={entry()} back={back} backTo={backTo()} heading={setHeading} use={props.onUse} />}</Show>
          <Show when={item()}>{(row) => sheet(row)}</Show>
        </div>}</Show>
      </div>
    </section>
  );
}
