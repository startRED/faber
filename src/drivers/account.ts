// Asking a CLI about its own account. Faber never reads a CLI's sign-in: it runs the CLI's own commands, keeps the verdict and
// the quota, and drops everything else that was printed, unread.
import type { Cli, Finished, Launcher, Programs } from '../contract/ports.ts';
import type { EngineEvent, Signals } from '../contract/driver.ts';
import { markedEnv } from '../core/proc.ts';
import type { EnvChanges } from '../native/types.ts';
import { antigravityPlan, claudePlan, claudeSignals, claudeUsageWindows, isEmpty } from '../core/signals.ts';
import type { Clock } from '../lib/clock.ts';
import { field, isRecord } from '../lib/json.ts';
import type { ModelInfo } from '../shared/engine.ts';
import type { Vendor } from '../shared/model.ts';
import { claudeRulePath, childEnv, relocatedCredentials, relocatedSignIns, storeEditRules } from '../store/permissions.ts';
import { toolDeny } from './claude.ts';

/** What a status command may print before it is not one. */
const OUTPUT_LIMIT = 64 * 1024;

export interface Asking {
  readonly programs: Programs;
  readonly cli: Cli;
  /** A folder of Faber's own: a CLI reads the settings of the folder it starts in. */
  readonly cwd: string;
  readonly withinMs: number;
}
const QUIET = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC';
/**
 * What a reading of Claude Code's quota changes in its environment. With `QUIET` on, the CLI does not fetch its limits: it
 * answers from a copy another session left, or names no window, and the number on screen stays days old (issue 770). The
 * reading goes without it, and turns off by name the other traffic the variable stands for.
 */
const quotaEnv = (): EnvChanges => markedEnv(process.env[QUIET] === undefined ? {} : { changes: { [QUIET]: null, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1' } });
/** A short background run, or undefined when it did not start, was late or printed more than a status does. */
const run = async ({ programs, cli, cwd, withinMs }: Asking, args: readonly string[], env = markedEnv()): Promise<Finished | undefined> => {
  const ran = await programs
    .run({ file: cli.command, args: [...cli.prefix, ...args], cwd, env, withinMs, limit: OUTPUT_LIMIT, background: true })
    .catch(() => undefined);
  return ran === undefined || ran.cut ? undefined : ran;
};
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/**
 * What `claude auth status` says of the plan and how the sign-in is billed; the email and the organisation in it are dropped.
 * Null when it failed, was late, or is no status.
 */
export const claudeAccount = async (asking: Asking): Promise<Signals | null> => {
  const ran = await run(asking, ['auth', 'status']);
  if (!ran) return null;
  const text = textOf(ran.stdout);
  try {
    const said: unknown = JSON.parse(text);
    if (!isRecord(said) || typeof said.loggedIn !== 'boolean') return null;
  } catch {
    return null;
  }
  return claudePlan(text);
};

export type AccountStatus = 'signedIn' | 'signedOut' | 'unknown';
/** A window's name, how much of it is used (0 to 1), and its reset in Unix seconds. */
export type UsageWindow = readonly [window: string, used: number, resetsAt: number];

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
/** ASCII only, as the CLIs' own words are. */
const lower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const at = (value: unknown, ...path: readonly string[]): unknown => path.reduce<unknown>((v, name) => field(v, name), value);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isShare = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

// ---- Signed in or not ----

/** The verdict of `claude auth status` and `codex login status`. What the CLI says wins over the code it ended with. */
export const verdict = (vendor: 'claude' | 'codex', output: string, code: number | null): AccountStatus => {
  const lines = output.split('\n').map((line) => lower(line.trim()));
  const saidIn = vendor === 'claude' ? field(jsonOf(output), 'loggedIn') : lines.map((l) => (l.startsWith('not logged in') ? false : l.startsWith('logged in') ? true : undefined)).find((v) => v !== undefined);
  if (saidIn === true) return 'signedIn';
  if (saidIn === false) return 'signedOut';
  if (code === 0) return 'signedIn';
  return code === 1 && vendor === 'claude' ? 'signedOut' : 'unknown';
};
/** Asks the CLI itself; one that does not start or answer in time is `unknown`. Antigravity has no such command. */
export const accountStatus = async (vendor: Vendor, asking: Asking): Promise<AccountStatus> => {
  if (vendor !== 'claude' && vendor !== 'codex') return 'unknown';
  const ran = await run(asking, vendor === 'claude' ? ['auth', 'status'] : ['login', 'status']);
  if (!ran) return 'unknown';
  return verdict(vendor, vendor === 'claude' ? textOf(ran.stdout) : `${textOf(ran.stdout)}\n${textOf(ran.stderr)}`, ran.code);
};
/** The CLI's own sign-in, for a terminal the person sees. */
export const loginArgs = (vendor: Vendor): readonly string[] => ({ claude: ['auth', 'login'], codex: ['login'], gemini: ['acp', '--login'], local: [] })[vendor];

// ---- A talk with a CLI that answers line by line ----

export interface Talking extends Omit<Asking, 'programs'> {
  readonly launcher: Pick<Launcher, 'open'>;
  readonly clock: Clock;
}
/**
 * Starts the CLI, writes `first`, and hands each line to `heard`, which writes more or answers. Undefined when the CLI ended,
 * was late, or printed more than an account's answer. The process is gone when this settles.
 */
const talk = async <T>({ launcher, clock, cli, cwd, withinMs }: Talking, args: readonly string[], first: unknown, heard: (line: string, say: (message: unknown) => void) => T | 'more' | 'failed', env = markedEnv()): Promise<T | undefined> => {
  const opened = await launcher.open({ cli, args, cwd, env, belowNormal: true }).catch(() => undefined);
  if (!opened) return undefined;
  const { process } = opened;
  let cancel = (): void => {};
  try {
    return await new Promise<T | undefined>((resolve) => {
      let left = OUTPUT_LIMIT;
      let over = false;
      const end = (value?: T): void => {
        over = true;
        resolve(value);
      };
      const say = (message: unknown): void => void process.stdin.write(`${JSON.stringify(message)}\n`).catch(() => end());
      cancel = clock.after(withinMs, () => end());
      process.onExit(() => end());
      process.onLine((line) => {
        if (over) return;
        left -= Buffer.byteLength(line) + 1;
        if (left < 0) return end();
        const said = heard(line, say);
        if (said !== 'more') end(said === 'failed' ? undefined : said);
      });
      say(first);
    });
  } finally {
    cancel();
    await process.kill().catch(() => false);
  }
};

// ---- Claude Code ----

/** No hooks, settings files, servers or saved session: what the person set up for their own work has no part in a reading. */
const NOTHING_OF_THEIRS = ['--safe-mode', '--strict-mcp-config', '--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--no-session-persistence'];

/** `spent`: the CLI asked a model instead of answering by itself. `noWindows`: a clean answer that names no window. */
export type UsageRead = readonly UsageWindow[] | 'spent' | 'noWindows' | 'failed';

/** The quota windows by Claude Code's own `/usage`, which answers without a model and says so. `now` in Unix seconds. */
export const claudeUsage = async (asking: Asking, now: number, offset: number): Promise<UsageRead> => {
  const ran = await run(asking, ['-p', '/usage', '--output-format', 'json', ...NOTHING_OF_THEIRS], quotaEnv());
  return ran ? usageFrom(textOf(ran.stdout), ran.code, now, offset) : 'failed';
};
export const usageFrom = (out: string, code: number | null, now: number, offset: number): UsageRead => {
  const said = jsonOf(out);
  if (said === undefined) return 'failed';
  const counts = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map((name) => at(said, 'usage', name));
  const [turns, cost] = [field(said, 'num_turns'), field(said, 'total_cost_usd')];
  // Any sign of model work comes first: a damaged answer that shows it still ends the use of the command.
  if ([turns, ...counts].some((v) => isCount(v) && v > 0) || (typeof cost === 'number' && cost !== 0)) return 'spent';
  // A missing or mistyped number is no reading, never zero.
  if (![turns, ...counts].every(isCount) || typeof cost !== 'number') return 'failed';
  if (code !== 0 || field(said, 'is_error') !== false) return 'failed';
  const result = field(said, 'result');
  const text = typeof result === 'string' ? result : '';
  const windows = claudeUsageWindows(text, now, offset);
  if (windows.length > 0) return windows;
  // Only a sign-in the CLI says is on its subscription may be asked further.
  return text.split('\n').some((line) => line.trim() === 'You are currently using your subscription to power your Claude Code usage') ? 'noWindows' : 'failed';
};

/** Never reaches a model: the session only answers control requests. Kept word for word, as the arguments were proved with it. */
const LIMITS_INSTRUCTIONS =
  'Return one versioned project JSON envelope per turn. ' +
  'Request scoped reads, plan/amend, named proofs or decisions. ' +
  'Never execute tools or change source. ' +
  'The engine grants authority. ' +
  'The envelope is one bare JSON object, with no prose and no code fence, holding only the keys schema (2), task, attempt, base, contract (the digest string), lease, action, ping, requires, checks, quotes and note; any other key is refused. ' +
  'Ping is a string, never a number: Order, Found, Blocked, NeedEyes, DoneReady or Disagree; a complete action always has summary and next and carries DoneReady, and any other action leaves ping out unless it signals. ' +
  'The action is an object with exactly one key, one of read, plan, amend, patch, proof, decision or complete, whose value holds that action\'s fields; requires, checks and quotes are arrays of id strings from the brief, empty if unused. ' +
  'Finish the brief\'s check ids, keeping their states in a complete action. ' +
  'Use ids verbatim; do not restate requirements. ' +
  'Keep note at most 60 words and put assumptions and unconfirmed checks there. ' +
  'Cite engine receipt ids; a claim is not proof. ' +
  'Return DoneReady only with evidence, or Blocked with the missing input. ' +
  'Never offer to continue instead of finishing. ' +
  'Never spawn peers, enlarge grants, read credentials, install tools or open windows. ' +
  'Role restrictions remain binding; references grant no native authority.';
const paths: Parameters<typeof toolDeny>[0] = {
  relocatedCredentials: (read) => relocatedCredentials((name) => read(name) ?? null),
  relocatedSignIns: (read) => relocatedSignIns((name) => read(name) ?? null),
  claudeRulePath, storeEditRules, childEnv,
};
/** No tools, servers or settings, the sign-in folders denied, and money for one tiny turn should it ever ask a model. */
export const limitsArgs = (env: (name: string) => string | undefined): readonly string[] => {
  const settings = {
    disableAllHooks: true,
    env: {
      CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: '1', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8000', CLAUDE_CODE_MAX_RETRIES: '0',
      CLAUDE_CODE_NONSTREAMING_TIMEOUT_RETRIES: '0', DISABLE_COMPACT: '1', DISABLE_PROMPT_CACHING: '1',
    },
    permissions: { deny: toolDeny(paths, env) },
  };
  return [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--exclude-dynamic-system-prompt-sections', '--permission-prompt-tool', 'stdio', '--system-prompt', LIMITS_INSTRUCTIONS,
    '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--safe-mode', '--setting-sources', '',
    '--settings', JSON.stringify(settings), '--model', 'claude-haiku-5-5', '--effort', 'low', '--restricted',
    '--max-budget-usd', '0.005', '--max-turns', '1', '--permission-mode', 'dontAsk',
    '--disallowedTools', 'Bash,Write,Edit,NotebookEdit,Read,Glob,Grep,Agent,Task,WebSearch,WebFetch,Bash(git push *),Bash(git reset *),Bash(git update-ref *)',
    '--no-session-persistence',
  ];
};
const control = (id: string, request: object): object => ({ type: 'control_request', request_id: id, request });
/**
 * The windows by control requests alone: no message is sent, and one that looks like model work ends it. Empty when it failed;
 * `noWindows` when the CLI knows the request and has nothing new, so its usage command could only print an old copy.
 */
export const claudeLimits = async (talking: Talking): Promise<readonly EngineEvent[] | 'noWindows'> => {
  const [hello, usage] = ['limits-init', 'limits-usage'];
  let waiting = hello;
  const read = await talk<readonly EngineEvent[] | 'noWindows'>(talking, limitsArgs((name) => globalThis.process.env[name]), control(hello, { subtype: 'initialize' }), (line, say) => {
    const said = jsonOf(line);
    const type = field(said, 'type');
    if (typeof type !== 'string' || ['assistant', 'stream_event', 'result', 'control_request'].includes(type)) return 'failed';
    const answer = field(said, 'response');
    if (type !== 'control_response' || field(answer, 'request_id') !== waiting) return 'more';
    const inside = field(answer, 'response');
    if (field(answer, 'subtype') !== 'success' || !isRecord(inside)) return 'failed';
    if (waiting === usage) return usageEvents(inside, talking.clock.now()) ?? (nothingNew(inside) ? 'noWindows' : 'failed');
    waiting = usage;
    say(control(usage, { subtype: 'get_usage', skip_behaviors: true }));
    return 'more';
  }, quotaEnv());
  return read ?? [];
};
/** `2026-10-14T21:30:00Z` as Unix seconds; only whole, real UTC times. */
const utcSeconds = (text: unknown): number | null => {
  const parts = typeof text === 'string' ? /^(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+)(?:\..*)?(?:Z|\+00:00)$/.exec(text)?.slice(1).map(Number) : undefined;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = parts ?? [];
  if (year < 1970 || year > 9999 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  return new Date(ms).getUTCDate() === day ? ms / 1000 : null;
};
/** The CLI knew the request, asked no model and gave no window, or only an old copy. */
const nothingNew = (report: unknown): boolean =>
  field(report, 'rate_limits_available') === true && at(report, 'session', 'total_cost_usd') === 0 && (field(report, 'rate_limits') === null || Array.isArray(at(report, 'rate_limits', 'model_scoped')));
/** Older than this and the CLI answered from its own file: as long as the pause between two readings (`CLAUDE_GAP`). */
const COPY_AGE = 5 * 60;
/** `now` in Unix milliseconds. */
export const usageEvents = (report: unknown, now: number): readonly EngineEvent[] | null => {
  const models = at(report, 'session', 'model_usage');
  if (field(report, 'rate_limits_available') !== true || at(report, 'session', 'total_cost_usd') !== 0 || !isRecord(models) || Object.keys(models).length > 0) return null;
  const rates = field(report, 'rate_limits');
  // An answer from the CLI's own cache leaves this list out, and hearing it now does not make it new.
  if (!Array.isArray(field(rates, 'model_scoped'))) return null;
  // Later versions keep the list in it, and leave out `limits`. The time inside is the server's, so alone it proves nothing here.
  const asOf = utcSeconds(at(rates, 'seven_day_breakdown', 'as_of'));
  if (asOf !== null && now / 1000 - asOf > COPY_AGE && !Array.isArray(field(rates, 'limits'))) return null;
  const events: EngineEvent[] = [];
  for (const window of ['five_hour', 'seven_day']) {
    const row = field(rates, window);
    // A window with no reset is no reading, and must not hide the other one.
    if (!isRecord(row) || (row.resets_at ?? null) === null) continue;
    const resetsAt = utcSeconds(row.resets_at);
    const used = typeof row.utilization === 'number' ? row.utilization / 100 : undefined;
    if (resetsAt === null || !isShare(used)) return null;
    events.push({ type: 'quota', window, used, resetsAt });
  }
  if (events.length === 0) return null;
  const extra = at(rates, 'extra_usage', 'is_enabled');
  return typeof extra === 'boolean' ? [...events, { type: 'signals', signals: { paidFallback: extra } }] : events;
};

/** One that cost more than this (US$ at list price) did more than it was asked to, and is no reading. */
const PROBE_COST_LIMIT = 0.01;
export interface Probed {
  readonly windows: readonly UsageWindow[];
  /** What it said of extra usage, which counts whether or not the reading does. */
  readonly signals: Signals | null;
}
/**
 * The smallest real request there is, whose limit event carries both windows. It is a model turn, so the caller asks only
 * when it cannot be charged (`probeIsFree` in src/engine/quota_watch.ts).
 */
export const claudeProbe = async (asking: Asking): Promise<Probed> => {
  const ran = await run(asking, [
    '-p', 'ok', '--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--effort', 'low', '--max-turns', '1',
    '--max-budget-usd', '0.005', '--system-prompt', 'Reply ok.', '--disable-slash-commands', ...NOTHING_OF_THEIRS, '--tools', '',
  ]);
  return ran ? probeWindows(textOf(ran.stdout), ran.code) : { windows: [], signals: null };
};
export const probeWindows = (out: string, code: number | null): Probed => {
  const windows = new Map<string, UsageWindow>();
  let signals: Signals = {};
  let finished = false;
  for (const line of out.split('\n')) {
    const said = jsonOf(line);
    const type = field(said, 'type');
    if (type === 'rate_limit_event') {
      const { reach, overageActive, paidFallback } = claudeSignals(said);
      // A later event that leaves a field out keeps what an earlier one said.
      signals = { ...signals, ...(reach === undefined ? {} : { reach }), ...(overageActive === undefined ? {} : { overageActive }), ...(paidFallback === undefined ? {} : { paidFallback }) };
      for (const name of ['five_hour', 'seven_day']) {
        const window = at(said, 'rate_limit_info', 'unifiedWindows', name);
        const [used, resetsAt] = [field(window, 'utilization'), field(window, 'resetsAt')];
        if (isShare(used) && typeof resetsAt === 'number') windows.set(name, [name, used, resetsAt]);
      }
    } else if (type === 'result') {
      const cost = field(said, 'total_cost_usd');
      finished = field(said, 'is_error') === false && typeof cost === 'number' && cost >= 0 && cost < PROBE_COST_LIMIT;
    }
  }
  return { windows: code === 0 && finished ? [...windows.values()] : [], signals: isEmpty(signals) ? null : signals };
};

// ---- Antigravity ----

export interface AntigravityAccount {
  readonly status: AccountStatus;
  readonly plan?: Signals;
  readonly models?: readonly ModelInfo[];
}
/**
 * Asks its server for a session in `cwd` and reads the sign-in, the plan and the models from that one answer. No prompt is
 * sent, but the CLI lists the empty session under `cwd`, which is why that folder is Faber's own.
 */
export const antigravityAccount = async (talking: Talking, version: string): Promise<AntigravityAccount> => {
  const request = (id: number, method: string, params: object): object => ({ jsonrpc: '2.0', id, method, params });
  const hello = request(1, 'initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'faber', version } });
  const read = await talk<AntigravityAccount>(talking, ['acp'], hello, (line, say) => {
    const said = jsonOf(line);
    const [id, result] = [field(said, 'id'), field(said, 'result')];
    if (id === 1) {
      if (result === undefined) return 'failed';
      say(request(2, 'session/new', { cwd: talking.cwd, mcpServers: [] }));
    }
    if (id !== 2) return 'more';
    const session = field(result, 'sessionId');
    if (typeof session === 'string' && session !== '') {
      const models = antigravityModels(field(result, 'models'));
      return { status: 'signedIn', plan: antigravityPlan(result), ...(models ? { models } : {}) };
    }
    const why = at(said, 'error', 'message');
    return { status: at(said, 'error', 'code') === -32000 && typeof why === 'string' && lower(why).includes('authentication') ? 'signedOut' : 'unknown' };
  });
  return read ?? { status: 'unknown' };
};
const MODELS_MAX = 128;
const antigravityModels = (said: unknown): readonly ModelInfo[] | null => {
  const listed = field(said, 'availableModels');
  if (!Array.isArray(listed)) return null;
  const found = new Map<string, ModelInfo>();
  for (const model of listed.slice(0, MODELS_MAX)) {
    const [id, name] = [field(model, 'modelId'), field(model, 'name')];
    if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(id) || found.has(id)) continue;
    const label = Array.from(typeof name === 'string' ? name : id).filter((c) => !/\p{Cc}/u.test(c)).slice(0, MODELS_MAX).join('');
    found.set(id, { id, label, isDefault: field(said, 'currentModelId') === id });
  }
  return [...found.values()];
};

/** Older ones sent `/usage` to a model, and a new major version proves nothing: only 1.5.14 and later of the first. */
const hasLocalUsage = (version: string): boolean => {
  const [, minor = 0, patch = 0] = /^1\.(\d+)\.(\d+)$/.exec(version.trim())?.map(Number) ?? [];
  return minor > 5 || (minor === 5 && patch >= 14);
};
/** The live windows of its model groups by its own `/usage`; null when this version has none, or a model was asked. */
export const antigravityQuota = async (asking: Asking): Promise<readonly UsageWindow[] | null> => {
  const version = await run(asking, ['--version']);
  if (version?.code !== 0 || !hasLocalUsage(textOf(version.stdout))) return null;
  const ran = await run(asking, ['-p', '/usage', '--output-format', 'json', '--settings', '{"disableSlashCommands":false,"useG1Credits":false}']);
  return ran?.code === 0 ? antigravityWindows(textOf(ran.stdout)) : null;
};
const BUCKETS: Readonly<Record<string, string>> = {
  'gemini-5h/5h': 'five_hour_agy_gemini',
  'gemini-weekly/weekly': 'seven_day_agy_gemini',
  '3p-5h/5h': 'five_hour_agy_3p',
  '3p-weekly/weekly': 'seven_day_agy_3p',
  'gemini-argon-wtu-weekly/weekly': 'seven_day_agy_argon',
};
export const antigravityWindows = (out: string): readonly UsageWindow[] | null => {
  const said = jsonOf(out);
  const tokens = ['input_tokens', 'output_tokens', 'thinking_tokens', 'cache_read_tokens', 'total_tokens'].map((name) => at(said, 'usage', name));
  if (field(said, 'status') !== 'SUCCESS' || field(said, 'conversation_id') !== '' || field(said, 'num_turns') !== 0 || tokens.some((n) => n !== 0) || at(said, 'command', 'name') !== 'usage') return null;
  const groups = at(said, 'command', 'data', 'groups');
  if (!Array.isArray(groups)) return null;
  return groups.flatMap((group) => {
    const buckets = field(group, 'buckets');
    return (Array.isArray(buckets) ? buckets : []).flatMap((bucket: unknown): UsageWindow[] => {
      const key = `${String(field(bucket, 'id'))}/${String(field(bucket, 'window'))}`;
      const window = Object.hasOwn(BUCKETS, key) ? BUCKETS[key] : undefined;
      const [left, resetsAt, disabled] = [field(bucket, 'remaining_fraction'), utcSeconds(field(bucket, 'reset_time')), field(bucket, 'disabled')];
      if (window === undefined || (disabled !== undefined && disabled !== false) || !isShare(left) || resetsAt === null) return [];
      return [[window, 1 - left, resetsAt]];
    });
  });
};
