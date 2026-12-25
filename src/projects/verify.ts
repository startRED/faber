// Faber's built-in verifier: the project's own checks, run on the PC from the conversation, so an agent learns in seconds
// whether its change works, before any push.
//
// - The checks are the commands under "Proof commands" in AGENTS.md or CLAUDE.md, or a detected default, as the person
//   confirmed them (project/checks.ts).
// - Fast runs only the checks a change can affect (verify/select.ts): one whose files did not change is left out, and one that
//   passed on exactly the same content is not run again, whichever copy of the project ran it and across restarts. Full runs
//   every check.
// - Each check is a process with no shell and no window, in its own kill-on-close job, below normal priority. A new verify of
//   the same folder stops the running one. Its output streams to a log in `.faber/verify/`.
// - Idle costs nothing: no process, no timer, no watcher.
import { freeMemory, type Free, admission, cap } from './verify/admit.ts';
import { type Changed, installed, type Marks, moved, type Seen } from './verify/changes.ts';
import { type Journal, journal as journalIn, type Known } from './verify/journal.ts';
import { ledger as ledgerIn, memoryLedger, proofKey, type Ledger } from './verify/ledger.ts';
import { type Log, noLog, openLog } from './verify/log.ts';
import { limited, type RunJobs, SMALL } from './verify/clean.ts';
import { bad, DEADLINE, nothing, result, shaken } from './verify/outcome.ts';
import { inputKey, type Local, localVars, NO_LOCAL, onNode, plan, type Planned, resultVariable, rustChecks, toolchain, type Vars } from './verify/plan.ts';
import { check as runCheck, type Guard, GUARD_EVERY, type Ran, type Runner, type Spec } from './verify/run.ts';
import { type Manifest, reads, rustDependents, rustManifests } from './verify/select.ts';
import { pause, Stopped, until } from './verify/waiting.ts';
import type { Clock } from '../lib/clock.ts';
import type { Workers } from '../lib/workers.ts';
import { asText, field } from '../lib/json.ts';
import { trim } from '../lib/text.ts';
import type { VerifyCheck, VerifyLevel, VerifyOutcome } from '../shared/projects.ts';
import { join, parent } from '../store/permissions/path.ts';
import { stat } from 'node:fs/promises';
import { pathWithin } from './project/git.ts';

export { TOOL } from '../core/nudge.ts';
export { type Changed, changed, look, type Seen } from './verify/changes.ts';
export { failed, ok, text } from './verify/outcome.ts';
export { type Local, readLocal } from './verify/plan.ts';
export { type Guard, realRunner, type Runner, type Spec, type Started } from './verify/run.ts';
export { shorten } from './verify/shorten.ts';

// ----- The agent's tool -----

/** The tool as Codex knows it, and as Faber's MCP server lists it to Claude Code. */
export const NAME = 'verify';
/** The tool as Claude Code names it: `mcp__<server>__<tool>`. */
export const CLAUDE_NAME = 'mcp__faber__verify';

const DESCRIPTION =
  'Call only when the project card lists checks or checks were added since it was made. Runs this project\'s own checks (its "Proof commands": lint, type checks, tests, builds) and returns each failure with its file, line and the tool\'s suggested fix. You can call it with `fast` (the default: only the checks your changes can affect, skipping one that already passed on the same content) or `full` (every check). The whole output stays in the log it names.';
const schema = () => ({
  type: 'object',
  properties: { level: { type: 'string', enum: ['fast', 'full'], description: 'fast: what your changes affect; full: every check.' } },
  additionalProperties: false,
});
/** The tool as a Codex `dynamicTools` entry. */
export const codexTool = () => ({ type: 'function', name: NAME, description: DESCRIPTION, inputSchema: schema() });
/** The tool as Faber's MCP server lists it. */
export const mcpTool = () => ({ name: NAME, description: DESCRIPTION, inputSchema: schema() });

export const BAD_LEVEL = 'the level is fast or full';
/** The level the agent asked for: fast unless it says full; undefined for any other word (`BAD_LEVEL`). */
export function levelOf(input: unknown): VerifyLevel | undefined {
  const said = trim(asText(field(input, 'level')) ?? '');
  return said === '' ? 'fast' : said === 'fast' || said === 'full' ? said : undefined;
}

// ----- The verifier -----

/** What a run needs. */
export interface Request {
  /** Where the commands run: the conversation's copy, or the project folder. */
  readonly folder: string;
  readonly level: VerifyLevel;
  /** The project's checks, one command line each. */
  readonly commands: readonly string[];
  /** What installs the dependencies, run first when they are missing (`npm ci` in a copy without `node_modules`). */
  readonly setup?: readonly string[];
  readonly local?: Local;
  /** The changed files; none outside git, where fast runs every check. */
  readonly changed?: Changed | undefined;
  /** What tells the content of the folder's files apart; none: nobody looks whether they changed meanwhile. */
  readonly marks?: Marks | undefined;
  /** Looks again once the checks ended: a pass counts, and is remembered, only for content that stayed as it was. */
  readonly again?: () => Promise<Seen>;
  /** The person's project folder, which the journal files a copy's results under; none is `folder` itself. */
  readonly project?: string;
}

/** A verify that starts now. `request` is still being made (git is asked what changed): the run counts from this call, so a
 * stop or a newer verify that comes meanwhile stops it too, and no check of it ever starts. */
export interface Run {
  readonly folder: string;
  readonly owner: string;
  readonly level: VerifyLevel;
  request(): Promise<Request>;
}

export interface Verifier {
  /** Never rejects. A newer verify of the same folder stops this one, which then ends `reason.verify.stopped`. It ends only
   * once every process it started is known to be gone. */
  start(run: Run): Promise<VerifyOutcome>;
  /** Stops the verify of `folder` that `owner` started, if one runs: its processes end with their job. Another's run of the
   * same folder (two conversations of one project without a copy share it) goes on. True when one was stopped. */
  stop(folder: string, owner: string): boolean;
  /** Whether no verify runs anywhere. */
  idle(): boolean;
  /** Whether a verify of `folder` runs now. */
  busy(folder: string): boolean;
  /** Whether a check may write in or over `folder`: one runs there, or one ended without proof that it did. */
  activeIn(folder: string): boolean;
  unknownIn(folder: string): boolean;
  /** Whether a game is in front now, so a check nobody is waiting for does not even ask to start (standing goals). */
  gameInFront(): Promise<boolean>;
}

export interface VerifierOptions {
  readonly runner: Runner;
  readonly clock: Clock;
  readonly deadline?: number;
  /** Absent where the shell cannot tell. */
  readonly guard?: Guard;
  readonly journal?: Journal;
  /** Absent: passes are remembered only while Faber is open. */
  readonly ledger?: Ledger;
  /** The free memory a build is admitted against; none: one build at a time. */
  readonly free?: Free;
  /** A worker of a run's own, where its large outputs are scanned and read; none: here. It ends with the run, so a Stop ends
   * what it was at, and no other work of the engine waits behind it. */
  readonly worker?: () => Workers;
  /** Hears of an error that is Faber's own: the run then ends stopped, never passed. */
  failed?(error: unknown): void;
}

/** What the app gives the verifier: the journal file and beside it the folder of passes. */
export const onDisk = (file: string): Pick<VerifierOptions, 'journal' | 'ledger' | 'free'> => ({
  journal: journalIn(file),
  ledger: ledgerIn(join(parent(file) ?? '', 'passes')),
  free: freeMemory,
});

/** Passes remembered in memory: past it, all are forgotten. */
const MAX_REMEMBERED = 512;
/** Past it, every folder counts as one a check may still write in. */
export const UNKNOWN_FOLDER_LIMIT = 1024;
/** How many `cargo metadata` a fast verify asks, how long each may take and how much of its output is read. */
const METADATA = { most: 4, millis: 60_000, bytes: 16 * 1024 * 1024 };
const MB = 1024 * 1024;

/** Folders stored with another Windows spelling (case, a verbatim prefix) still overlap. */
const overlaps = (a: string, b: string): boolean => pathWithin(a, b) || pathWithin(b, a);
/** Whether a check's job held about as much memory as its cap allows, so a failure may be the cap's (Windows refuses the
 * allocations past it and says nothing else). */
const atCap = (peak: number | undefined, most: number | undefined): boolean => peak !== undefined && most !== undefined && peak + 64 * MB >= most;

/** One check still to run: the content it would pass on, and the proof that content makes. */
interface Todo {
  readonly check: Planned;
  readonly key?: string | undefined;
  readonly known: Known;
}
/** A check of the run, and how it ended once it did. */
interface Row {
  todo: Todo;
  out?: VerifyCheck;
}
/** A run under way: what every step of it needs. */
interface Turn {
  readonly request: Request;
  readonly project: string;
  readonly local: Local;
  readonly vars: Vars;
  readonly runner: Runner;
  readonly stop: AbortSignal;
  readonly jobs: RunJobs | undefined;
}

/** One per engine. It holds no process and no timer while idle. */
export function verifier(options: VerifierOptions): Verifier {
  const { clock, deadline = DEADLINE, guard, ledger = memoryLedger(MAX_REMEMBERED), journal = journalIn(), free = () => undefined } = options;
  const gate = admission(clock);
  const running = new Map<symbol, { folder: string; owner: string; stop: AbortController }>();
  /** Undefined after saturation: every folder stays blocked without an unbounded list. */
  let unknown: Set<string> | undefined = new Set();

  /** A guard that does not answer in time counts as no game, and a stop never waits for it. */
  const inFront = async (stop: AbortSignal = new AbortController().signal): Promise<boolean> => {
    if (!guard) return false;
    const done = new AbortController();
    const late = pause(clock, GUARD_EVERY, AbortSignal.any([stop, done.signal])).then(() => false);
    late.catch(() => {});
    try {
      return await until(Promise.race([Promise.resolve(guard()), late]), stop);
    } finally {
      done.abort();
    }
  };
  /** While a game is in front, no new check starts: the run waits, reading the guard now and then. */
  const gameOver = async (stop: AbortSignal): Promise<void> => {
    while (await inFront(stop)) await pause(clock, GUARD_EVERY, stop);
  };

  /** The ledger key of a check on `content`: its pass serves any copy of the project. */
  const proof = async ({ project, vars }: Turn, check: Planned, content: string): Promise<string> => {
    const { command, tokens } = check;
    const variables = Object.entries(process.env).flatMap(([name, value]) => (value !== undefined && resultVariable(name) ? [[name, value] as const] : []));
    const program = tokens[0] ?? '';
    const node = onNode(check) && program !== 'node' ? await toolchain('node', vars) : '';
    return proofKey({ content, command, toolchain: (await toolchain(program, vars)) + node, variables: [...variables, ['project', project]] });
  };
  const passedBefore = async (turn: Turn, check: Planned, key: string | undefined): Promise<boolean> =>
    key !== undefined && ledger.has(await proof(turn, check, key));

  const remember = async (turn: Turn, { check, key }: Todo): Promise<void> => {
    // A pass not recorded only costs a later run.
    if (key !== undefined) await ledger.record(await proof(turn, check, key)).catch(() => {});
  };
  /** A failure, full verify or not, takes back what passed on this content before. */
  const forget = async (turn: Turn, { check, key }: Todo): Promise<void> => {
    if (key !== undefined) await ledger.forget(await proof(turn, check, key)).catch((e: unknown) => options.failed?.(e));
  };

  /** The workspace graph of the package at `manifest`, when Cargo gives it in time. */
  const metadata = async ({ request, vars, runner, stop, jobs }: Turn, manifest: string): Promise<string | undefined> => {
    const args = ['metadata', '--format-version', '1', '--no-deps', '--manifest-path', manifest];
    const started = await runner.start({ program: 'cargo', args, cwd: request.folder, env: vars }, jobs, stop).catch(() => undefined);
    if (!started) return undefined;
    const done = new AbortController();
    const answer = async (): Promise<string | undefined> => {
      const chunks: Uint8Array[] = [];
      let left = METADATA.bytes;
      const drained = (async () => {
        for await (const chunk of started.stderr) void chunk;
      })().catch(() => {});
      for await (const chunk of started.stdout) {
        if (left > 0) chunks.push(chunk.subarray(0, left));
        left -= chunk.length;
      }
      await drained;
      return (await started.exit) === 0 ? Buffer.concat(chunks).toString() : undefined;
    };
    try {
      const late = pause(clock, METADATA.millis, AbortSignal.any([stop, done.signal])).then(() => undefined);
      late.catch(() => {});
      return await until(Promise.race([answer().catch(() => undefined), late]), stop);
    } finally {
      done.abort();
      started.stop();
    }
  };

  /** Clippy on the packages a change touches and on those that depend on them. */
  const rustOf = async (turn: Turn, changed: Changed): Promise<Planned[]> => {
    const { folder, commands } = turn.request;
    const touched = await rustManifests(folder, changed.files);
    // Asking Cargo starts a process too: never while a game is in front.
    if (touched.length > 0) await gameOver(turn.stop);
    const all = new Map<string, Manifest>(touched.map((m) => [m.path, m]));
    // ponytail: one `cargo metadata` per touched package, the first few; a change across more workspaces than that checks the
    // rest's dependents in full.
    for (const { path } of touched.slice(0, METADATA.most)) {
      const graph = await metadata(turn, path);
      if (graph !== undefined) for (const m of await rustDependents(folder, graph, touched)) all.set(m.path, m);
    }
    return rustChecks([...all.values()].sort((a, b) => (a.path < b.path ? -1 : 1)), commands);
  };

  /** What fast leaves out: a check that reads no changed file, and one that passed on this very content. */
  const settled = async (turn: Turn, check: Planned, key: string | undefined): Promise<'leftOut' | 'unchanged' | undefined> => {
    const { level, changed } = turn.request;
    if (level !== 'fast' || !changed) return undefined;
    if (!changed.files.some(([path]) => reads(check.watch, path))) return 'leftOut';
    return (await passedBefore(turn, check, key)) ? 'unchanged' : undefined;
  };
  const without = (command: string, verdict: 'leftOut' | 'unchanged'): VerifyCheck => ({ command, verdict, millis: 0 });

  const spec = ({ request, vars }: Turn, tokens: readonly string[], memory?: number): Spec => ({
    program: tokens[0] ?? '', args: tokens.slice(1), cwd: request.folder, env: vars, memory,
  });
  const run = (turn: Turn, what: Spec, log: Log): Promise<Ran> => runCheck(turn.runner, what, log, { deadline, clock, stop: turn.stop, guard: guard && (() => inFront(turn.stop)), jobs: turn.jobs });
  /** Large outputs are read in the worker. One it could not read still ended as it did. */
  const read = async ({ jobs, request: { folder }, stop }: Turn, command: string, ran: Ran): Promise<VerifyCheck> =>
    jobs && ran.output.length > SMALL
      ? until(jobs.run('checkResult', command, ran, folder).catch(() => result(command, { ...ran, output: 'Faber could not read the output of this check; the log has it.' }, folder)), stop)
      : result(command, ran, folder);

  /** The dependencies a fresh copy lacks come first; true when they were installed, or the check that did not. */
  const install = async (turn: Turn, todo: readonly Todo[], log: Log): Promise<VerifyCheck | boolean> => {
    const { folder, setup = [] } = turn.request;
    if (!todo.some(({ check }) => onNode(check)) || !setup.includes('npm ci')) return false;
    if (await installed(folder)) return false;
    await gameOver(turn.stop);
    await log.line('== npm ci (the dependencies were not installed in this folder) ==');
    const ran = await run(turn, spec(turn, ['npm', 'ci', '--no-audit', '--no-fund']), log);
    return ran.exit === 0 ? true : await read(turn, 'npm ci', ran);
  };

  /** The turn of a check: a Cargo build waits for its place, and nothing starts while a game is in front. */
  const admitted = async ({ stop }: Turn, { check, known }: Todo): Promise<() => void> => {
    for (;;) {
      await gameOver(stop);
      const release = check.heavy ? await gate.admit(known.peak, free, stop) : () => {};
      // Read again: a game may have started while the build waited.
      const game = await inFront(stop).catch((e: unknown) => {
        release();
        throw e;
      });
      if (!game) return release;
      release();
    }
  };

  /** Runs one check. One the journal knows as flaky (it passed and failed on the same content) that fails is run once more on
   * its own: passing then, it turns nothing red. Any other failure stands at once. */
  const attempt = async (turn: Turn, { check, key, known }: Todo, log: Log): Promise<VerifyCheck> => {
    const { command, tokens } = check;
    const memory = cap(known.peak, free());
    for (let retried = false; ; retried = true) {
      const ran = await run(turn, spec(turn, tokens, memory), log);
      await log.line(`== ${command}: exit ${ran.exit ?? 'none'} after ${ran.millis} ms ==`);
      const out = await read(turn, command, ran);
      const add = (note: string): void => void (out.summary = `${out.summary ?? ''}; ${note}`);
      const good = out.verdict === 'passed';
      const capped = !good && atCap(ran.peak, memory);
      if (capped)
        add(
          `it reached its memory cap of ${Math.floor((memory ?? 0) / MB)} MB, half again the most its past runs held or what was free, whichever was more, at least 1 GiB: it took far more memory than before; if it truly needs that much now, run it when more memory is free`,
        );
      if (ran.refused === undefined) {
        // A run stopped at its cap tells only the cap: kept, it would raise the next one past what the check ever really held.
        const peak = capped ? undefined : ran.peak;
        const flaky = await journal.add({
          project: turn.project, command, ok: good, millis: out.millis, at: clock.now(), ...(key !== undefined && { key }), ...(peak !== undefined && { peak }),
        });
        if (out.verdict === 'failed' && known.flaky && !retried) {
          await log.line(`== ${command}: known as flaky, so it runs once more on its own ==`);
          // The second run is a new start: it waits for a game that came while the first one worked.
          await gameOver(turn.stop);
          continue;
        }
        if (flaky && !good && !retried) add('flaky: it passed and failed before on the same content');
      }
      if (retried && good) add('flaky: it failed once, then passed when run again on its own');
      else if (retried && out.verdict === 'failed') add('it failed again when run on its own, so this failure is real');
      return out;
    }
  };

  const all = async (request: Request, runner: Runner, stop: AbortSignal, jobs: RunJobs | undefined): Promise<VerifyOutcome> => {
    const { folder, level, changed, commands, local = NO_LOCAL } = request;
    const began = clock.steady();
    const turn: Turn = { request, project: request.project ?? folder, local, vars: localVars(local), runner, stop, jobs };
    const { planned, refused } = await plan(commands, folder);
    if (planned.length === 0 && refused.length === 0) return nothing(level, 'reason.verify.noChecks');
    if (level === 'fast' && changed?.files.length === 0) return nothing(level, 'reason.verify.nothingChanged');
    if (level === 'fast' && changed) planned.push(...(await rustOf(turn, changed)));
    const results = refused;
    /** The folder as it was when the checks began to read it. */
    let seen: Seen = request;
    const keyOf = (check: Planned): string | undefined => seen.changed && inputKey(check, local, seen.changed);
    const rows: Row[] = [];
    for (const check of planned) {
      const todo = { check, key: keyOf(check), known: await journal.known(turn.project, check.command) };
      const verdict = await settled(turn, check, todo.key);
      rows.push({ todo, ...(verdict && { out: without(check.command, verdict) }) });
    }
    // Quick checks first, so the agent hears of a type error before a build ends. Among each, what failed last time first, then
    // the cheapest by the journal.
    const cost = ({ known }: Todo): number => known.cost ?? Number.MAX_VALUE;
    const open = rows.filter(({ out }) => !out).sort(({ todo: a }, { todo: b }) =>
      Number(a.check.heavy) - Number(b.check.heavy) || Number(b.known.failed) - Number(a.known.failed) || cost(a) - cost(b));
    stop.throwIfAborted();
    const { log, at } = open.length === 0 ? { log: noLog } : await openLog(folder, `${clock.now()}-${level}.log`);
    const one = async (row: Row): Promise<void> => {
      const { check, key } = row.todo;
      const release = await admitted(turn, row.todo);
      try {
        // Another copy may have passed the same check on the same content while this one waited for its turn.
        if (level === 'fast' && (await passedBefore(turn, check, key))) return void (row.out = without(check.command, 'unchanged'));
        await log.line(`== ${check.command} ==`);
        row.out = await attempt(turn, row.todo, log);
        if (row.out.verdict === 'failed') await forget(turn, row.todo);
      } finally {
        release();
      }
    };
    /** Looks again. Answers the checks that found nothing wrong and read a file that changed since the look before. */
    const lookAgain = async (): Promise<Row[]> => {
      if (!request.again) return [];
      const before = seen.marks;
      seen = await until(request.again().catch(() => ({})), stop);
      const paths = moved(before, seen.marks);
      return rows.filter(({ todo, out }) => out && !bad(out) && paths.some((path) => path === '*' || reads(todo.check.watch, path)));
    };
    const renew = (row: Row): void => void (row.todo = { ...row.todo, key: keyOf(row.todo.check) });
    try {
      const fresh = await install(turn, open.map(({ todo }) => todo), log);
      if (fresh === true) {
        // What a pass depends on is now what was installed.
        await lookAgain();
        rows.forEach(renew);
      } else if (fresh) results.push(fresh);
      for (const row of open) await one(row);
      // What changed while the checks ran is checked once more. When it changes again (somebody is still writing, or the check
      // itself writes what it reads), nothing was proved of what is there now.
      const again = open.length > 0 ? await lookAgain() : [];
      if (again.length > 0) {
        again.forEach(renew);
        for (const row of again) await one(row);
        for (const row of await lookAgain()) row.out = shaken(row.out as VerifyCheck);
      }
      for (const { todo, out } of rows) if (out?.verdict === 'passed' && keyOf(todo.check) === todo.key) await remember(turn, todo);
    } finally {
      await log.close();
    }
    results.push(...rows.flatMap(({ out }) => out ?? []));
    // The screen and the agent read the checks in the order the project declares them.
    const order = ({ command }: VerifyCheck): number => (commands.includes(command) ? commands.indexOf(command) : commands.length);
    results.sort((a, b) => order(a) - order(b));
    return { level, checks: results, millis: Math.floor(clock.steady() - began), ...(at !== undefined && { log: at }) };
  };

  const rememberUnknown = (folder: string): void => {
    if (unknown && unknown.size >= UNKNOWN_FOLDER_LIMIT && !unknown.has(folder)) unknown = undefined;
    else unknown?.add(folder);
  };

  const unknownIn = (folder: string): boolean => !unknown || [...unknown].some((other) => overlaps(other, folder));
  return {
    unknownIn,
    gameInFront: () => inFront(),
    idle: () => running.size === 0,
    busy: (folder) => [...running.values()].some((r) => r.folder === folder),
    activeIn: (folder) => [...running.values()].some((r) => overlaps(r.folder, folder)) || unknownIn(folder),
    stop(folder, owner) {
      const mine = [...running.values()].filter((r) => r.folder === folder && r.owner === owner);
      for (const { stop } of mine) stop.abort();
      return mine.length > 0;
    },
    async start({ folder, owner, level, request }) {
      const id = Symbol(folder);
      const stop = new AbortController();
      for (const older of running.values()) if (older.folder === folder) older.stop.abort();
      running.set(id, { folder, owner, stop });
      // Every launched process keeps the run active until its own end is confirmed.
      const ends: Promise<boolean>[] = [];
      const runner: Runner = {
        async start(...args) {
          const started = await options.runner.start(...args);
          if (started.confirmed) ends.push(started.confirmed.catch(() => false));
          return started;
        },
      };
      const pool = options.worker?.();
      let outcome: VerifyOutcome;
      try {
        outcome = await all(await until(request(), stop.signal), runner, stop.signal, pool && limited(pool, clock));
      } catch (e) {
        if (!stop.signal.aborted && !(e instanceof Stopped)) options.failed?.(e);
        outcome = nothing(level, 'reason.verify.stopped');
      } finally {
        await pool?.close();
      }
      // A failed confirmation never opens a restore just because its watcher ended.
      for (const gone of ends) if (!(await gone)) rememberUnknown(folder);
      running.delete(id);
      return outcome;
    },
  };
}
