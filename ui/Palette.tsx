import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import type { Area, Project, Summary } from './api.ts';
import { keepFocusIn } from './focus.ts';
import { appliedLook } from './appearance.ts';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { cap, keysOf, pressed, pressedAny } from './keys.ts';
import { openShortcuts } from './Shortcuts.tsx';
import type { Key } from './locales/en.ts';
import { keepForExit } from './motion.ts';
import { type Entry, rank } from './palette.ts';
import { type Section, SECTIONS } from './settings-sections.ts';

type Item = Entry<Parameters<typeof Icon>[0]['name']>;

/** The heading of each kind of row, and the order of the groups in an empty box. */
const GROUPS: ReadonlyArray<readonly [Item['kind'], Key]> = [
  ['action', 'palette.actions'],
  ['conversation', 'palette.conversations'],
  ['setting', 'set.label'],
  ['project', 'area.projects'],
  ['messages', 'side.messages'],
];

/** What the empty box lists (board 2-06): the actions that work from anywhere, the conversations that wait for the person
 * before the newest ones, and the two pages of Settings people look for. Every other action is one `>` away, and typing
 * finds every name at once; the messages are one more row, which hands the words to the sidebar's search. */
const FIRST = { conversations: 3 };
/** Opens the palette in command mode (a leading ">"): the composer's "Ver todos os comandos" row sends it. */
export const PALETTE_COMMANDS = 'faber:palette-commands';

const PRIMARY = new Set(['new', 'browser', 'changes', 'terminal', 'changes-in', 'terminal-in', 'model', 'sidebar']);
const FIRST_SETTINGS = new Set(['settings-theme', 'settings-accounts']);

interface Props {
  /** False while something covers the shell and must be answered first (the first run, the tutorial, an update). */
  enabled: boolean;
  conversations: Summary[];
  projects: Project[];
  onOpen: (conversation: Summary) => void;
  onProject: (id: string) => void;
  onNew: () => void;
  onArea: (area: Area) => void;
  onCatalog: () => void;
  onSettings: (section?: Section) => void;
  /** Looks for the typed words in the messages of the area on screen, which `area` names: the box itself reads names only. */
  onSearchMessages: (text: string) => void;
  area: Area;
  onRunning: () => void;
  onAddProject: () => void;
  /** Whether a conversation waits for the person: its row says so in amber. */
  needsYou?: (conversation: Summary) => boolean;
  /** Whether the sidebar is on screen, which words its row. */
  sidebarOpen?: boolean;
  onSidebar?: () => void;
  /** Present only while the open conversation has that control on screen: Faber's browser, its changes, the model menu. */
  onBrowser?: () => void;
  onChanges?: () => void;
  onModel?: () => void;
  /** Present only in a project conversation on screen: opens its Terminal tab. */
  onTerminal?: () => void;
  /** The side conversation and the project's map, whose topbar buttons the boards leave out. */
  onAside?: () => void;
  /** Turns "Keep going" on or off for the project conversation on screen; `keepGoingOn` says which. */
  onKeepGoing?: () => void;
  keepGoingOn?: boolean;
  onMap?: () => void;
  onAtlas?: () => void;
  /** Anywhere else the same two actions ask which project first: its changes, its terminal. */
  onProjectChanges?: (projectId: string) => void;
  onProjectTerminal?: (projectId: string) => void;
}

/** Ctrl+K: one box that opens a conversation or a project and runs the actions the sidebar and the topbar already have. It is
 * built from the lists on screen, asks the engine for nothing, and its elements exist only while it is open. */
export function Palette(props: Props) {
  const [open, setOpen] = createSignal(false);
  const shown = keepForExit(open);
  const [query, setQuery] = createSignal('');
  const [active, setActive] = createSignal(0);
  // Set once one of the two "…do projeto…" actions is picked: the box then lists the projects to point it at.
  const [choosing, setChoosing] = createSignal<'changes' | 'terminal'>();
  let opener: HTMLElement | undefined;
  let dialog: HTMLElement | undefined;
  let list: HTMLElement | undefined;

  // Each action is one the shell already has, with the key that runs it without the box.
  const actions = (): Item[] => {
    const optional = (run: (() => void) | undefined, item: Omit<Item, 'kind' | 'run'>): Item[] => (run ? [{ ...item, kind: 'action', run }] : []);
    // With a project conversation on screen the action acts on it; anywhere else it asks which project first.
    const ask = (which: 'changes' | 'terminal', run: ((id: string) => void) | undefined, label: string, icon: Item['icon']): Item[] =>
      run && props.projects.length ? [{ id: `${which}-in`, kind: 'action', label, icon, keys: t('palette.pickProject'), stay: true, run: () => (setChoosing(which), setQuery(''), setActive(0)) }] : [];
    return [
      { id: 'new', kind: 'action', label: t('side.new'), icon: 'edit', keys: keysOf('new'), run: props.onNew },
      ...optional(props.onBrowser, { id: 'browser', label: t('site.browser'), icon: 'globe', keys: keysOf('browser') }),
      ...(props.onChanges ? optional(props.onChanges, { id: 'changes', label: t('changes.title'), icon: 'diff', keys: keysOf('changes') }) : ask('changes', props.onProjectChanges, t('palette.projectChanges'), 'diff')),
      ...(props.onTerminal ? optional(props.onTerminal, { id: 'terminal', label: t('palette.terminal'), icon: 'terminal' }) : ask('terminal', props.onProjectTerminal, t('palette.terminal'), 'terminal')),
      ...optional(props.onAside, { id: 'aside', label: t('aside.title'), icon: 'chat', keys: keysOf('aside') }),
      ...optional(props.onAtlas, { id: 'atlas', label: t('atlas.title'), icon: 'layers' }),
      ...optional(props.onMap, { id: 'map', label: t('map.title'), icon: 'layers' }),
      ...optional(props.onKeepGoing, { id: 'keep-going', label: t(props.keepGoingOn ? 'palette.keepGoing.off' : 'palette.keepGoing.on'), icon: 'loop' }),
      ...optional(props.onModel, { id: 'model', label: t('palette.model'), icon: 'spark', keys: keysOf('model') }),
      ...optional(props.onSidebar, { id: 'sidebar', label: t(props.sidebarOpen === false ? 'side.show' : 'side.hide'), icon: 'panel', keys: keysOf('focus') }),
      { id: 'chat', kind: 'action', label: t('palette.goArea', { area: t('area.chat') }), icon: 'chat', keys: keysOf('chat'), run: () => props.onArea('chat') },
      { id: 'projects', kind: 'action', label: t('palette.goArea', { area: t('area.projects') }), icon: 'folder', keys: keysOf('projects'), run: () => props.onArea('project') },
      { id: 'catalog', kind: 'action', label: t('palette.goArea', { area: t('area.catalog') }), icon: 'plug', keys: keysOf('catalog'), run: props.onCatalog },
      { id: 'settings', kind: 'action', label: t('settings.open'), icon: 'sliders', keys: keysOf('settings'), run: () => props.onSettings() },
      { id: 'running', kind: 'action', label: t('run.toggle'), icon: 'list', keys: keysOf('running'), run: props.onRunning },
      { id: 'add', kind: 'action', label: t('side.addProject'), icon: 'plus', run: props.onAddProject },
      { id: 'keys', kind: 'action', label: t('keys.title'), icon: 'keyboard', keys: keysOf('sheet'), run: openShortcuts },
    ];
  };
  // A page of Settings is found by its own name; the quiet word beside it (searched, not drawn) says where it lives. The look
  // in use is the one setting read here: it is on the page already, so the box asks for nothing.
  const settings = (): Item[] => {
    const base = appliedLook()?.appearance.base;
    return [
      ...(base ? [{ id: 'settings-theme', kind: 'setting', label: t('set.kindTheme'), hint: `${t('set.appearance')} · ${t(`look.${base}.name` as Key)}`, icon: 'palette', run: () => props.onSettings('appearance') } satisfies Item] : []),
      ...SECTIONS.map(([id, key, icon]): Item => ({ id: `settings-${id}`, kind: 'setting', label: t(key), hint: t('set.label'), quiet: true, icon, run: () => props.onSettings(id) })),
    ];
  };
  // The newest conversation first, whatever order the list came in.
  const conversations = (): Item[] => {
    const names = new Map(props.projects.map((p) => [p.id, p.name]));
    return [...props.conversations]
      .filter((c) => !c.reason)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c): Item => {
        const need = !!props.needsYou?.(c);
        return {
          id: c.id,
          kind: 'conversation',
          label: c.title,
          hint: [c.area === 'chat' ? '' : (names.get(c.projectId ?? '') ?? t('area.projects')), c.archived ? t('archive.tag') : '', need ? t('home.state.needs') : ''].filter(Boolean).join(' · '),
          need,
          icon: need ? 'ask' : 'chat',
          run: () => props.onOpen(c),
        };
      });
  };
  // Built only while the box is on screen. An empty box lists the actions, the latest conversations and the pages of
  // Settings; typing ranks those, the projects and every conversation together. Rows of one kind sit under one heading,
  // and while typing the kind of the best match comes first.
  const rows = createMemo<Array<{ entry: Item; heading?: Key }>>(() => {
    if (!shown()) return [];
    const all = conversations();
    const projects = (): Item[] => props.projects.map((p): Item => ({ id: p.id, kind: 'project', label: p.name, icon: 'folder', run: () => props.onProject(p.id) }));
    const list = actions();
    const typed = query().trim();
    // Pointed at one of the two "…do projeto…" actions: the projects to choose from, nothing else.
    const which = choosing();
    if (which) {
      const pick = which === 'changes' ? props.onProjectChanges : props.onProjectTerminal;
      const chosen = projects().map((p): Item => ({ ...p, run: () => pick?.(p.id) }));
      return (typed ? rank(chosen, typed) : chosen).map((entry, i) => ({ entry, heading: i === 0 ? GROUPS.find(([k]) => k === 'project')![1] : undefined }));
    }
    // A leading ">" asks for the commands only, all of them.
    const commands = typed.startsWith('>');
    const words = commands ? typed.slice(1).trim() : typed;
    const waiting = [...all.filter((c) => c.need), ...all.filter((c) => !c.need)];
    const found = commands
      ? (words ? rank(list, words) : list)
      : words
        ? rank([...list, ...settings(), ...projects(), ...all], words)
        : [...list.filter((a) => PRIMARY.has(a.id)), ...waiting.slice(0, FIRST.conversations), ...settings().filter((s) => FIRST_SETTINGS.has(s.id))];
    // The words may sit inside a message, so the list never ends at "Nothing found": the last row looks there.
    if (words && !commands) {
      // A long pasted text is cut in the row's name only; the search gets all of it.
      const text = words.length > 40 ? `${words.slice(0, 40)}…` : words;
      found.push({ id: 'messages', kind: 'messages', label: t('palette.searchMessages', { text }), hint: t(props.area === 'chat' ? 'area.chat' : 'area.projects'), icon: 'search', run: () => props.onSearchMessages(words) });
    }
    const kinds = [...new Set(found.map((entry) => entry.kind))];
    return kinds.flatMap((kind) =>
      found.filter((entry) => entry.kind === kind).map((entry, i) => ({ entry, heading: i === 0 ? GROUPS.find(([k]) => k === kind)![1] : undefined })),
    );
  });

  const hide = (back: boolean) => {
    setOpen(false);
    if (back && opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const pick = (entry: Item) => {
    // An entry that asks something more (which project) keeps the box.
    if (entry.stay) return entry.run();
    // Focus goes back first, so an action that moves it (a new conversation takes the composer) has the last word.
    hide(true);
    entry.run();
  };
  const show = () => {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    setQuery('');
    setActive(0);
    setChoosing(undefined);
    setOpen(true);
  };
  createEffect(() => {
    if (!props.enabled) hide(false);
  });
  createEffect(
    on(active, () => list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }), { defer: true }),
  );

  onMount(() => {
    const openCommands = () => {
      if (!props.enabled) return;
      if (!open()) show();
      setQuery('>');
    };
    document.addEventListener(PALETTE_COMMANDS, openCommands);
    onCleanup(() => document.removeEventListener(PALETTE_COMMANDS, openCommands));
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const swallow = () => (e.preventDefault(), e.stopImmediatePropagation());
      if (pressed(e, 'palette')) {
        e.preventDefault();
        if (!props.enabled) return;
        e.stopImmediatePropagation();
        return open() ? hide(true) : show();
      }
      // A right-click menu over the box (Cut, Copy, Paste) owns the keys until it closes.
      if (!open() || document.querySelector('.cmenu:not(.leaving)')) return;
      // The shortcuts of the screen underneath wait until the box is closed.
      if (pressedAny(e)) return swallow();
      const count = rows().length;
      if (e.key === 'Escape') {
        swallow();
        hide(true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        swallow();
        if (count) setActive((at) => (at + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
      } else if (e.key === 'Enter' && !e.isComposing) {
        swallow();
        const row = rows()[active()];
        if (row) pick(row.entry);
      } else if (e.key === 'Tab' && !ctrl && !e.altKey) {
        // The shell's own trap (the sidebar overlay, the running column) must not move focus behind the box.
        keepFocusIn(e, dialog);
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    onCleanup(() => window.removeEventListener('keydown', onKey, true));
  });

  return (
    <Show when={shown()}>
      <div
        class="pal-scrim"
        classList={{ leaving: !open() }}
        inert={!open()}
        // Closing gives focus back to where it was. It closes on the mouse press and not on the pointer's, which comes first:
        // the mouse press would then land on the page below, and a click on nothing takes the focus away again.
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          hide(true);
        }}
      >
        <div class="pal" role="dialog" aria-modal="true" aria-label={t('palette.label')} ref={(el) => (dialog = el)}>
          <label class="field search">
            <Icon name="search" />
            <input
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls="pal-list"
              aria-activedescendant={rows().length ? `pal-${active()}` : undefined}
              autocomplete="off"
              spellcheck={false}
              aria-label={t('palette.label')}
              placeholder={t('palette.placeholder')}
              value={query()}
              ref={(el) => queueMicrotask(() => el.focus())}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setActive(0);
              }}
            />
          </label>
          <div class="pal-list" id="pal-list" role="listbox" ref={(el) => (list = el)} onMouseDown={(e) => e.preventDefault()}>
            <For each={rows()} fallback={<div class="pal-none">{t('palette.none')}</div>}>
              {(row, i) => (
                <>
                  <Show when={row.heading}>{(heading) => <div class="pal-head" aria-hidden="true">{t(heading())}</div>}</Show>
                  <div
                    class="pal-row"
                    id={`pal-${i()}`}
                    role="option"
                    aria-selected={i() === active()}
                    onMouseMove={() => active() !== i() && setActive(i())}
                    onClick={() => pick(row.entry)}
                  >
                    <Icon name={row.entry.icon} small />
                    <span class="pal-t">{row.entry.label}</span>
                    {/* An action shows its key; a conversation its place, in amber when it waits for the person. Under the
                        "Settings" heading the page needs no second "Settings". */}
                    <Show when={row.entry.keys ?? (row.entry.quiet ? undefined : row.entry.hint)}>
                      {(hint) => <span class="pal-hint" classList={{ need: !!row.entry.need }}>{hint()}</span>}
                    </Show>
                  </div>
                </>
              )}
            </For>
          </div>
          <Show when={rows()[active()]}>
            {(row) => (
              <div class="pal-foot" aria-hidden="true">
                <kbd>{cap('up')} {cap('down')}</kbd><span>{t('palette.navigate')}</span>
                <kbd>{cap('enter')}</kbd><span class="pal-t">{row().entry.label}</span>
                <span class="pal-modes">{t('palette.modes')}</span>
              </div>
            )}
          </Show>
          <div class="sr" role="status">{query().trim() ? t('palette.count', { n: rows().length }) : ''}</div>
        </div>
      </div>
    </Show>
  );
}
