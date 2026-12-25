// Settings, the state of the app, and what the screen asks of Faber itself.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanAutomations } from '../core/automations.ts';
import { blockedHosts } from '../core/browser.ts';
import { keepFamily } from './app/family.ts';
import { cleanDictation, cleanName, cleanPrograms, cleanReplyStyleText, shownSettings, strictness, TERMINAL_SHELLS } from '../core/model.ts';
import { PROFILES } from '../core/route.ts';
import type { LocalPlus } from './local.ts';
import type { RoutingPlus } from './routing.ts';
import { takeUnclean } from '../projects/crash.ts';
import { withFolderStates } from '../projects/project.ts';
import { listHooks } from '../drivers/claude.ts';
import { saveAutostart, shownAutostart } from '../host/autostart.ts';
import { appearanceMap, importTheme, preview, replaceTarget, storedLook, themeExtension, themeFileText, usableAppearance, validated } from '../host/look.ts';
import { prepareReport } from '../host/report.ts';
import { choiceOf } from '../host/storage_choice.ts';
import { familyRoot } from '../host/reach.ts';
import { shellTexts } from '../host/tray/decide.ts';
import type { AskBook } from '../host/asks.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import { newEpoch } from '../lib/ids.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { AppState } from '../shared/host.ts';
import type { PermissionMode, Project, QuotaReading, Settings, Vendor } from '../shared/model.ts';
import type { UncleanExit } from '../shared/projects.ts';
import { configDir } from '../store/claude_sessions.ts';
import { sayOffset } from './clock_offset.ts';
import type { WithCommands } from './sessions.ts';
import { shownConversation } from './conversations/view.ts';

/** The messages of a conversation an app's own view opens with. */
const WINDOW = 40;
const JSON_FILES = { name: 'JSON', extensions: ['json'] };

/** What a port nobody wrote yet would say: that part has nothing to show. */
const orWhenMissing = <T>(ask: () => T, otherwise: T): T => {
  try {
    return ask();
  } catch (e) {
    if (e instanceof Fail && e.key === 'error.host.notPorted') return otherwise;
    throw e;
  }
};

/** The accounts Auto, helpers and reviews choose among. */
const vendorsOf = (s: Services): Vendor[] =>
  orWhenMissing(
    () => [...s.routing.vendors()],
    // Antigravity counts only once an account check saw its plan, and only `routing` runs one.
    (['claude', 'codex'] as const).filter((v) => s.launcher.cli(v) !== undefined),
  );

const PATCHED: readonly (keyof Settings)[] = [
  'defaultModel', 'blockedHosts', 'appearance', 'userHooks', 'permissions', 'webSearch', 'reasoningSummary', 'replyStyle', 'replyStyleText', 'notifications',
  'notificationSound', 'language', 'setup', 'experience', 'tutorialDone', 'userName', 'keepAwake', 'resumeInterrupted', 'strongerWhenStuck', 'automationsOff',
  'autostart', 'previews', 'faberTrust', 'seeOtherWindows', 'programsOutOfReach', 'showAssumptions', 'mcpApps', 'dictation', 'terminalShell',
  'terminalFontSize', 'terminalScrollback', 'extensionDevMode', 'extensionReload', 'profile',
];

/** And what only Faber writes. */
const SHOWN: readonly (keyof Settings)[] = [...PATCHED, 'grantsEpoch', 'beforePlan', 'permissionsRevision', 'browserExtensions'];

/** The settings as the screen shows them: each switch with its value, and whether the system will really start Faber. */
export const shown = async (s: Services, settings: Settings): Promise<Settings> => {
  // A field this version does not know stays in the file and is never shown.
  const known = Object.fromEntries(Object.entries(settings).filter(([name]) => (SHOWN as readonly string[]).includes(name))) as Settings;
  const out: Settings = shownSettings(known);
  const appearance = usableAppearance(out.appearance);
  if (appearance === undefined) delete out.appearance;
  out.autostart = await shownAutostart({ registered: async () => s.shell('autostartRegistered', null), set: async () => {} }, out.autostart ?? false);
  return out;
};

/** Automation keeps private definitions in the project's record; dedicated commands authorize them apart. */
const hideAutomation = (project: Project): Project => {
  const out = { ...project } as Project & { schedules?: unknown; workflows?: unknown };
  delete out.schedules;
  delete out.workflows;
  return out;
};

/** contract-request: `projects` should keep each folder's state; until it does, the folders are looked at here. */
const projectsNow = async (s: Services): Promise<Project[]> => {
  const known = s.store.projects.now().map((p) => orWhenMissing(() => s.projects.get(p.id), undefined) ?? p);
  const unread = known.filter((p) => (p as Project).state === undefined);
  if (unread.length === 0) return known;
  const read = new Map((await withFolderStates(unread)).map((p) => [p.id, p]));
  return known.map((p) => read.get(p.id) ?? p);
};

/** The windows the CLIs reported since `since` (seconds): an earlier run's readings are not shown as this one's. */
const quotaReadings = (s: Services, since: number): QuotaReading[] => {
  const ledger = s.store.ledger.now();
  return (['claude', 'codex', 'gemini'] as const).flatMap((vendor) =>
    Object.entries(ledger[vendor].readings)
      .filter(([, r]) => r.read_at >= since)
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([window, r]) => ({ vendor, window, used: r.used, resetsAt: r.resets_at })),
  );
};

/** Everything the screen draws its first frame from. */
const appState = async (s: Services, since: number, unclean: UncleanExit | null): Promise<AppState> => {
  const settings = await shown(s, s.store.settings.now());
  const gitMissing = orWhenMissing(() => s.git.missing(), false);
  const antigravity = orWhenMissing(() => (s.routing as Partial<RoutingPlus>).antigravityModels?.(), undefined);
  // A window opened while a model loads, or after it failed, hears it here: the news of it went out before.
  const localStatus = orWhenMissing(() => (s.local as Partial<LocalPlus>).status?.(), undefined);
  const localModels = s.launcher.cli('local') === undefined ? [] : s.store.localModels.now().models.map(({ id, name }) => ({ id, name }));
  return {
    ...(gitMissing && { gitReason: 'reason.git_missing' as const }),
    background: (s.sessions as Partial<WithCommands>).commands?.list?.() ?? { revision: 0, items: [] },
    // contract-request: `listed` shows every follow-up; the first engine kept only the ready ones.
    conversations: [...s.conversations.listed()],
    projects: (await projectsNow(s)).map(hideAutomation),
    groups: [...s.store.groups.now()],
    vendors: vendorsOf(s),
    ...(localModels.length > 0 && { localModels }),
    // contract-request: `status` on the port of `local`.
    ...(localStatus && { localStatus }),
    settings,
    running: s.turns.running(),
    quotas: quotaReadings(s, since),
    usage: orWhenMissing(() => [...s.routing.usage()], []),
    ...(unclean && { uncleanExit: unclean }),
    look: storedLook(settings.appearance as unknown as Record<string, unknown> | undefined),
    models: orWhenMissing(() => [...s.routing.codexModels()], []),
    // contract-request: `antigravityModels` on the port.
    ...(antigravity && { antigravityModels: [...antigravity] }),
    profiles: [...PROFILES],
    version: s.version,
  };
};

/** What the person saves of the settings; fields left out keep what they were. Refuses what the first engine refused. */
export const merged = (before: Settings, patch: Settings): Settings => {
  let hosts: string[] | undefined;
  if (patch.blockedHosts) {
    const checked = blockedHosts(patch.blockedHosts);
    if (!checked.ok) throw new Fail(checked.error);
    hosts = checked.hosts;
  }
  const out: Settings = { ...before };
  const given = { ...patch } as Record<string, unknown>;
  // What the person may change, and nothing else: not what only Faber writes, nor a name this version does not know.
  for (const name of PATCHED) if (given[name] !== undefined && given[name] !== null) (out as unknown as Record<string, unknown>)[name] = given[name];
  if (hosts) out.blockedHosts = hosts;
  if (patch.replyStyleText !== undefined) out.replyStyleText = cleanReplyStyleText(patch.replyStyleText);
  if (patch.userName !== undefined) {
    const name = cleanName(patch.userName);
    if (name === null) delete out.userName;
    else out.userName = name;
  }
  if (patch.automationsOff !== undefined) out.automationsOff = cleanAutomations(patch.automationsOff);
  if (patch.programsOutOfReach !== undefined) out.programsOutOfReach = cleanPrograms(patch.programsOutOfReach);
  if (patch.dictation !== undefined) out.dictation = cleanDictation(patch.dictation);
  if (patch.terminalShell !== undefined && !TERMINAL_SHELLS.includes(patch.terminalShell)) {
    if (before.terminalShell === undefined) delete out.terminalShell;
    else out.terminalShell = before.terminalShell;
  }
  if (patch.terminalFontSize !== undefined) out.terminalFontSize = Math.min(24, Math.max(10, patch.terminalFontSize));
  if (patch.terminalScrollback !== undefined) out.terminalScrollback = Math.min(20_000, Math.max(200, patch.terminalScrollback));

  const was: PermissionMode = before.permissions ?? 'dontAsk';
  const to: PermissionMode = out.permissions ?? 'dontAsk';
  // A stricter mode voids every remembered "Always allow" in the very save that changes the mode.
  if (strictness(to) > strictness(was)) out.grantsEpoch = newEpoch();
  if (patch.permissions !== undefined) {
    out.permissionsRevision = newEpoch();
    if (to === 'plan' && was !== 'plan') out.beforePlan = was;
    else delete out.beforePlan;
  }
  return out;
};

const save = async (s: Services, patch: Settings): Promise<Settings> => {
  // Every name the person picked, whether or not its value moved.
  const picked = (Object.keys(patch) as (keyof Settings)[]).filter((name) => patch[name] !== undefined && patch[name] !== null);
  let before: Settings | undefined;
  let after: Settings;
  try {
    after = await s.store.settings.change((now) => {
      before = now;
      return merged(now, patch);
    });
  } catch (e) {
    if (e instanceof Fail && !e.key.startsWith('error.store.')) throw e;
    throw new Fail('error.settings.saveFailed');
  }
  const old = before as Settings;
  const stricter = strictness(after.permissions ?? 'dontAsk') > strictness(old.permissions ?? 'dontAsk');
  // contract-request: `clearGrants` is on the store's conversations and not on `ConversationFiles`.
  const files = s.store.conversations as typeof s.store.conversations & { clearGrants?(loaded: (id: string) => boolean): Promise<void> };
  if (stricter) await files.clearGrants?.((id) => s.conversations.get(id) !== undefined).catch(() => s.log('the grants of closed conversations were not cleared'));
  // contract-request: a new `userName` drops the blank conversation being typed, and computer control is revoked.
  // The screen hears them as Settings shows them.
  s.tell({ type: 'settings', settings: await shown(s, after) });
  // Turns under way stop, grants in memory go and the pane follows from this news (approvals, browser, sessions).
  s.news.say('settings', { before: old, after, picked });
  return after;
};

const picked = async (dialog: Promise<{ readonly path: string | null }>, otherwise: string): Promise<string | null> => {
  try {
    return (await dialog).path;
  } catch (e) {
    throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail(otherwise);
  }
};
const fileStem = (name: string): string => name.replace(/[^\p{Alphabetic}\p{N} _-]/gu, '');

export const app: LeafFactory<'app'> = (s) => {
  // contract-request: `asks` and `commit` on `Services`; `src/host/run.ts` puts both in the world.
  const { asks: book, commit = 'unknown' } = s as Services & { asks?: AskBook; commit?: string };
  const notesFile = join(s.dataDir, 'notes-seen');
  const since = s.clock.now() / 1000;
  /** How the last run ended, until the person dismisses the note. */
  let unclean: UncleanExit | null = null;
  return {
    async start() {
      unclean = await takeUnclean(s.dataDir, s.clock.now());
      // Places once chosen for storage are closed to agents before any of them runs.
      await choiceOf(s);
    },
    handlers: {
      ...(book && {
        asks: () => book.pendingDetails(),
        answer_ask({ id, allow }) {
          const answered = book.answer(id, allow);
          if (answered) s.tell({ type: 'asks', asks: book.pending() });
          return answered;
        },
      }),
      settings: () => shown(s, s.store.settings.now()),
      async hook_list() {
        const files: string[] = [];
        const dir = configDir((name) => process.env[name]);
        if (dir !== undefined) files.push(join(dir, 'settings.json'));
        for (const project of s.store.projects.now()) files.push(join(project.path, '.claude', 'settings.json'));
        try {
          return await listHooks(files);
        } catch {
          throw new Fail('error.settings.loadFailed');
        }
      },
      async state() {
        return { ...(await appState(s, since, unclean)), storageChoice: (await choiceOf(s)).status() };
      },
      async app_control_state({ by }) {
        const state = await appState(s, since, unclean);
        const starters = new Map(state.conversations.map((c) => [c.id, c.startedBy ?? null]));
        const family = (id: string): string | undefined => familyRoot(id, (at) => starters.get(at));
        return keepFamily(state, by ?? undefined, family);
      },
      async app_control_open({ id }) {
        try {
          const record = await s.conversations.open(id);
          return shownConversation(record, WINDOW, s.turns.needsYou(id));
        } catch (e) {
          if (e instanceof Fail && e.key === 'error.conversationGone') return null;
          throw e;
        }
      },
      set_clock({ utcOffset }) {
        // The days and the hours of the usage are counted in it. The accounts' own watch, and the replies that wait for a
        // quota, go by their clock from the start.
        sayOffset(s, utcOffset);
        s.tell({ type: 'usage', vendors: orWhenMissing(() => [...s.routing.usage()], []) });
      },
      preview_look: ({ appearance }) => preview(appearance),
      async save_settings({ patch }) {
        const wanted: Settings = { ...patch };
        if (patch.appearance) wanted.appearance = appearanceMap(validated(patch.appearance as unknown as Record<string, unknown>).appearance) as unknown as Settings['appearance'];
        const keeper = {
          registered: () => s.shell('autostartRegistered', null),
          set: (on: boolean) => s.shell('autostartSet', { on }),
        };
        let stored: Settings;
        try {
          stored = await saveAutostart(keeper, wanted.autostart, () => save(s, wanted));
        } catch (e) {
          throw e instanceof Fail ? e : new Fail('error.settings.autostartFailed');
        }
        const settings = await shown(s, stored);
        await s.shell('settings', settings).catch(() => s.log('the shell did not take the settings'));
        return { settings, look: storedLook(settings.appearance as unknown as Record<string, unknown> | undefined) };
      },
      async save_theme({ appearance, name }) {
        const text = themeFileText(appearance, name);
        // The dialog suggests the theme's own name, in the person's language, keeping only plain characters.
        const file = `${fileStem(name).trim()}${themeExtension()}`;
        const target = await picked(s.shell('pickSave', { filter: JSON_FILES, name: file }), 'error.theme.write');
        if (target === null) return false;
        await replaceTarget(target, text).catch(() => {
          throw new Fail('error.theme.write');
        });
        return true;
      },
      async open_theme() {
        const file = await picked(s.shell('pickFile', { filter: JSON_FILES }), 'error.theme.read');
        return file === null ? null : importTheme(file);
      },
      dismiss_unclean_exit() {
        if (unclean) s.tell({ type: 'list' });
        unclean = null;
      },
      problem_report: ({ language, crash }) => prepareReport(s.dataDir, s.version, commit, language, crash),
      async set_shell_texts({ texts }) {
        if (!shellTexts(texts)) throw new Fail('error.host.badArgs');
        await s.shell('setTexts', { texts: texts as never });
      },
      /** The last what's-new entry the person saw, in its own file: no earlier version reads or rewrites it. */
      async notes_seen() {
        const text = await readFile(notesFile, 'utf8').catch(() => '');
        const saved = /^\+?\d+$/.test(text.trim()) && Number(text.trim()) <= 0xffff_ffff ? Number(text.trim()) : null;
        // A test run answers "all seen", so no scenario starts behind the screen.
        return saved ?? (s.test ? 0xffff_ffff : null);
      },
      async save_notes_seen({ id }) {
        await writeFile(notesFile, String(id)).catch(() => {
          throw new Fail('error.settings.saveFailed');
        });
      },
    },
  };
};
