// Standing goals: things a project keeps true, such as "every check passes". A goal is the person's words and one of the
// project's confirmed checks; Faber runs the check now and then, and when it breaks twice it starts a conversation to fix it
// (src/engine/goals.ts).
//
// The goals live on the project's record and never in the project folder, where an agent writes. This file holds the data and
// the rules that need no clock or process: when a goal is due, what a failure is called, what a result means, the day's
// spending. Nothing here runs anything, and what changes a `Goals` changes the one it is given.
//
// A goal has one of two sources. A check goal runs one of the project's confirmed checks. A crash goal breaks when the
// installed Faber's crash file (../crash.ts) gets a line it has not seen; only Faber's own repository offers it (`faberRepo`),
// since that is the only project whose crashes that file records.
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { revision } from '../../lib/ids.ts';
import { field } from '../../lib/json.ts';
import { byCodePoint, lines, takeChars, trim, trimEnd, words as wordsOf } from '../../lib/text.ts';
import { DecodeError, parseJson } from '../../shared/codec/codec.ts';
import { encode, fromWire, toWire } from '../../shared/codec/json.ts';
import { goals as codec } from '../../shared/codec/projects.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import type { CrashWatch, Goal, Goals, GoalsAwayNote, GoalsDay, Handled, VerifyOutcome } from '../../shared/projects.ts';
import type { Seen } from '../crash.ts';

/** The project's key in its record. */
const KEY = 'goals';
/** What fixes may cost a project in a day, in US$ at API price. Checked before a start: a turn that is running is never cut. */
export const DAILY_CAP_USD = 2;
/** Conversations Faber starts for one project in a day. */
export const STARTS_PER_DAY = 2;
export const MAX_GOALS = 12;
const WORDS_MAX = 160;
/** A goal is first checked this long after Faber starts (seconds), and again every `EVERY`. */
export const FIRST_AFTER = 300;
export const EVERY = 6 * 3600;
/** A failure counts as broken when it fails again this long after the first time. */
export const RECHECK = 600;
/** Nothing from the person in the project for this long before a goal is checked. */
export const QUIET = 900;
/** Lines of the failing check the fixing conversation is given. */
export const BRIEF_LINES = 20;
/** Crash lines (the newest) the fixing conversation is given. */
export const BRIEF_CRASHES = 10;
/** How many crashes a goal remembers having handled. */
const HANDLED_MAX = 50;

// ----- The record -----

const newDay = (n = 0): GoalsDay => ({ n, usd: 0, started: 0, passed: 0, fixed: 0, reviewed: 0 });
export const noGoals = (): Goals => ({ auto: false, capSeen: false, items: [], day: newDay() });
/**
 * The project's goals: none for a project that never had any. Throws `error.store.corrupt` for a record that is there but
 * cannot be read (damaged, or written by a newer Faber), so a change never writes an empty list over it.
 */
export function readGoals(project: Project): Goals {
  const saved = field(project, KEY);
  if (saved === undefined) return noGoals();
  try {
    return fromWire(codec, saved);
  } catch (e) {
    if (e instanceof DecodeError || e instanceof TypeError) throw new Fail('error.store.corrupt');
    throw e;
  }
}
/** The project with these goals and every other field as it was; an empty record writes nothing. */
export function withGoals(project: Project, goals: Goals): Project {
  const { [KEY]: _old, ...rest } = project as Project & { [KEY]?: unknown };
  if (isDeepStrictEqual(toWire(codec, goals), toWire(codec, noGoals()))) return rest as Project;
  // Through its text: a field the project does not know is written as it was spelled, and money is `0.0` in the file.
  return { ...project, [KEY]: parseJson(encode(codec, goals)) } as Project;
}

/** The person's words, tidied: one line, never empty. */
function tidy(said: string): string {
  const words = takeChars(wordsOf(said.replace(/\p{Cc}/gu, '')).join(' '), WORDS_MAX);
  if (words === '') throw new Fail('reason.goal.words');
  return words;
}
function push(goals: Goals, goal: Pick<Goal, 'id' | 'words' | 'check' | 'crashes'>): void {
  if (goals.items.length >= MAX_GOALS) throw new Fail('reason.goal.many');
  goals.items.push({ ...goal, state: 'holding' });
}
/** Adds a goal. The check must be one the person confirmed for the project, word for word. */
export function add(goals: Goals, id: string, said: string, check: string, confirmed: readonly string[]): void {
  const words = tidy(said);
  if (!confirmed.includes(check)) throw new Fail('reason.goal.check');
  push(goals, { id, words, check });
}
/** Adds a crash goal: lines older than `now` (Unix milliseconds) are old. A project keeps one: two would start two fixes for
 * the same lines. */
export function addCrashes(goals: Goals, id: string, said: string, now: number): void {
  const words = tidy(said);
  if (goals.items.some((g) => g.crashes)) throw new Fail('reason.goal.crashesOne');
  push(goals, { id, words, check: '', crashes: { since: now } });
}
export const anyOn = (goals: Goals): boolean => goals.auto && goals.items.length > 0;

// ----- The day -----

/** What the day `today` (the PC's day number) holds so far. Only a later day starts over: a clock set back keeps the stored
 * day, so moving it never gives the cap back. */
export const spentOn = (goals: Goals, today: number): GoalsDay => (today > goals.day.n ? newDay(today) : goals.day);
/** The same, to be changed. */
export const dayOf = (goals: Goals, today: number): GoalsDay => (goals.day = spentOn(goals, today));
/** Whether the day's spending reached the cap: after that no turn Faber starts by itself and no conversation an agent starts
 * goes on in a fix. */
export const overCap = (goals: Goals, today: number, unpaid: number): boolean => spentOn(goals, today).usd + unpaid >= DAILY_CAP_USD;
/** Why no fix may start on `today`, or null. */
export const noRoom = (goals: Goals, today: number, unpaid: number): 'reason.goal.cap' | 'reason.goal.daily' | null =>
  overCap(goals, today, unpaid) ? 'reason.goal.cap' : spentOn(goals, today).started >= STARTS_PER_DAY ? 'reason.goal.daily' : null;

/** One calm line about what ran while the person was away. Nothing is said to have passed while a goal is broken or waits for them. */
export function morningSummary(goals: Goals, today: number): GoalsAwayNote | undefined {
  const day = spentOn(goals, today);
  const settled = !goals.items.some((g) => g.state === 'needsYou' || g.state === 'broke');
  if (settled && day.fixed > 0) return { key: 'away.summary.fixed', n: day.fixed };
  if (day.reviewed > 0) return { key: 'away.summary.reviewed', n: day.reviewed };
  return settled && day.passed > 0 && day.started === 0 && day.usd === 0 ? { key: 'away.summary.clean', n: day.passed } : undefined;
}

// ----- What a look means -----

/** When a goal is due, in Unix seconds: never before `FIRST_AFTER` after Faber started. A goal whose fix just ended (`fixed`)
 * is checked at once, to see whether it holds; one that failed once, also after a fix, is checked again after `RECHECK`. */
export function dueAt({ failed, lastRun }: Goal, started: number, fixed: boolean): number {
  const at = failed ? failed.at + RECHECK : fixed || lastRun === undefined ? 0 : lastRun + EVERY;
  return Math.max(at, started + FIRST_AFTER);
}
/** `wait`: the first failure, looked at again after `RECHECK`. `start`: it broke. `stay`: it needs the person already, and
 * nobody is told again. */
export type Next = 'holding' | 'wait' | 'start' | 'stay' | { readonly needsYou: string };
/**
 * What a look makes of the goal; `sig` is its failure's name, null for a pass. A failure counts after two runs `RECHECK` apart
 * that show the same one; a different one replaces the first and waits again. A goal that needs the person starts nothing while
 * it still fails. The failure a conversation was started for, seen again after that conversation ended, needs the person: the
 * fix is waiting for them, or Faber could not reproduce it.
 */
export function next({ state, woke, failed }: Goal, sig: string | null, now: number): Next {
  if (sig === null) return 'holding';
  if (state === 'needsYou') return 'stay';
  if (woke === sig) return { needsYou: 'reason.goal.fixTried' };
  return failed?.sig === sig && now - failed.at >= RECHECK ? 'start' : 'wait';
}

/** A failure: its name, and its first lines for the conversation's brief. */
export interface Failure {
  readonly sig: string;
  readonly shown: string;
}
/** The text without digits and spacing, hashed: a line number, a timing or a temporary path that changes between runs is
 * still the same failure. */
const nameOf = (shown: string): string => revision(shown.toLowerCase().replace(/#?[0-9]+/g, '#').replace(/\p{White_Space}+/gu, ' ')).slice(0, 16);
/** The failed checks' commands, summaries and short failures. Null when no check failed outright (one that could not start, or
 * was cut short, says nothing about the code). */
export function signature(outcome: VerifyOutcome): Failure | null {
  const text = outcome.checks.filter((c) => c.verdict === 'failed').map(({ command, summary, failures }) => `${command}\n${summary}\n${(failures ?? []).join('')}\n`).join('');
  const shown = lines(text).map(trimEnd).filter((l) => l !== '').slice(0, BRIEF_LINES).map((l) => takeChars(l, 300)).join('\n');
  return shown === '' ? null : { sig: nameOf(shown), shown };
}

/** What makes one crash the same as another: kind, thread, message and place; never the time, version or build. */
const crashText = (l: Seen): string => `${l.kind}|${l.thread}|${l.message}|${l.location}`;
/** What new crash lines are called, and the newest of them, oldest first, with how many were left out. Null when there is none. */
export function crashSignature(seen: readonly Seen[]): Failure | null {
  if (seen.length === 0) return null;
  const kinds = [...new Set(seen.map(crashText))].sort(byCodePoint);
  const text = seen.slice(-BRIEF_CRASHES).map((l) => `${l.kind} | version ${l.version} | build ${l.commit} | thread ${l.thread} | ${l.location} | ${l.message}`);
  if (seen.length > BRIEF_CRASHES) text.unshift(`(${seen.length - BRIEF_CRASHES} older new lines not shown)`);
  return { sig: nameOf(kinds.join('\n')), shown: text.join('\n') };
}

// ----- What a crash goal has seen -----

export const handledOf = (line: Seen): Handled => ({ sig: nameOf(crashText(line)), version: line.version, commit: line.commit });
/**
 * The new lines told apart. Only crashes can be fixed: every unclean exit has the same name and nothing to reproduce. A crash
 * already handled from the same build (or the same version) is no news, since that build cannot hold the fix; the same one from
 * another build means the fix did not work (`again`).
 */
export function sortCrashes(watch: CrashWatch, seen: readonly Seen[]): { fresh: Seen[]; again: Seen[] } {
  const [fresh, again]: [Seen[], Seen[]] = [[], []];
  for (const line of seen.filter((l) => l.kind === 'panic')) {
    const { sig } = handledOf(line);
    const same = (watch.fixed ?? []).filter((h) => h.sig === sig);
    if (same.length === 0) fresh.push(line);
    else if (!same.some((h) => h.commit === line.commit || h.version === line.version)) again.push(line);
  }
  return { fresh, again };
}
// shortcut: two lines written in the very same millisecond after a look, the first of them seen, lose the second; a clock set
// back hides lines until it catches up. Upgrade when a crash file carries a counter.
/** The lines up to `newest` are seen. The mark never goes past `now`: a line dated a little ahead must not hide the real ones
 * that come before it. */
export const sawUpTo = (watch: CrashWatch, newest: number, now: number): void => void (watch.since = Math.max(watch.since, Math.min(newest, now)));
/** Notes crashes as handled, keeping the newest. */
export function remember(watch: CrashWatch, handled: readonly Handled[]): void {
  const fixed = [...(watch.fixed ?? [])];
  for (const h of handled) if (!fixed.some((f) => isDeepStrictEqual({ ...f }, { ...h }))) fixed.push(h);
  if (fixed.length > 0) watch.fixed = fixed.slice(-HANDLED_MAX);
}
/** The fix could not be launched: the goal no longer points at it, and what it had seen of the crash file is as it was before,
 * since nobody was given those lines. */
export function undoStart(goal: Goal, before: Goal): void {
  delete goal.conversation;
  delete goal.woke;
  if (before.crashes) goal.crashes = structuredClone(before.crashes);
  else delete goal.crashes;
}

/** The start of a text file, at most `limit` bytes of it; nothing for one that cannot be read. */
async function head(file: string, limit: number): Promise<string | null> {
  const held = await open(file, 'r').catch(() => null);
  if (!held) return null;
  try {
    const { buffer, bytesRead } = await held.read(Buffer.alloc(limit), 0, limit, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } catch {
    return null;
  } finally {
    await held.close();
  }
}

/** The package `faber` with the engine's entry beside it: the repository since the move to TypeScript. */
async function typescriptLayout(folder: string): Promise<boolean> {
  const manifest = await head(join(folder, 'package.json'), 65_536);
  if (manifest === null || (await head(join(folder, 'src/host/main.ts'), 1)) === null) return false;
  try {
    return field(parseJson(manifest), 'name') === 'faber';
  } catch {
    return false;
  }
}

/** The crates `faber-engine` and `faber`: the repository before the move, which older checkouts still are. */
async function crateLayout(folder: string): Promise<boolean> {
  const named = async (file: string, name: string): Promise<boolean> => {
    const all = lines((await head(join(folder, file), 8192)) ?? '');
    const end = all.findIndex((l) => l.startsWith('[dependencies]'));
    return (end < 0 ? all : all.slice(0, end)).some((l) => trim(l).replaceAll(' ', '') === `name="${name}"`);
  };
  return (await named('engine/Cargo.toml', 'faber-engine')) && named('src-tauri/Cargo.toml', 'faber');
}

/**
 * Whether `folder` is Faber's own repository, in either of its layouts. A few small files read, nothing run. A copy of the
 * repository passes too, which is the point; a folder that only imitates the names gets a crash file of Faber's read for it,
 * scrubbed, and only because the person added the goal.
 */
export async function faberRepo(folder: string): Promise<boolean> {
  return (await typescriptLayout(folder)) || crateLayout(folder);
}
