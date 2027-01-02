// One running engine: the world it works in, its modules, and the one way a command comes in and an event goes out. What
// carries those (lines on the standard streams, the desktop's ports) is somebody else's: lines.ts and electron.ts.
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { automatic } from '../core/automations.ts';
import { tuningOf } from '../core/model.ts';
import { channelHost, withTokens } from '../channel/host.ts';
import { freshSecret } from '../channel/secret.ts';
import { serveChannel } from '../channel/server.ts';
import type { AllHandlers } from '../contract/handlers.ts';
import type { EngineNews } from '../contract/news.ts';
import type { ModuleFactory, PortName, Services, Shell } from '../contract/ports.ts';
import { drivers } from '../drivers/index.ts';
import type { ClaudeParts } from '../drivers/claude/open.ts';
import * as persona from '../drivers/persona.ts';
import { buildEngine, type Engine, type World } from '../engine/build.ts';
import { installGate } from '../engine/install_gate.ts';
import { resumeAtStart } from '../engine/resume_cut.ts';
import { appTools } from '../engine/tools.ts';
import { pluginsOff } from '../engine/tools/start_reports.ts';
import { STARTUP_LOG } from '../desktop/startup.ts';
import { logTo } from '../desktop/update/notes.ts';
import { type Edition, editionAt, installedPlaces, InstalledData, isOwn, NotItsFolder, touches } from '../edition.ts';
import { eventBus } from '../lib/bus.ts';
import { endRun, installHook, startRun } from '../projects/crash.ts';
import { ORIGINAL_SKILLS } from '../projects/guide.ts';
import { systemClock } from '../lib/clock.ts';
import { named, watchLoop } from '../lib/slow.ts';
import { workers } from '../lib/workers.ts';
import * as native from '../native/index.ts';
import { Fail } from '../shared/failure.ts';
import type { AppEvent } from '../shared/screen.ts';
import { storeRoots } from '../store/permissions/ports.ts';
import { protectDataFolder } from '../store/roots.ts';
import { openAlone } from '../store/workspace/alone.ts';
import { type AskBook, askBook } from './asks.ts';
import { type Choice, openChoice } from './storage_choice.ts';
import { AnotherFaber, atStart, claimData, type Hold, type MoveShell, patience, underDesktop } from './storage_choice/storage_move.ts';
import { storageHold } from './storage_choice/hold.ts';
import { antigravityParts } from './antigravity.ts';
import { codexParts } from './codex.ts';
import { accessOf, accessParts, loadedFirst, savedFirst } from './access.ts';
import { agentCommands } from './agent_commands.ts';
import { type Access, type Dispatch, dispatcher } from './dispatch.ts';
import { feed } from './feed.ts';
import { type InstallCalls, installCalls } from './install.ts';
import { gitService } from './git.ts';
import { publicNet } from './net.ts';
import { LATE, within } from './pane/wait.ts';
import { hostStore } from './store.ts';
import { shortRun } from './tools.ts';
import { room } from '../projects/verify/room.ts';
import { chatDirOf, launcher, programs } from './world.ts';

/** What this run is asked to be. */
export interface HostStart {
  readonly dataDir: string;
  /** A run with a data folder of its own, or without a window: it may name stand-ins for the CLIs. */
  readonly test: boolean;
  readonly version: string;
  /** The commit it was built from, for the crash record and a problem report. */
  readonly commit: string;
  /** The process that owns Faber's windows. Without one no AI operates the computer: it could reach them. */
  readonly windowsPid?: number;
  /** `Services.installedDataDir`. A test gets null whatever is said here. */
  readonly installedDataDir: string | null;
}
/** What the engine needs from outside, and what a test puts in the place of a module. */
export interface HostParts {
  /** The parts of the Claude driver that other modules bring: the words of its tools and the short form of a test run. */
  readonly claude: Partial<Pick<ClaudeParts, 'shorten'>> & { readonly definitions: ClaudeParts['server']['definitions'] };
  readonly replaced?: { readonly [N in PortName]?: ModuleFactory<N> };
  readonly handlers?: (engine: Engine) => AllHandlers;
}
export interface Outside {
  readonly shell: Shell;
  /** To the screen, already without what it has. */
  readonly tell: (event: AppEvent) => void;
  /** The same event whole, for whoever listens beside the screen. */
  readonly overheard?: (event: AppEvent) => void;
  readonly show: Services['show'];
  /** Aborted when Faber is closing while it still starts: a storage move stops at its next step. */
  readonly quit?: AbortSignal;
  /** Shows a storage move and takes its lock in a test; the desktop's own is used when absent. */
  readonly storage?: { readonly shell?: MoveShell; readonly hold?: Hold };
}
export interface Host {
  readonly dispatch: Dispatch;
  readonly engine: Engine;
  readonly install: InstallCalls;
  stop(): Promise<void>;
}

export function toShell(shell: Shell, event: AppEvent): void {
  if (event.type === 'running' || event.type === 'halted') {
    void shell(event.type, event).catch(() => console.error('faber: the shell did not hear what runs'));
  }
}

const words: ClaudeParts['words'] = persona.WORDS;
/** The last word on it, where the world is made: a test never learns where the person's real data is. */
export const installedOf = (test: boolean, folder: string | null): string | null => (test ? null : folder);

/** In the test edition the installed Faber's folders are closed to every AI, as the edition's own are, and no engine opens one,
 * nor any other folder the edition did not mark as its own. */
export const keptApart = (dataDir: string, edition: Edition | null, places = installedPlaces(process.env)): boolean => {
  if (!edition) return false;
  const near = places.find((place) => touches(dataDir, place));
  if (near !== undefined) throw new InstalledData(near);
  if (!isOwn(edition, dataDir)) throw new NotItsFolder(dataDir);
  for (const place of places) protectDataFolder(place);
  return true;
};

export const startHost = async ({ dataDir, test, version, commit, installedDataDir, windowsPid }: HostStart, parts: HostParts, outside: Outside): Promise<Host> => {
  const log = (line: string): void => console.error(`faber: ${line}`);
  const apart = keptApart(dataDir, editionAt(path.resolve(import.meta.dirname, '..', '..')));
  // Looked at before anything is written: only an empty folder is a new person, who is asked where storage goes. The test
  // edition keeps everything in its one folder, which goes with it.
  const choice = await openChoice(dataDir, test || apart);
  await mkdir(dataDir, { recursive: true });
  // Only a run on the person's own data keeps a record of crashes: a test, and a run with a folder of its own, ends as it likes.
  const unhook = test ? undefined : installHook(dataDir, version, commit);
  // Chat works in a folder beside the data, known by its record: one somebody else made is refused, never adopted.
  // The record is held for this engine's life, so no other Faber opens the data before the last save.
  const { path: chatDir, held } = await openAlone(dataDir, chatDirOf(dataDir), await patience(dataDir), outside.quit);
  // The folder is claimed before anything moves in it, so no second engine opens in the middle of a move.
  const claimed = await claimData(dataDir, outside.quit).catch(async (e: unknown) => {
    held.close();
    // Another Faber that is open holds the move's lock too: it is named, rather than a folder that cannot be written.
    const free = await (outside.storage?.hold ?? storageHold)(join(dataDir, 'storage-move', 'start.lock'), 0).catch(() => null);
    free?.close();
    throw free === undefined ? new AnotherFaber() : e;
  });
  // Before anything opens the data: a move a crash cut is put right, then the one the person asked for runs. A failure
  // leaves the data where it is and Faber opens. The lock is kept while the engine lives.
  const desktop: MoveShell | undefined = underDesktop() ? { storageMove: (progress) => outside.show('faber:event', { type: 'storageMove', progress }) } : undefined;
  const moving = await atStart(dataDir, choice, outside.storage?.shell ?? desktop, outside.storage?.hold ?? storageHold, undefined, outside.quit)
    .catch(async (e: unknown) => {
      if (e instanceof AnotherFaber) {
        await claimed.close();
        held.close();
        throw e;
      }
      log(`the storage move was left for the next start: ${e instanceof Fail ? e.key : e instanceof Error ? e.message : 'unknown'}`);
      return undefined;
    });
  const pool = workers();
  const unwatch = watchLoop(dataDir);
  const store = await hostStore(dataDir, pool, { claimed }).catch(async (e: unknown) => {
    unwatch();
    moving?.close();
    held.close();
    await pool.close();
    throw e;
  });
  const news = eventBus<EngineNews>((name, e) => log(`somebody failed over the news ${name}: ${e instanceof Fail ? e.key : e instanceof Error ? e.stack : 'unknown'}`));
  const screen = feed();
  // Before the engine: a conversation that goes on by itself already gives its AI a token.
  const secret = freshSecret();
  let privateChat = (_id: string): boolean => false;
  let access: Access | undefined;
  let recovery: Promise<void> | undefined;
  const recovered = async (): Promise<void> => {
    if (recovery && (await within(systemClock, 10_000, recovery)) === LATE) throw new Fail('error.channel.busy');
  };
  const channel = channelHost({ version, testHooks: test, recovered, dispatch: (...asked) => run(...asked), isPrivate: (id) => privateChat(id), familyOf: (id) => access?.familyOf(id), feed: feed() });
  const tell = (event: AppEvent): void => {
    toShell(outside.shell, event);
    outside.tell(screen.shrink(event));
    outside.overheard?.(event);
    channel.tell(event);
  };
  const git = gitService();
  void Promise.resolve(git.refresh()).catch(() => log('git could not be located'));
  const clis = await launcher({ standIns: test, changed: (vendors) => news.say('clis', { vendors }) });
  if (git.missing() === undefined) void git.looking?.then(() => {
    if (git.missing()) tell({ type: 'list' });
  }).catch(() => log('git could not be located'));
  const newId = (): string => randomUUID();
  // The `app` module shows and answers the same requests the dispatcher records.
  const asks = askBook(() => systemClock.steady(), () => newId().slice(0, 8));
  const world: World & { readonly asks: AskBook; readonly storageChoice: Choice; readonly commit: string } = {
    asks,
    commit,
    storageChoice: choice,
    dataDir,
    chatDir,
    test,
    installedDataDir: installedOf(test, installedDataDir),
    version,
    clock: systemClock,
    newId,
    native,
    programs,
    launcher: clis,
    git,
    net: publicNet(),
    shell: outside.shell,
    workers: pool,
    tell,
    show: outside.show,
    news,
    log,
    store,
    drivers: withTokens(drivers({
      launcher: clis,
      programs,
      words,
      server: { definitions: parts.claude.definitions, version, freshId: newId },
      shorten: parts.claude.shorten ?? shortRun(pool),
      room: room(systemClock),
      // Every open data folder and what was moved to another drive, not only this one.
      dataRoots: () => storeRoots().dataRoots(),
      dataDir,
      gemini: antigravityParts(),
      codex: codexParts(() => tuningOf(store.settings.now()).apps ?? false),
      originalSkills: ORIGINAL_SKILLS,
      pluginsOff: () => pluginsOff(store.toolChecks),
      localEnvironment: (run) => engine.services.local.environment(run),
    }), secret),
    switches: { automatic: (automation) => automatic(store.settings.now(), automation as never), off: () => false },
  };
  const commands = agentCommands((...asked) => run(...asked), test);
  const engine = buildEngine(world, { tools: appTools({ windowsPid, commands }), ...parts.replaced });
  privateChat = (id) => engine.services.conversations.get(id)?.temporary === true;
  const crashed = (command: string, e: unknown): void => log(`${command} broke: ${e instanceof Error ? e.stack : 'unknown'}`);
  const handlers: AllHandlers = { ...engine.handlers, ...parts.handlers?.(engine) };
  const rules = (access = accessOf(engine.services, accessParts(engine.services, handlers)));
  const dispatch = savedFirst(engine.services, loadedFirst(engine.services, dispatcher({ handlers, access: rules, asks, announce: tell, testHooks: test, crashed })));
  // Whoever asks: the screen, the command line and the AIs' tools share one loop.
  const run: Dispatch = (caller, command, args, sending) => named(`command ${command}`, () => dispatch(caller, command, args, sending));
  let serving: Promise<{ close(): void } | undefined> | undefined;
  const close = async (): Promise<void> => {
    // Before anything that takes time: the end of a Windows session gives a few seconds, and it is no crash.
    if (!test) endRun(dataDir);
    unhook?.();
    try {
      // First: nobody outside starts work in an engine that ends.
      (await serving)?.close();
      await engine.stop();
    } finally {
      unwatch();
      await store.close().finally(() => pool.close()).finally(() => held.close()).finally(() => moving?.close());
    }
  };
  const { services } = engine;
  const gate = installGate(services, (id) => services.waits.resumeQueued(id));
  // With the store's claim held no other Faber runs here, so the marker found is of a run that ended without closing.
  if (!test) await startRun(dataDir, version, commit);
  try {
    await engine.start();
    // Without it Faber works, only the command line and what the AIs send through it find nobody.
    serving = serveChannel(dataDir, { backend: channel.backend, secret, clock: systemClock, log }).catch((e: unknown) => {
      const why = e instanceof Error ? e.message : 'unknown';
      log(`the command line's channel did not open: ${why}`);
      logTo(dataDir, STARTUP_LOG, 'channel', why);
      return undefined;
    });
    recovery = resumeAtStart(services, gate);
    await recovery;
    recovery = undefined;
  } catch (e) {
    await close().catch(() => log('the engine that could not start did not close well'));
    throw e;
  }
  return {
    engine,
    install: installCalls(gate),
    // The screen takes a whole conversation or the whole state: every reply under way goes whole once more after it.
    dispatch: async (caller, command, args, sending) => {
      const answer = await run(caller, command, args, sending);
      if (caller.kind === 'screen' && (command === 'open' || command === 'state')) screen.forget();
      return answer;
    },
    stop: close,
  };
};
