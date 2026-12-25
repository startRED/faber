import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { api, type OpenHit, type Project, type ToolRow, type Vendor } from './api.ts';
import { Toggle } from './controls.tsx';
import { Icon, type GlyphName } from './Glyphs.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { catalogLicenseNotices, catalogName, failureText, fromEngine, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';
import { CatalogInventory } from './CatalogInventory.tsx';
import { CatalogArt, ToolArt } from './CatalogArt.tsx';
import { CollectionCards, collections, contains, installedCount, members, packExample, packName, packSummary, type Collection } from './CatalogCollections.tsx';
import { fold } from './sidebar.ts';
import { CatalogPipelineCards, CatalogPipelineDetail, catalogPipeline, matchingPipelines } from './CatalogPipelines.tsx';
import { McpServers, OwnServers } from './McpServers.tsx';
import { findWords } from './find-words.ts';
import { keysOf, pressed } from './keys.ts';
import { Peek } from './Mark.tsx';
import { animateList } from './motion.ts';

const PAGE = 48;
// Preserve the legacy catalog's jobs while presenting a few broad groups.
const jobs: Record<string, string> = {
  debugging: 'code', testing: 'code', lean: 'code', architecture: 'code', mcp: 'code', skills: 'code', performance: 'code',
  payments: 'services', platform: 'services', auth: 'services', measure: 'services',
};
const job = (row: ToolRow) => jobs[row.job] ?? row.job;
// Compact symbols for the subject list. The items themselves have individual artwork.
const glyphs: Record<string, GlyphName> = {
  debugging: 'bug', testing: 'flask', lean: 'feather', architecture: 'layers', mcp: 'plug', skills: 'wand', performance: 'gauge',
  design: 'palette', plan: 'list', database: 'database', payments: 'card', platform: 'cloud', auth: 'lock', measure: 'gauge',
  computer: 'terminal', mobile: 'phone', documents: 'sheet', marketing: 'megaphone', games: 'gamepad', 'game-design': 'dice', code: 'terminal', services: 'cloud',
};
// The work each subject helps with, in the order the list beside the results shows them; one with no item is not listed.
const SUBJECTS = ['code', 'design', 'plan', 'documents', 'marketing', 'database', 'services', 'mobile', 'games', 'game-design', 'audio', 'computer'];
/** Where the person is: the whole catalog, what they have, or one subject. */
type View = 'all' | 'installed' | 'updates' | 'pipelines' | (string & {});
/** What an item is, for the person who knows the word they want. */
const KINDS = ['all', 'skills', 'plugins', 'servers'] as const;
type Kind = typeof KINDS[number];
/** Items the first screen shows of what is good to start with, and of each subject before "See all". */
const STARTERS = 6;
const TASTE = 4;
const words = (key: string, fallback: string) => key in en ? t(key as Key) : fallback;
const plugin = (row: ToolRow) => !!row.pluginParts?.length;
/** What an item is, to the filter: a program Faber downloads is a tool like a server, never instructions. */
const isKind = (row: ToolRow, kind: Kind) => kind === 'all' || (kind === 'plugins' ? plugin(row) : kind === 'servers' ? row.server || !!row.runtime : !plugin(row) && !row.server && !row.runtime);
/** The runtime that sees the screen and operates apps: it is a tool server, and the person reads one card before it is on. */
const computer = (row: ToolRow) => row.runtime?.capability === 'computer';
const needsNode = (row: ToolRow) => ((row.server && !row.runtime) || row.requiresNode) && row.nodeAvailable === false;
/** The oldest Node.js a server runs on, where its package asks for more than the others (R552). */
const NODE: Record<string, string> = { context7: '24', 'sequential-thinking': '24' };
const needsChrome = (row: ToolRow) => row.id === 'chrome-devtools' || row.id === 'playwright-mcp';
/** When the agent uses an item, or what it can reach: the item's own words, else those of its kind. */
const about = (row: ToolRow, part: 'when' | 'access') => words(`tools.${row.id}.${part}`, t(computer(row) ? `catalog.computer.${part}` : row.server ? `catalog.${part}Server`
  : row.runtime ? row.runtime.kind === 'python' || row.runtime.command.endsWith('.exe') ? `catalog.${part}Program` : `catalog.${part}Files` : `catalog.${part}Skill`));
const megabytes = (row: ToolRow) => row.runtime ? Math.ceil((row.runtimeDownloadSize ?? row.runtime.size) / 1024 / 1024) : 0;
const needsUv = (row: ToolRow) => row.runtime?.kind === 'python' && row.uvAvailable === false;
const unavailable = (row: ToolRow) => needsNode(row) || needsUv(row) || row.runtimeAvailable === false || row.runtimeFits === false;
/** What the person reads before computer control is switched on, put back or replaced. It works only with "Let the AI
 * see other windows", which the person switches here or in Settings; nothing switches it for them. */
function ComputerCard() {
  const [seeing, setSeeing] = createSignal<boolean>();
  const [failed, setFailed] = createSignal<string>();
  let gone = false;
  onCleanup(() => (gone = true));
  void api.state().then((state) => { if (!gone) setSeeing(!!state.settings.seeOtherWindows); }).catch((error) => { if (!gone) setFailed(failureText(error)); });
  const allow = () => void api.saveSettings({ seeOtherWindows: true }).then(() => { if (!gone) setSeeing(true); }).catch((error) => { if (!gone) setFailed(failureText(error)); });
  return (
    <div data-computer-card>
      <h2>{t('catalog.computer.title')}</h2>
      <For each={['can', 'provider', 'where', 'takeover'] as const}>{(part) => <p>{t(`catalog.computer.${part}`)}</p>}</For>
      <Show when={seeing() === false}><p data-computer-windows>{t('catalog.computer.windows')}</p><button type="button" class="btn" data-computer-allow onClick={allow}>{t('set.otherWindows')}</button></Show>
      <Show when={failed()}><p class="hint" role="alert">{failed()}</p></Show>
    </div>
  );
}
function RuntimeInfo(props: { row: ToolRow }) {
  return <>
    <Show when={props.row.runtime}>{(runtime) => <span class="catalog-description catalog-runtime-line" data-runtime-info>{t('catalog.runtimeSize', { n: megabytes(props.row) })}<Show when={runtime().min_vram_mb}>{(memory) => <> · {t('catalog.runtimeMemory', { n: memory() })}</>}</Show><Show when={runtime().weights_license}> · {runtime().weights_license}</Show></span>}</Show>
    <For each={catalogLicenseNotices(props.row.license, props.row.runtime?.weights_license)}>{(key) => <span class="catalog-description catalog-runtime-line" data-license-notice={key}>{t(key)}</span>}</For>
    <Show when={needsUv(props.row)}><span class="catalog-description catalog-runtime-line">{t('catalog.uvHelp')}</span></Show>
    <Show when={props.row.runtimeAvailable === false}><span class="catalog-description catalog-runtime-line">{t('catalog.runtimeUnavailable')}</span></Show>
    <Show when={props.row.runtimeFits === false}><span class="catalog-description catalog-runtime-line" data-runtime-memory-unavailable>{t('catalog.runtimeMemoryUnavailable')}</span></Show>
  </>;
}
const tone = (row: ToolRow) => row.status || unavailable(row) ? 'warn' : !row.installed ? 'none' : row.enabled === false ? 'off' : 'on';
// The person's own shelf: what Faber holds a copy of, healthy or waiting for a repair.
const mine = (row: ToolRow) => row.installed || !!row.status;
const hasCopy = (row: ToolRow) => row.hasCopy ?? !!(row.installed || row.status);
const removedCopy = (row: ToolRow) => typeof row.removedEnabled === 'boolean';
// An installed copy whose checked pin moved: only versions Faber checked are ever offered (R33).
const outdated = (row: ToolRow) => hasCopy(row) && row.status === 'error.tools.update' && !removedCopy(row);
type Batch = 'install' | 'on' | 'off' | 'remove' | 'update';
// The actions that replace or delete files ask once for the whole selection.
type Asked = 'remove' | 'update';
const fits = (row: ToolRow, action: Batch) => computer(row) && (action === 'install' || action === 'on' || action === 'update') ? false
  : action === 'install' ? !unavailable(row) && !hasCopy(row) && !removedCopy(row)
  : action === 'update' ? outdated(row)
  : action === 'remove' ? row.installed : row.installed && !row.status && (row.enabled === false) === (action === 'on');

function CatalogMention(props: { id: string }) {
  const [copied, setCopied] = createSignal<boolean>();
  let field: HTMLInputElement | undefined;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText('@' + props.id);
      setCopied(true);
    } catch {
      setCopied(false);
      if (field?.isConnected) { field.focus(); field.select(); }
    }
  };
  return <div class="catalog-mention">
    <label for="catalog-mention">{t('catalog.mention')}</label>
    <input id="catalog-mention" class="field" ref={field} readOnly value={'@' + props.id} onFocus={(e) => e.currentTarget.select()} />
    <button class="btn" onClick={copy}><Icon name="copy" small />{t('answer.copy')}</button>
    <Show when={copied() !== undefined}><span role="status">{t(copied() ? 'answer.copied' : 'catalog.copyName')}</span></Show>
  </div>;
}

function PluginLimits(props: { row: ToolRow; claude: boolean }) {
  const limits = () => [
    props.row.pluginParts?.some((part) => part.kind === 'command') && t('catalog.pluginCodexCommands'),
    props.row.pluginParts?.some((part) => part.kind === 'command' || part.kind === 'agent') && t('catalog.pluginProjectsOnly'),
    props.claude && props.row.claudePluginsAvailable === false && props.row.pluginParts?.some((part) => part.kind === 'command' || part.kind === 'agent') && t('catalog.pluginClaudeUnavailable'),
  ].filter(Boolean).join(' ');
  return <Show when={plugin(props.row) && limits()}>{(text) => <span class="catalog-description">{text()}</span>}</Show>;
}

// What was filtered, searched, paged and selected, held while Faber runs: leaving the Catalog and coming back finds it as it was.
const held: { query: string; view: View; kind: Kind; page: number; selected?: string } = { query: '', view: 'all', kind: 'all', page: 0 };

// The work itself, held the same way: a download of minutes goes on when the person leaves, and the Catalog that opens
// next shows it, its queue and what failed. A quick change (a switch, a removal, a question) holds the others off with
// `busy`; a download holds only its own item.
const [busy, setBusy] = createSignal(false);
const [downloading, setDownloading] = createSignal<string[]>([]);
const [failures, setFailures] = createSignal<{ id: string; action: 'install' | 'replace'; text: string }[]>([]);
const [picked, setPicked] = createSignal<string[]>([]);
/** The running batch: what is left of it starts with the item in hand. */
const [batch, setBatch] = createSignal<{ action: Batch; left: string[]; total: number }>();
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
  Object.assign(held, { query: '', view: 'all', kind: 'all', page: 0, selected: undefined });
  setBusy(false); setDownloading([]); setFailures([]); setPicked([]); setBatch(undefined); setBatchError(undefined); setStopping(false);
};

/** The next Catalog opens on this item's detail: the context meter's list of the tools a conversation has links here. */
export const showInCatalog = (id: string): void => { held.selected = id; };

/** Browse only while open: no CLI launch, polling or hidden card tree. */
export function Catalog(props: { projects: Project[]; projectId?: string; vendors: Vendor[]; conversations?: readonly { id: string; title: string }[] }) {
  const [rows, setRows] = createStore<ToolRow[]>([]);
  const [error, setError] = createSignal<string>();
  const [retry, setRetry] = createSignal<() => void>();
  const [loading, setLoading] = createSignal(true);
  const [query, setQuery] = createSignal(held.query);
  const [view, setView] = createSignal<View>(held.view);
  const [kind, setKind] = createSignal<Kind>(held.kind);
  const [page, setPage] = createSignal(held.page);
  const [selected, setSelected] = createSignal<string | undefined>(held.selected);
  const [pack, setPack] = createSignal<Collection>();
  const [choices, setChoices] = createSignal<string[]>([]);
  createEffect(() => { held.query = query(); held.view = view(); held.kind = kind(); held.page = page(); held.selected = selected(); });
  const [confirming, setConfirming] = createSignal(false);
  // What the person was about to do with computer control, while its card waits for their answer.
  const [asking, setAsking] = createSignal<'install' | 'toggle' | 'restore'>();
  const [replacement, setReplacement] = createSignal<Awaited<ReturnType<typeof api.toolsPrepareReplacement>>>();
  let preparation = 0;
  let cancelReplacement: HTMLButtonElement | undefined;
  const [removed, setRemoved] = createSignal<{ id: string; enabled: boolean }>();
  const [revision, setRevision] = createSignal(0);
  const [confirmingBatch, setConfirmingBatch] = createSignal<Asked>();
  // "Check for updates": what the one look found, shown until the next press or the next batch.
  const [looked, setLooked] = createSignal<{ busy?: boolean; updates?: number; app?: boolean; error?: string }>();
  const [projectChoice, setProjectChoice] = createSignal(props.projectId ?? '');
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
  let title: HTMLHeadingElement | undefined;
  let detail: HTMLHeadingElement | undefined;
  let undo: HTMLButtonElement | undefined;
  let cancelBatch: HTMLButtonElement | undefined;
  let returnCard: HTMLElement | undefined;
  const load = async () => {
    setLoading(true);
    setError(undefined);
    try {
      await api.toolsClearRemoved();
      readStarted = true;
      const current = ++read;
      const list = await api.toolsList();
      if (!gone && current === read) { setRows(reconcile(list)); rememberRemoved(list); }
    } catch (err) {
      if (!gone) { setError(failureText(err)); setRetry(() => () => void load()); }
    } finally { if (!gone) setLoading(false); }
  };
  // The screen's optimistic rows and the engine's replies differ in shape (absent or null status, the flag of a removed item): compare what the screen shows.
  const same = (list: readonly ToolRow[]) => JSON.stringify(list.map((r) => [r.id, r.installed, r.installed ? r.enabled !== false : true, r.status ?? null, hasCopy(r), r.removedEnabled ?? null, r.version ?? null, r.nodeAvailable ?? null, r.uvAvailable ?? null, r.runtimeAvailable ?? null, r.runtimeFits ?? null]));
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
        setRows(reconcile(list));
        rememberRemoved(list);
        if (changed) setRevision((v) => v + 1);
      }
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
  const unheld = () => { const at = document.activeElement; return !at || at === document.body || !!at.closest('.catalog-actions, .catalog-quick, .catalog-batch, [data-catalog-replacement]'); };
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
      setSelected(undefined);
      setPack(undefined);
      queueMicrotask(() => search?.focus());
    }
    if (!event.defaultPrevented && event.key === 'Escape' && selected()) { event.preventDefault(); if (replacement()) { setReplacement(undefined); ++preparation; queueMicrotask(focusDetail); } else if (asking()) setAsking(undefined); else if (confirming()) setConfirming(false); else back(); }
    else if (!event.defaultPrevented && event.key === 'Escape' && pack() && event.target !== search) { event.preventDefault(); closePack(); }
    // The search field keeps its own Escape, which clears what was typed.
    else if (!event.defaultPrevented && event.key === 'Escape' && event.target !== search && chosen().length && !busy() && !batch()) { event.preventDefault(); if (confirmingBatch()) setConfirmingBatch(undefined); else setPicked([]); }
  };
  window.addEventListener('keydown', key);
  onCleanup(() => { gone = true; if (reread === onReread) reread = undefined; stop?.(); window.removeEventListener('keydown', key); });
  const starters = createMemo(() => {
    const recommended = rows.filter((row) => row.tier === 'recommended' && !mine(row));
    const seen = new Set<string>();
    const first = recommended.filter((row) => {
      const group = job(row);
      if (seen.has(group)) return false;
      seen.add(group); return true;
    });
    return [...first, ...recommended.filter((row) => !first.includes(row))].slice(0, STARTERS);
  });
  const subjects = createMemo(() => {
    const count = new Map<string, number>();
    // The place the person is in stays, even with nothing of the chosen kind.
    for (const row of rows) if (isKind(row, kind()) || job(row) === view()) count.set(job(row), (count.get(job(row)) ?? 0) + (isKind(row, kind()) ? 1 : 0));
    const known = [...SUBJECTS.filter((id) => count.has(id)), ...[...count.keys()].filter((id) => !SUBJECTS.includes(id))];
    return known.map((id) => ({ id, name: words(`catalog.job.${id}`, t('catalog.other')), n: count.get(id)! }));
  });
  const text = () => query().trim().toLocaleLowerCase();
  // The first screen: a few of each subject. Anything typed, chosen or filtered is one list instead.
  const overview = () => view() === 'all' && kind() === 'all' && !text();
  const matching = createMemo(() => {
    if (view() === 'pipelines' || view() === 'collections') return [];
    const here = rows.filter((row) => (view() === 'all' || (view() === 'installed' ? mine(row) : view() === 'updates' ? outdated(row) : job(row) === view()))
      && isKind(row, kind()));
    return findWords(here, query(), (row) => {
      const example = row.id === 'game-performance-optimization' ? t('catalog.pack.games.example') : '';
      return `${row.id} ${catalogName(row.id)} ${row.repo} ${words(`tools.${row.id}`, row.id)} ${words(`catalog.job.${row.job}`, row.job)} ${words(`catalog.job.${job(row)}`, job(row))} ${example}`;
    });
  });
  const packs = createMemo(() => collections.filter((entry) => rows.some((row) => contains(entry, row.id))));
  const packHits = createMemo(() => view() === 'all' && kind() === 'all' && text() && !page()
    ? packs().filter((entry) => fold(`${packName(entry)} ${packSummary(entry)}`).includes(fold(text()))) : []);
  const packRows = createMemo(() => pack() ? members(pack()!, rows) : []);
  // Success consumes a check, including installs from item details or another conversation.
  createEffect(() => {
    const installed = packRows().filter((row) => row.installed).map((row) => row.id);
    if (installed.length) setChoices((ids) => ids.filter((id) => !installed.includes(id)));
  });
  const installable = (row: ToolRow) => fits(row, 'install') && !row.status && !taken(row.id);
  const toInstall = () => packRows().filter((row) => choices().includes(row.id) && installable(row));
  const resetChoices = () => setChoices(packRows().filter((row) => pack()?.light.some((id) => row.id === id)
    && isKind(row, 'skills') && !row.requiresNode && installable(row)).map((row) => row.id));
  const workflows = createMemo(() => view() === 'pipelines' || (view() === 'all' && text() && page() === 0) ? matchingPipelines(text()) : []);
  createEffect(() => {
    if (loading()) return;
    const last = Math.max(0, Math.ceil(matching().length / PAGE) - 1);
    if (page() > last) setPage(last);
  });
  // One item shows once: the ones good to start with leave their subject's few.
  const tastes = createMemo(() => overview() ? [
    ...(starters().length ? [{ id: '', name: t('catalog.goodStart'), n: 0, rows: starters() }] : []),
    ...subjects().map((subject) => ({ ...subject, rows: rows.filter((row) => job(row) === subject.id && !starters().includes(row)).slice(0, TASTE) })).filter((group) => group.rows.length),
  ] : []);
  const visible = () => overview() ? tastes().flatMap((group) => group.rows) : matching().slice(page() * PAGE, (page() + 1) * PAGE);
  // A new place starts at its top, without moving a person who has not scrolled past it.
  const go = (to: View) => {
    setPack(undefined);
    if (to === 'collections') { setQuery(''); setKind('all'); }
    setView(to); setPage(0);
    if (surface && results && surface.scrollTop > results.offsetTop) surface.scrollTop = results.offsetTop - 16;
  };
  const openPack = (entry: Collection) => {
    setPack(entry);
    resetChoices();
    queueMicrotask(() => surface?.querySelector<HTMLElement>('[data-collection-title]')?.focus());
  };
  const closePack = () => {
    const id = pack()?.id;
    setPack(undefined);
    queueMicrotask(() => surface?.querySelector<HTMLElement>(`[data-collection="${id}"]`)?.focus());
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
  const item = () => rows.find((r) => r.id === selected());
  const pipeline = () => catalogPipeline(selected());
  const status = (id: string) => rows.find((row) => row.id === id)?.status ?? undefined;
  const hasServer = (row: ToolRow, name: string) => (row.server && `faber-${row.id}` === name) || row.pluginParts?.some((part) => part.kind === 'server' && `faber-${row.id}--${part.id}` === name);
  const serverStatus = (name: string) => rows.find((row) => hasServer(row, name))?.status ?? undefined;
  const available = (name: string) => rows.some((r) => hasServer(r, name) && r.installed && r.enabled !== false && !r.status);
  const state = (row: ToolRow) => row.status ? fromEngine(row.status) : needsNode(row) ? t('catalog.needsNode') : t(row.installed ? row.enabled === false ? 'catalog.off' : 'catalog.on' : 'catalog.notInstalled');
  const site = (row: ToolRow) => void api.openLink(row.home).catch((e) => setError(failureText(e)));
  // Rows the engine no longer lists drop out of the selection by themselves.
  const chosen = createMemo(() => rows.filter((row) => picked().includes(row.id)));
  const able = (action: Batch) => chosen().filter((row) => fits(row, action) && !taken(row.id));
  const pick = (id: string, on: boolean) => { setConfirmingBatch(undefined); setBatchError(undefined); setPicked((list) => on ? [...list, id] : list.filter((x) => x !== id)); };
  const allShown = () => visible().length > 0 && visible().every((row) => picked().includes(row.id));
  const pickShown = () => {
    const ids = visible().map((row) => row.id), all = allShown();
    setConfirmingBatch(undefined); setBatchError(undefined);
    setPicked((list) => all ? list.filter((id) => !ids.includes(id)) : [...new Set([...list, ...ids])]);
  };
  const focusCard = (id: string) => queueMicrotask(() => !gone && unheld() && [...document.querySelectorAll<HTMLElement>('[data-catalog-card]')].find((el) => el.dataset.catalogCard === id)?.focus());
  // One item after another through the same store calls as the detail. Done items leave the selection; failed ones and
  // the ones the action did not fit stay, and the failure shows in the bar beside them, where the person is looking.
  const runBatch = async (action: Batch, fromPack = false) => {
    const ids = (fromPack ? toInstall() : able(action)).map((row) => row.id);
    if (busy() || batch() || !ids.length) return;
    if (!downloads(action)) { ++read; setBusy(true); }
    setError(undefined); setRetry(undefined); setConfirmingBatch(undefined); setStopping(false); setLooked(undefined);
    if (!fromPack) setBatchError(undefined);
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
          settle(id, () => ({ installed: true, hasCopy: true, enabled: plan.enabled, status: undefined, version: plan.to }));
          continue;
        }
        if (action === 'install') { forgive(id); await api.toolsInstall(id); }
        else if (action === 'remove') await api.toolsRemove(id);
        else await api.toolsSetEnabled(id, action === 'on');
        done.push(id);
        // An install from this screen is logged as the person's; a removal clears the origin with the copy.
        settle(id, (row) => ({ installed: action !== 'remove', hasCopy: action !== 'remove', removedEnabled: undefined, enabled: action === 'install' ? row.enabled !== false : action !== 'off', status: undefined, installedBy: action === 'install' ? { fullAccess: false } : action === 'remove' ? undefined : row.installedBy }));
      } catch (err) {
        reason = failureText(err);
        if (fromPack) setFailures((list) => [...list, { id, action: 'install', text: reason }]);
      }
    }
    const failed = ids.length - done.length - stopped;
    setBatch(undefined); setStopping(false);
    setPicked((list) => list.filter((id) => !done.includes(id)));
    if (fromPack) {
      if (pack() && !gone && unheld()) surface?.querySelector<HTMLElement>('[data-collection-title]')?.focus();
    } else if (failed) setBatchError({ text: `${t('catalog.batchFailed', { n: failed })} ${reason}`, action });
    else if (stopped) setBatchError({ text: t('catalog.batchStopped', { n: stopped }), action });
    else if (action === 'update' && view() === 'updates') queueMicrotask(() => { if (!gone && unheld()) search?.focus(); });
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
      if (current === read) { setRows(reconcile(list)); rememberRemoved(list); setRevision((v) => v + 1); }
      const updates = list.filter(outdated).length;
      setLooked({ updates, app: ready });
      // Every update is listed: words or a kind still chosen would hide some.
      if (updates) { setQuery(''); setKind('all'); go('updates'); }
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
    detail?.focus({ preventScroll: true });
    detail?.closest('[data-catalog]')?.scrollTo(0, 0);
  };
  const open = (id: string, button: HTMLElement) => {
    ++preparation; setReplacement(undefined); setRetry(undefined);
    returnCard = button;
    setSelected(id);
    setConfirming(false);
    setAsking(undefined);
    setError(undefined);
    queueMicrotask(focusDetail);
  };
  const back = () => {
    const id = selected();
    ++preparation; setReplacement(undefined); setRetry(undefined); forgive(id);
    setSelected(undefined); setConfirming(false); setAsking(undefined); setError(undefined);
    queueMicrotask(() => {
      const card = [...(surface?.querySelectorAll<HTMLElement>('[data-catalog-card], [data-catalog-pipeline]') ?? [])]
        .find((el) => el.dataset.catalogCard === id || `pipeline:${el.dataset.catalogPipeline}` === id);
      (card ?? (returnCard?.isConnected ? returnCard : search))?.focus();
    });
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
    if (action === 'install') return download(id, 'install', () => api.toolsInstall(id), (row) => ({ installed: true, hasCopy: true, removedEnabled: undefined, enabled: row.enabled !== false, status: undefined, installedBy: { fullAccess: false } }));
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
      if (index >= 0) setRows(index, { installed: action !== 'remove', hasCopy: action !== 'remove', removedEnabled: action === 'remove' ? wasEnabled : undefined, enabled: action === 'toggle' ? enabled : action === 'restore' ? restoring?.enabled !== false : true, status: undefined, installedBy: by });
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
    await download(id, 'replace', () => api.toolsReplace(prepared.plan), () => ({ installed: true, hasCopy: true, enabled: prepared.enabled, status: undefined, version: prepared.to }));
  };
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
  // A card says what the item does and offers the one thing to do with it. Where it comes from, its licence and what it can
  // reach are on its page; a state shows only when it asks for something.
  const tile = (row: ToolRow) => <div class="catalog-tile" data-tone={tone(row)} classList={{ picked: picked().includes(row.id) }}>
            <button class="catalog-card" data-catalog-card={row.id} onClick={(e) => open(row.id, e.currentTarget)}>
              <ToolArt id={row.id} job={row.job} />
              <span class="catalog-text">
                <span class="catalog-name">{catalogName(row.id)}</span><span class="catalog-description">{words(`tools.${row.id}`, row.id)}</span>
                <Show when={view() === 'installed' && row.installed && row.installedBy}><span class="catalog-by" data-installed-by={row.installedBy?.conv ? 'ai' : 'you'}>{origin(row)}</span></Show>
                <RuntimeInfo row={row} />
                <Show when={tone(row) === 'warn' && (row.status || needsNode(row))}><span class="catalog-state">{state(row)}</span></Show>
              </span>
            </button>
            <input type="checkbox" class="catalog-pick" disabled={!!batch()} aria-label={t('catalog.pick', { name: catalogName(row.id) })} title={t('catalog.pick', { name: catalogName(row.id) })} checked={picked().includes(row.id)} onChange={(e) => pick(row.id, e.currentTarget.checked)} />
            <Show when={fits(row, 'install')}><button class="btn secondary catalog-quick" disabled={taken(row.id)} aria-label={taken(row.id) ? undefined : t('catalog.installName', { name: catalogName(row.id) })} onClick={() => void change(row.id, 'install').then((done) => done && focusCard(row.id))}>{t(fetching(row.id) ? 'catalog.downloading' : taken(row.id) ? 'catalog.queued' : 'catalog.install')}</button></Show>
            <Show when={needsUv(row)}><button class="link catalog-quick" onClick={() => void api.openLink('https://docs.astral.sh/uv/getting-started/installation/').catch((e) => setError(failureText(e)))}>{t('catalog.getUv')}</button></Show>
            <Show when={hasCopy(row) && !!row.status && !removedCopy(row)}><button class="btn secondary catalog-quick" disabled={busy() || taken(row.id)} onClick={(e) => open(row.id, e.currentTarget)}>{t(fetching(row.id) ? 'catalog.downloading' : 'catalog.replace')}</button></Show>
            <Show when={row.installed && !row.status}><input type="checkbox" role="switch" class="sw2 catalog-quick" aria-label={t('catalog.switchName', { name: catalogName(row.id) })} title={t(row.enabled === false ? 'catalog.off' : 'catalog.on')} checked={row.enabled !== false} aria-disabled={busy() || taken(row.id)} aria-busy={busy()} onClick={(e) => { if (busy() || taken(row.id)) e.preventDefault(); }} onChange={async (e) => { const box = e.currentTarget; if (!(await change(row.id, 'toggle', box.checked))) box.checked = row.enabled !== false; }} /></Show>
          </div>;
  const place = (id: View, name: string, icon: GlyphName, n?: number) => <button type="button" class="catalog-place" data-catalog-view={id} data-pipeline-filter={id === 'pipelines' ? '' : undefined} data-updates-filter={id === 'updates' ? '' : undefined} data-n={n || undefined} aria-pressed={(pack() ? 'collections' : view()) === id} onClick={() => go(id)}><Icon name={icon} small /><span>{name}</span></button>;
  const heading = () => {
    if (view() === 'collections') return t('catalog.collections');
    if (text()) return t('catalog.results', { n: matching().length + workflows().length + packHits().length });
    if (view() === 'installed' || view() === 'pipelines') return t(`catalog.${view() as 'installed' | 'pipelines'}`);
    if (view() === 'updates') return t('catalog.updates', { n: rows.filter(outdated).length });
    return subjects().find((subject) => subject.id === view())?.name ?? t(`catalog.${kind()}`);
  };
  const searching = () => !!text() && view() !== 'installed' && view() !== 'updates' && view() !== 'pipelines';
  const collectionPage = (entry: Collection) => <article class="collection-page">
    <button class="btn ghost" onClick={closePack}><Icon name="left" small />{t('catalog.back')}</button>
    <header>
      <CatalogArt pack={entry.id} />
      <div>
        <h2 data-collection-title tabindex="-1">{packName(entry)}</h2>
        <p>{packSummary(entry)}</p>
        <span role="status">{installedCount(packRows())}</span>
      </div>
    </header>
    <p class="collection-example"><strong>{t('catalog.pack.example')}</strong>{packExample(entry)}</p>
    <div class="collection-controls">
      <span>{t('catalog.pack.hint')}</span>
      <button class="btn ghost" disabled={!!batch()} onClick={resetChoices}>{t('catalog.pack.reset')}</button>
      <Show when={toInstall().length} fallback={<strong role="status">{batch() ? t('catalog.working')
        : packRows().every((row) => row.installed) ? t('catalog.pack.complete') : t('catalog.pack.none')}</strong>}>
      <button class="btn primary" data-install-pack disabled={busy() || !!batch()}
        onClick={() => void runBatch('install', true)}>{t('catalog.batch.install', { n: toInstall().length })}</button>
      </Show>
    </div>
    <For each={['light', 'extra'] as const}>{(part) => {
      const group = () => packRows().filter((row) => entry[part].some((id) => id === row.id));
      return <Show when={group().length}>
        <h3>{t(`catalog.pack.${part}`)}</h3>
        <For each={group()}>{(row) =>
          <div class="collection-row" data-tone={tone(row)}>
            <label><input type="checkbox" data-pack-pick={row.id} aria-label={t('catalog.pick', { name: catalogName(row.id) })}
              checked={installable(row) && choices().includes(row.id)} disabled={!!batch() || !installable(row)}
              onChange={(event) => setChoices(event.currentTarget.checked ? [...choices(), row.id] : choices().filter((id) => id !== row.id))} /></label>
            <button class="catalog-card" data-catalog-card={row.id} onClick={(event) => open(row.id, event.currentTarget)}>
              <ToolArt id={row.id} job={row.job} />
              <span class="catalog-text">
                <span class="catalog-name">{catalogName(row.id)}</span>
                <span class="catalog-description">{words(`tools.${row.id}`, row.id)}</span>
                <Show when={words(`tools.${row.id}.needs`, '')}>{(needs) => <span class="hint">{needs()}</span>}</Show>
                <RuntimeInfo row={row} />
                <Show when={row.server}><span class="hint">{about(row, 'access')}</span></Show>
                <Show when={!installable(row)}><span class="catalog-state">{fetching(row.id) ? fetchingText(row) : taken(row.id) ? t('catalog.queued') : state(row)}</span></Show>
              </span>
              <Icon name="right" small />
            </button>
          </div>}
        </For>
      </Show>;
    }}</For>
  </article>;
  return (
    <section class="catalog" ref={(el) => (surface = el)} data-catalog data-picking={chosen().length ? '' : undefined} aria-label={t('area.catalog')}>
      {/* The list and a tool's page cross-fade: the one that leaves is an inert copy (animateList). */}
      <div class="catalog-content" ref={animateList}>
        <Show when={props.vendors.length === 0}><p class="hint">{t('catalog.noAi')}</p></Show>
        <Show when={busy() && !selected()}><div class="catalog-notice" role="status">{t('catalog.working')}</div></Show>
        <Show when={downloading().length && !selected()}><div class="catalog-notice" role="status">{t('catalog.keepsDownloading', { names: downloading().map(catalogName).join(', ') })}</div></Show>
        <For each={failures()}>{(failure) => <div class="catalog-notice" role="alert"><span>{catalogName(failure.id)}: {failure.text}</span><button class="btn" disabled={busy() || taken(failure.id)} onClick={(e) => again(failure, e.currentTarget)}>{t('catalog.retry')}</button></div>}</For>
        <Show when={error() && view() !== 'pipelines' && !pipeline()}><div class="catalog-notice" role="alert"><span>{error()}</span><Show when={retry()}><button class="btn" disabled={busy()} onClick={() => retry()?.()}>{t('catalog.retry')}</button></Show></div></Show>
        <Show when={removed()}><div class="catalog-notice" role="status"><span>{t('catalog.removed', { name: catalogName(removed()!.id) })}</span><button class="btn" ref={(el) => (undo = el)} disabled={busy()} onClick={() => void change(removed()!.id, 'restore')}>{t('catalog.undo')}</button></div></Show>
        <Show when={item()} fallback={<Show when={pipeline()} fallback={<div class="catalog-list">
          <header class="catalog-top">
            <h1 class="display">{t('area.catalog')}</h1>
            <p class="catalog-intro">{t('catalog.intro')}</p>
            <form class="catalog-ask" role="search" onSubmit={(e) => { e.preventDefault(); surface?.querySelector<HTMLElement>('.catalog-results :is(.catalog-card, .collection-cover)')?.focus(); }}>
              <label class="sr-only" for="catalog-search">{t('catalog.ask')}</label>
              <div class="field catalog-search"><Icon name="search" /><input id="catalog-search" ref={(el) => (search = el)} type="search" placeholder={t('catalog.askExample')} value={query()} onInput={(e) => {
                // Words look in the whole catalog; only what the person has stays its own place.
                setPack(undefined); setQuery(e.currentTarget.value); setPage(0);
                if (text() && view() !== 'installed' && view() !== 'updates' && view() !== 'pipelines') setView('all');
              }} /><kbd>{keysOf('find')}</kbd></div>
              <select class="pill catalog-kind" data-catalog-kind aria-label={t('catalog.filter')} value={kind()} onChange={(e) => { setPack(undefined); setKind(e.currentTarget.value as Kind); setPage(0); if (view() === 'pipelines' || view() === 'collections') setView('all'); }}>
                <For each={KINDS.filter((id) => id !== 'plugins' || kind() === id || rows.some(plugin))}>{(id) => <option value={id}>{t(id === 'all' ? 'catalog.anyKind' : `catalog.${id}`)}</option>}</For>
              </select>
            </form>
          </header>
          <div class="catalog-body">
          <div class="catalog-filters" role="group" aria-label={t('catalog.places')}>
            {place('all', t('catalog.all'), 'layers')}
            <Show when={packs().length}>{place('collections', t('catalog.collections'), 'wand', packs().length)}</Show>
            {place('installed', t('catalog.installed'), 'check', rows.filter(mine).length)}
            <Show when={rows.some(outdated) || view() === 'updates'}>{place('updates', t('catalog.updatesPlace'), 'retry', rows.filter(outdated).length)}</Show>
            <p class="catalog-places-label">{t('catalog.bySubject')}</p>
            <For each={subjects()}>{(subject) => place(subject.id, subject.name, glyphs[subject.id] ?? 'wand', subject.n)}</For>
            {place('pipelines', t('catalog.pipelines'), 'list')}
          </div>
          <div class="catalog-results" ref={(el) => (results = el)}>
          <Show when={pack()} keyed fallback={<>
          <Show when={!overview()}><div class="catalog-bar">
            <h2 ref={(el) => (title = el)} tabindex="-1">{heading()}</h2>
            <Show when={view() !== 'installed' && view() !== 'pipelines' && visible().length > 1}><button class="btn ghost" data-catalog-pick-shown disabled={!!batch()} onClick={pickShown}>{t(allShown() ? 'catalog.unpickShown' : 'catalog.pickShown')}</button></Show>
            <Show when={view() === 'installed' || view() === 'updates'}><button class="btn" data-catalog-check disabled={busy() || !!batch() || !!looked()?.busy || loading()} onClick={() => void lookForUpdates()}><Show when={looked()?.busy} fallback={<Icon name="retry" small />}><StateGlyph state="working" small /></Show>{t(looked()?.busy ? 'catalog.checking' : 'catalog.checkUpdates')}</button></Show>
          </div></Show>
          <Show when={view() === 'pipelines' && !text()}><p class="hint catalog-note">{t('catalog.pipelinesNote')}</p></Show>
          <Show when={looked() && !looked()!.busy ? looked() : undefined}>{(seen) => <p class="catalog-check-state" role="status" data-catalog-looked>
            {seen().error ?? (seen().updates ? t('catalog.updatesFound', { n: seen().updates! }) : t('catalog.upToDate'))}
            <Show when={seen().app}> {t('catalog.appUpdateReady')}</Show>
          </p>}</Show>
          <Show when={view() === 'updates' && !loading()}><div class="catalog-updates" data-catalog-updates>
            <p class="hint">{t('catalog.onlyChecked')}</p>
            <Show when={rows.some(outdated)} fallback={<div class="catalog-empty" role="status"><Peek scene="catalogEmpty" /><p>{t('catalog.upToDate')}</p></div>}>
              <button class="btn primary" data-catalog-update-all disabled={busy() || !!batch()} onClick={updateAll}>{t('catalog.updateAll', { n: rows.filter(outdated).length })}</button>
            </Show>
          </div></Show>
          <Show when={loading() && view() !== 'pipelines'}><div class="catalog-empty" role="status"><Peek /><p>{t('catalog.loading')}</p></div></Show>
          <Show when={packs().length && (overview() || view() === 'collections')}>
            <CollectionCards packs={packs()} rows={rows} open={openPack} showAll={overview() ? () => { go('collections'); queueMicrotask(() => title?.focus()); } : undefined} />
          </Show>
          <Show when={packHits().length}><CollectionCards packs={packHits()} rows={rows} open={openPack} /></Show>
          <Show when={!workflows().length && !packHits().length && view() !== 'collections' && (view() === 'pipelines' || (view() !== 'installed' && view() !== 'updates' && !loading() && !matching().length && !error() && !shelf()?.hits?.length))}><div class="catalog-empty" role="status"><Peek scene={text() ? 'noResults' : 'catalogEmpty'} /><p>{t(text() ? 'catalog.noMatch' : 'catalog.empty')}</p></div></Show>
          <For each={tastes()}>{(group) => <section class="catalog-group" data-shelf={group.id ? 'kit' : 'start'} data-subject={group.id || undefined}>
            <div class="catalog-group-head"><h2>{group.name}</h2><Show when={group.id && group.n > group.rows.length}><button type="button" class="btn ghost" data-see-all={group.id} aria-label={`${t('catalog.seeAll', { n: group.n })}: ${group.name}`} onClick={() => { go(group.id); queueMicrotask(() => title?.focus({ preventScroll: true })); }}>{t('catalog.seeAll', { n: group.n })}</button></Show></div>
            <div class="catalog-grid"><For each={group.rows}>{tile}</For></div>
          </section>}</For>
          <Show when={!overview() && visible().length}><section class="catalog-shelf" data-shelf={view() === 'installed' ? 'mine' : 'kit'}><div class="catalog-grid"><For each={visible()}>{tile}</For></div></section></Show>
          <Show when={!overview() && matching().length > PAGE}><nav class="catalog-pages" aria-label={t('catalog.pages')}><button class="btn" disabled={!page()} onClick={() => setPage(page() - 1)}>{t('catalog.previous')}</button><span aria-live="polite">{t('catalog.page', { n: page() + 1, total: Math.ceil(matching().length / PAGE) })}</span><button class="btn" disabled={(page() + 1) * PAGE >= matching().length} onClick={() => setPage(page() + 1)}>{t('catalog.next')}</button></nav></Show>
          <Show when={workflows().length}><CatalogPipelineCards visible={workflows()} titled={view() !== 'pipelines'} open={open} /></Show>
          {/* Beyond what Faber checked: asked only by this button, never while the person types. */}
          <Show when={searching() && !shelf()?.hits}><div class="catalog-wider" aria-busy={reaching()}>
            <p role="status">{reaching() ? t('catalog.searching') : shelf()?.error ?? t('catalog.wider')}</p>
            <button type="button" class="btn" data-catalog-ask aria-disabled={reaching()} onClick={() => { if (!reaching()) void ask(); }}><Show when={reaching()} fallback={<Icon name={shelf()?.error ? 'retry' : 'globe'} small />}><StateGlyph state="working" small /></Show>{t(shelf()?.error ? 'catalog.retry' : 'catalog.searchOpen')}</button>
          </div></Show>
          <Show when={searching() && shelf()?.hits}>{(hits) => <section class="catalog-shelf" data-shelf="open">
            <h2 ref={(el) => (openTitle = el)} tabindex="-1">{t('catalog.shelf.open')}</h2><p class="hint">{t('catalog.shelf.openNote')}</p>
              <Show when={hits().length} fallback={<p class="catalog-open-state" role="status">{t('catalog.openNone')}</p>}>
                <ul class="catalog-open-list"><For each={hits()}>{(hit) => <li class="catalog-open" data-open-hit={hit.id}>
                  <span class="catalog-name">{hit.id}</span>
                  <span class="catalog-description">{t(hit.server ? 'catalog.kind.server' : 'catalog.kind.skill')}<Show when={hit.source && !hit.id.startsWith(hit.source)}> · github.com/{hit.source}</Show></span>
                  <span class="catalog-seal" data-seal="unchecked">{t('catalog.seal.unchecked')}</span>
                </li>}</For></ul>
              </Show>
          </section>}</Show>
          <Show when={kind() === 'servers' && view() !== 'pipelines'}><OwnServers projects={props.projects ?? []} projectId={projectId()} query={query()} /></Show>
          <Show when={view() === 'installed'}><CatalogInventory query={query()} catalogMatches={matching().length} status={status} serverStatus={serverStatus} available={available} revision={revision()} projectId={projectId()} projects={props.projects} onProject={setProjectChoice} onBrowse={() => go('all')} onOpen={(id) => { if (rows.some((row) => row.id === id)) open(id, search!); }} /></Show>
          </>}>{collectionPage}</Show>
          </div></div>
          <Show when={((!pack() && chosen().length) || batch()) && view() !== 'pipelines'}><div class="catalog-batch" role="region" aria-label={t('catalog.selection')} data-catalog-batch>
            <Show when={!batch() && batchError()}>{(failure) => <span class="catalog-batch-error" role="alert">{failure().text}<button class="btn" onClick={() => void runBatch(failure().action)}>{t('catalog.retry')}</button></span>}</Show>
            <span class="catalog-batch-count" aria-live="polite">{batch() ? t('catalog.batchWorking', { n: batch()!.total - batch()!.left.length + 1, total: batch()!.total }) : t('catalog.picked', { n: chosen().length })}</span>
            <Show when={batch()}><button class="btn" data-batch="stop" disabled={stopping()} onClick={() => setStopping(true)}>{t('catalog.batchStop')}</button></Show>
            <Show when={!batch()}><Show when={confirmingBatch()} fallback={<div class="catalog-batch-actions">
              {/* Only the actions that apply to something selected. */}
              <For each={(['install', 'on', 'off'] as const).filter((action) => count(action))}>{(action) => <button class="btn" classList={{ primary: action === 'install' }} data-batch={action} onClick={() => void runBatch(action)}>{t(`catalog.batch.${action}`, { n: count(action) })}</button>}</For>
              <For each={(['update', 'remove'] as const).filter((action) => count(action))}>{(action) => <button class="btn" classList={{ primary: action === 'update' }} data-batch={action} onClick={() => { if (!busy()) { setConfirmingBatch(action); queueMicrotask(() => cancelBatch?.focus()); } }}>{t(`catalog.batch.${action}`, { n: count(action) })}</button>}</For>
              <button class="iconbtn" aria-label={t('catalog.unpick')} title={t('catalog.unpick')} onClick={() => setPicked([])}><Icon name="close" small /></button>
            </div>}>{(asked) =>
              <div class="catalog-batch-actions"><span>{t(asked() === 'update' ? 'catalog.confirmUpdateMany' : 'catalog.confirmRemoveMany', { n: count(asked()) })}</span><button class="btn" ref={(el) => (cancelBatch = el)} onClick={() => setConfirmingBatch(undefined)}>{t('catalog.cancel')}</button><button class={asked() === 'update' ? 'btn primary' : 'btn danger'} data-batch={`confirm-${asked()}`} onClick={() => void runBatch(asked())}>{t(asked() === 'update' ? 'catalog.update' : 'catalog.remove')}</button></div>}
            </Show></Show>
          </div></Show>
        </div>}>{(entry) => <CatalogPipelineDetail pipeline={entry()} back={back} heading={(el) => (detail = el)} />}</Show>}>
          {(row) => <article class="catalog-detail" aria-busy={busy() || fetching(row().id)} data-tone={tone(row())}>
            <div class="catalog-return"><button class="btn" onClick={back}><Icon name="left" small />{t(pack() ? 'catalog.pack.back' : 'catalog.back')}</button></div>
            <header class="catalog-hero">
              <ToolArt id={row().id} job={row().job} />
              <div class="catalog-hero-text">
                <h1 class="display" ref={(el) => (detail = el)} tabindex="-1">{catalogName(row().id)}</h1>
                <p class="catalog-meta"><span>{words(`catalog.job.${row().job}`, words(`catalog.job.${job(row())}`, t('catalog.other')))}</span><span class="catalog-state">{state(row())}</span><span class="catalog-seal" data-seal="checked">{t('catalog.seal.checked')}</span></p>
                <Show when={row().installed && row().installedBy}><p class="catalog-by" data-installed-by={row().installedBy?.conv ? 'ai' : 'you'}>{origin(row())}</p></Show>
              </div>
              <button class="btn secondary" onClick={() => site(row())}><Icon name="external" small />{t('catalog.openSource')}</button>
            </header>
            <Show when={row().cliName && row().cliName !== row().id}><p>{t('catalog.cliName', { name: row().cliName! })}</p></Show>
            <section class="catalog-gain"><h2>{t('catalog.gain')}</h2><p class="catalog-description">{words(`tools.${row().id}`, row().id)}</p>
              <Show when={!computer(row()) && row().id} keyed>{(id) => <CatalogMention id={id} />}</Show>
            </section>
            <Show when={!pack() && packs().some((entry) => contains(entry, row().id))}>
              <div class="catalog-membership">{t('catalog.pack.in')}
                <For each={packs().filter((entry) => contains(entry, row().id))}>{(entry) =>
                  <button class="link" onClick={() => { setSelected(undefined); go('collections'); openPack(entry); }}>{packName(entry)}</button>}
                </For>
              </div>
            </Show>
            <RuntimeInfo row={row()} />
            <Show when={needsUv(row())}><button class="link" onClick={() => void api.openLink('https://docs.astral.sh/uv/getting-started/installation/').catch((e) => setError(failureText(e)))}>{t('catalog.getUv')}</button></Show>
            <Show when={needsNode(row())}><p>{plugin(row()) ? t('catalog.pluginNodeHelp') : t('catalog.nodeHelp', { version: NODE[row().id] ?? '20.19' })}<Show when={needsChrome(row())}> {t('catalog.chromeHelp')}</Show></p><button class="link" onClick={() => void api.openLink('https://nodejs.org/en/download').catch((e) => setError(failureText(e)))}>{t('catalog.getNode')}</button></Show>
            <div class="catalog-actions">
              <Show when={!removedCopy(row())}>
                <Show when={replacement()} fallback={<button class="btn primary big" disabled={busy() || taken(row().id) || !!unavailable(row())} onClick={() => hasCopy(row()) ? void prepareReplacement(row().id) : void change(row().id, 'install')}><Show when={busy() || fetching(row().id)}><StateGlyph state="working" small /></Show>{fetching(row().id) ? fetchingText(row()) : t(busy() ? 'catalog.working' : taken(row().id) ? 'catalog.queued' : hasCopy(row()) ? 'catalog.replace' : 'catalog.install')}</button>}>
                  {(prepared) => <div class="catalog-notice" data-catalog-replacement>
                    <Show when={computer(row())}><ComputerCard /></Show>
                    <div><p>{t('catalog.confirmReplace')}</p><dl><dt>{t('catalog.replaceFrom')}</dt><dd class="catalog-version">{prepared().from}</dd><dt>{t('catalog.replaceTo')}</dt><dd class="catalog-version">{prepared().to}</dd></dl><p>{t('catalog.replaceKeeps')}</p></div>
                    <button class="btn" ref={(el) => (cancelReplacement = el)} disabled={busy()} onClick={() => { ++preparation; setReplacement(undefined); queueMicrotask(focusDetail); }}>{t('catalog.cancel')}</button>
                    <button class="btn primary" disabled={busy()} onClick={() => void replace(row().id)}>{t('catalog.confirmReplaceAction')}</button>
                  </div>}
                </Show>
              </Show>
              <Show when={row().installed}>
                <Toggle id="catalog-enabled" label={t('catalog.enabled')} hint={t(busy() ? 'catalog.working' : 'catalog.nextConversation')} checked={!row().status && row().enabled !== false} disabled={busy() || taken(row().id) || !!replacement() || !!row().status} onChange={(next) => change(row().id, 'toggle', next)} />
                <Show when={confirming()} fallback={<button class="btn danger" disabled={busy() || taken(row().id) || !!replacement()} onClick={() => setConfirming(true)}>{t('catalog.remove')}</button>}>
                  <div class="catalog-notice"><span>{t('catalog.confirmRemove', { name: catalogName(row().id) })}</span><button class="btn" disabled={busy()} onClick={() => setConfirming(false)}>{t('catalog.cancel')}</button><button class="btn danger" disabled={busy()} onClick={() => void change(row().id, 'remove')}>{t('catalog.remove')}</button></div>
                </Show>
              </Show>
            </div>
            <Show when={asking()}>{(action) => <div class="catalog-notice" data-catalog-computer>
              <ComputerCard />
              <button class="btn" ref={(el) => queueMicrotask(() => el.focus())} disabled={busy()} onClick={() => setAsking(undefined)}>{t('catalog.cancel')}</button>
              <button class="btn primary" data-computer-on disabled={busy()} onClick={() => void change(row().id, action(), true, true)}>{t('catalog.computer.on')}</button>
            </div>}</Show>
            <h2>{t('catalog.how')}</h2>
            <ul class="catalog-how">
              <li><span class="catalog-icon"><Icon name="download" small /></span><div><h3>{t('catalog.howInstall')}</h3><p>{t('catalog.safeInstall')}</p></div></li>
              <li><span class="catalog-icon"><Icon name="chat" small /></span><div><h3>{t('catalog.when')}</h3><p>{plugin(row()) ? t('catalog.whenPlugin') : about(row(), 'when')}</p>
                <PluginLimits row={row()} claude={props.vendors.includes('claude')} />
                <Show when={words(`tools.${row().id}.needs`, '')}>{(needs) => <p>{needs()}</p>}</Show></div></li>
              <li><span class="catalog-icon"><Icon name="shield" small /></span><div><h3>{t('catalog.access')}</h3>
                <Show when={plugin(row())} fallback={<p>{about(row(), 'access')}</p>}>
                  <p>{t('catalog.pluginParts')}</p>
                  <ul class="catalog-source-list"><For each={row().pluginParts}>{(part) => <li data-plugin-part={part.id}><div><span>{part.id} · {t(`catalog.part.${part.kind}`)}</span><p class="hint">{t(part.kind === 'skill' ? 'catalog.accessSkill' : part.kind === 'server' ? 'catalog.accessPluginServer' : part.kind === 'command' ? 'catalog.accessCommand' : 'catalog.accessAgent')}</p></div></li>}</For></ul>
                </Show></div></li>
            </ul>
            <dl><dt>{t('catalog.source')}</dt><dd><button class="link" onClick={() => site(row())}>{row().repo}<Icon name="external" small /></button></dd><dt>{t('catalog.license')}</dt><dd>{row().license}</dd><dt>{t('catalog.version')}</dt><dd class="catalog-version">{row().version}</dd></dl>
            <Show when={row().server && row().installed}>{projectServers(row(), { serverName: `faber-${row().id}` })}</Show>
            <Show when={plugin(row()) && row().installed && row().pluginParts?.some((part) => part.kind === 'server')}>{projectServers(row(), { serverNames: row().pluginParts?.filter((part) => part.kind === 'server').map((part) => `faber-${row().id}--${part.id}`) })}</Show>
          </article>}
        </Show>
      </div>
    </section>
  );
}
