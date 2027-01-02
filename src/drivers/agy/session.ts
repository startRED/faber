// Starts Antigravity for one conversation and connects its process to the driver: its own profile and temp folder, the list
// of skills to skip, the relay of Faber's tools, and for a read-only session an empty folder to work in.
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { EnvChanges } from '../../native/types.ts';
import { Fail } from '../../shared/failure.ts';
import { anyTool, type ServerParts, type Tools } from '../claude/faber_server.ts';
import { redactSink } from '../codex/redact.ts';
import type { ConversationIdentity, EventSink, Permissions, ServerLaunch, Session } from '../contract.ts';
import { lateSession } from '../late_session.ts';
import type { DriverProcess } from '../process.ts';
import { run, systemTimers, type Timers } from '../runner.ts';
import { type Bridge, bindBridge } from './bridge.ts';
import { Calls } from './calls.ts';
import { AgyDriver, type AgyParts, type Builtin } from './driver.ts';
import { type AgyWords, firstTurnText } from './first_turn.ts';
import { agyFolder, ownFolder } from './folders.ts';
import { sessionNew, sessionResume } from './messages.ts';
import { inside, keptOut, openFolder, readOnlyAllows, realPath } from './paths.ts';
import { skip } from './skips.ts';
import { FLAG, SECRET_VARIABLE } from './stdio.ts';

/** What this driver cannot keep away from a protected folder, for the engine and the lead to read. */
export const PROTECTED_FOLDER_LIMIT =
  "Antigravity cannot keep out a protected folder within the working folder, within its own temp folder, within an approved command's or MCP tool's reach, behind a junction changed after the request was judged, or named by a tool whose input does not carry `file_path`.";

/** Starts the unmodified CLI with these arguments, never through a shell. `env` changes what it inherits; null removes. */
export type Spawner = (bin: string, args: readonly string[], cwd: string, env: EnvChanges) => Promise<DriverProcess>;

export interface AgyOptions {
  readonly bin: string;
  readonly cwd: string;
  /** Faber's data folder: the profile and the temp folders live in it. */
  readonly data: string;
  readonly model?: string;
  readonly effort: string;
  readonly resume?: string;
  /** A temporary chat: the CLI keeps it in a profile of its own, removed when the process ends. */
  readonly temporary?: boolean;
  readonly permissions: Permissions;
  /** How Faber's own program is started as a tool server (its last arguments are `stdio.ts`'s), and the tools it offers. */
  readonly builtin?: { readonly command: string; readonly args?: readonly string[]; readonly env?: Readonly<Record<string, string>>; readonly tools: Tools };
  readonly leads: boolean;
  /**
   * Faber's persona and the chat group's instructions, as Claude and Codex get them: sent once, ahead of the first request of
   * a new native session. None for helpers and bench runs that turn the persona off.
   */
  readonly persona?: string;
  /** The folder names of the project's own skills that are not in use (R606): the CLI is told to skip them. */
  readonly skillsOff: readonly string[];
  /** Where the skills this session is told of are, Faber's own and the catalog's: a read-only session may read them too. */
  readonly skillFolders?: readonly string[];
  /** The launch checked that the folder brings nothing this CLI runs by itself, or that the person trusted it. */
  readonly ownConfig: boolean;
  /**
   * Whether the folder brings servers or hooks this CLI would run by itself.
   * `foundBy` of src/projects/project_settings.ts, for `gemini` and the person's home folder.
   */
  readonly bringsOwnConfig: (cwd: string) => Promise<boolean>;
  readonly words: AgyWords;
  readonly server: ServerParts;
  /** The person's home folder, whose sign-in folders a read-only session never reads. */
  readonly home?: string;
  readonly spawn: Spawner;
  /** What must be done before the first start: the folders of the run before are known. */
  readonly before?: Promise<void>;
  readonly identity?: ConversationIdentity;
  readonly timers?: Timers;
}

const STOPPED = 'error.driverStopped';
export const NO_TOOLS: Tools = {
  helper: false,
  team: false,
  browse: false,
  conversation: false,
  verify: false,
  map: false,
  progress: false,
  faber: false,
  views: false,
  pictures: false,
  servers: false,
};

/** The account in use is the one the person signed in with, never one a variable of theirs names. */
const UNSET = [
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_GENAI_USE_VERTEXAI',
  'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_CLOUD_LOCATION',
  'GCLOUD_PROJECT',
  'GOOGLE_CLOUD_QUOTA_PROJECT',
  'GOOGLE_OAUTH_ACCESS_TOKEN',
  'CLOUDSDK_AUTH_ACCESS_TOKEN',
];
export const environment = (tmp: string, windows = process.platform === 'win32'): EnvChanges => ({
  ...Object.fromEntries(UNSET.map((name) => [name, null])),
  TEMP: tmp,
  TMP: tmp,
  ...(!windows && { TMPDIR: tmp }),
});

/** What a start made and its end takes away again, the last thing first. */
class Undo {
  #steps: (() => unknown)[] = [];
  add(step: () => unknown): void {
    this.#steps.push(step);
  }
  #ran: Promise<void> | undefined;
  /** Once: whoever asks again waits for the same end. */
  run(): Promise<void> {
    return (this.#ran ??= (async () => {
      for (const step of this.#steps.splice(0).reverse()) await step();
    })());
  }
}

/** Where the session works, and for a read-only one what it may read of the project. */
interface Place {
  readonly work: string;
  readonly readOnly?: NonNullable<AgyParts['readOnly']>;
}
/**
 * A read-only session works in an empty folder inside its own temp folder, removed with it; anything it writes there is
 * thrown away, and the project is outside it.
 */
const placeOf = async (opts: AgyOptions, tmp: string): Promise<Place> => {
  if (opts.permissions !== 'plan') return { work: opts.cwd };
  const [project, data] = [await realPath(opts.cwd, opts.cwd), await realPath(opts.data, opts.data)];
  // A project that holds Faber's data folder would hold this session's own folder and Antigravity's sign-in profile: the
  // project would no longer be outside it, so it does not start. Nor does one whose real place is unknown.
  if (project === undefined || data === undefined || inside(project, data)) throw new Fail(STOPPED);
  const work = join(tmp, 'work');
  await mkdir(work);
  const out = await keptOut(opts.home, data);
  // Only a folder of Faber's data that is where its name says: one redirected, even within the data, opens nothing.
  const skills: string[] = [];
  for (const folder of opts.skillFolders ?? []) {
    const named = join(data, relative(opts.data, folder));
    const real = await realPath(opts.cwd, folder);
    if (real !== undefined && real !== data && inside(data, real) && inside(named, real) && inside(real, named)) skills.push(real);
  }
  return { work, readOnly: (tool, input) => readOnlyAllows(project, work, tool, input, out, skills) };
};

/** Faber's own tools behind a relay. A session whose relay cannot start goes on without them. */
const relayOf = async (opts: AgyOptions, timers: Timers): Promise<{ readonly bridge: Bridge; readonly launch: ServerLaunch; readonly builtin: Builtin } | undefined> => {
  const { builtin } = opts;
  // Faber's own tools are approved without a card, so a read-only session gets none of them.
  if (!builtin || opts.permissions === 'plan' || !anyTool(builtin.tools)) return undefined;
  const bridge = await bindBridge(timers).catch((error: unknown) => {
    console.error("faber: Antigravity's local tool relay could not start:", error);
    return undefined;
  });
  if (!bridge) return undefined;
  // A project or profile can already name a server "faber". Only this fresh name earns approval without a card.
  const name = `faber${randomUUID().replaceAll('-', '')}`;
  return {
    bridge,
    launch: {
      name,
      command: builtin.command,
      args: [...(builtin.args ?? []), FLAG, String(bridge.port)],
      env: { ...builtin.env, [SECRET_VARIABLE]: bridge.secret },
    },
    builtin: { name, tools: builtin.tools, relay: bridge, calls: new Calls(builtin.tools, opts.server) },
  };
};

const refusal = async (opts: AgyOptions): Promise<string | undefined> => {
  if (!['ask', 'dontAsk', 'plan'].includes(opts.permissions)) return 'error.notConnected';
  // The CLI runs a folder's own servers and hooks with the first message, and has no way to leave them out. A read-only
  // session works in an empty folder of its own.
  const asks = opts.permissions !== 'plan' && !opts.ownConfig;
  return asks && (await opts.bringsOwnConfig(opts.cwd)) ? 'error.projectSettings.waiting' : undefined;
};

interface Started {
  readonly process: DriverProcess;
  readonly parts: Omit<AgyParts, 'emit' | 'clock' | 'owned'>;
}
/**
 * What tool servers were given, the longest first (one may hold another), also as JSON writes it. A key may be in the
 * arguments too. A value of one to three characters (`1`, `on`) is no key, and would blot out half of the log.
 */
const givenTo = (servers: readonly ServerLaunch[]): string[] => {
  const values = servers.flatMap(({ args, env }) => [...args, ...Object.values(env)]).filter((value) => value.trim().length > 3);
  return [...new Set(values.flatMap((value) => [value, JSON.stringify(value).slice(1, -1)]))].sort((a, b) => b.length - a.length);
};
const begin = async (opts: AgyOptions, servers: readonly ServerLaunch[], undo: Undo, timers: Timers): Promise<Started> => {
  const refused = await refusal(opts);
  if (refused !== undefined) throw new Fail(refused);
  await opts.before;
  const folder = await agyFolder(opts.data);
  // One temp folder per process, new each time and removed with it: the CLI reads and writes its temp folder unasked, so
  // nothing one conversation left there may wait for the next. It goes last: a program may still use something in it, and what
  // the person said does not wait for that.
  const { path: tmp, remove } = await ownFolder(folder, 'tmp');
  undo.add(remove);
  // The CLI has no way to not keep a conversation, and an empty profile stays signed in (docs/dev/antigravity-cli.md). A
  // temporary chat is never resumed, so its profile is needed only as long as its process.
  let profile: string;
  if (opts.temporary) {
    const own = await ownFolder(folder, 'temporary');
    undo.add(own.remove);
    profile = own.path;
  } else profile = await openFolder(folder, 'profile');
  const skips = await skip(profile, opts.permissions === 'plan' ? [] : opts.skillsOff);
  undo.add(() => skips.release());
  const { work, readOnly } = await placeOf(opts, tmp);
  const relay = await relayOf(opts, timers);
  if (relay) undo.add(() => relay.bridge.close());
  // A tool server runs outside any guard, so only Full access gets one (R195), as with the other drivers.
  const theirs = opts.permissions === 'dontAsk' ? servers : [];
  const given = [...theirs, ...(relay ? [relay.launch] : [])];
  const { model, effort, resume, persona, leads, words } = opts;
  const first = {
    leads,
    resumed: resume !== undefined,
    tools: relay?.builtin.tools ?? NO_TOOLS,
    ...(persona !== undefined && { persona }),
    ...(relay && { server: relay.builtin.name }),
  };
  return {
    process: await opts.spawn(opts.bin, ['acp', '--gemini-dir', profile], work, environment(tmp)),
    parts: {
      version: opts.server.version,
      open: resume === undefined ? sessionNew(2, work, given) : sessionResume(2, resume, work, given),
      effort,
      firstTurn: (request) => firstTurnText(first, words, request),
      target: (path) => realPath(opts.cwd, path),
      ...(model !== undefined && { model }),
      ...(resume !== undefined && { resume }),
      ...(relay && { builtin: relay.builtin }),
      secrets: [relay?.bridge.secret, opts.identity?.token].filter((secret) => secret !== undefined),
      unlogged: givenTo(theirs),
      ...(readOnly && { readOnly }),
    },
  };
};

/**
 * Answers at once; the CLI starts behind it, and whatever fails comes through `onEvent`. Only the modes Ask, Full access and
 * Plan run here. Plan is the read-only session of a helper or a reviewer: agy has no mode that stops a write inside its
 * working folder, so it works in an empty folder of its own and Faber answers every access to the project itself. `onClean`
 * is told once the process and all that was only for it are gone.
 */
export const startAntigravity = (opts: AgyOptions, servers: readonly ServerLaunch[], onEvent: EventSink, onClean: () => void = () => {}): Session => {
  const { timers = systemTimers } = opts;
  const late = lateSession(opts.identity, () => {
    onEvent({ type: 'unsent' });
    onEvent({ type: 'error', message: 'error.cli.interruptTimeout', fatal: true });
  });
  const undo = new Undo();
  const fail = (message: string, confirmed: boolean): void => {
    onEvent({ type: 'error', message, fatal: true });
    onEvent({ type: 'writerExit', confirmed });
  };
  const start = async (): Promise<void> => {
    let started: Started;
    try {
      started = await begin(opts, servers, undo, timers);
    } catch (error) {
      if (!(error instanceof Fail)) console.error('faber: Antigravity could not start:', error);
      await undo.run();
      onClean();
      late.giveUp();
      onEvent({ type: 'unsent' });
      return fail(error instanceof Fail ? error.key : STOPPED, true);
    }
    const { process: child, parts } = started;
    const sink = parts.secrets.reduce(redactSink, onEvent);
    const emit: EventSink = (event) => {
      // What the process could still read stays until it is known to be gone.
      if (event.type === 'writerExit' && event.confirmed) void undo.run().then(onClean);
      sink(event);
    };
    const driver = new AgyDriver({ ...parts, emit, clock: timers, owned: child.tree !== undefined });
    const send = run(child, driver, timers, (error, confirmed) => {
      console.error('faber: the Antigravity driver failed', error);
      parts.builtin?.relay.close();
      emit({ type: 'error', message: STOPPED, fatal: true });
      emit({ type: 'writerExit', confirmed });
    });
    late.attach(send, child.tree);
  };
  void start();
  return late.session;
};
