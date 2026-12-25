// A local record of how Faber ended badly: `crashes.jsonl` in the data folder, one line for each crash and for each start that
// found the last run did not exit cleanly. It never leaves this computer. A standing goal of the dev Faber reads the installed
// one's (`since`, read only).
//
// A line has the time, Faber's version and build commit, and for a crash the thread, the first line of the message and where
// it came from. Never the environment or a stored conversation: the message is cut to its first line and 200 characters,
// ends before what it quotes (a piece of a file that would not parse) and before a path, and the home folder is written `~`
// in where it came from.
import { appendFileSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { codeOf, missing } from '../lib/files.ts';
import { asText, field } from '../lib/json.ts';
import { takeChars, trim, withoutLast } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import type { UncleanExit } from '../shared/projects.ts';
import { realPathNow } from './project/lease.ts';

export const CRASHES = 'crashes.jsonl';
/** About 500 lines of about 200 bytes; the oldest half goes at the cap. */
const CRASHES_MAX = 100_000;
/** Exists while a run of Faber is going. A clean exit removes it; finding it at start means the last run did not end by itself. */
const MARKER = 'running.marker';
const NOTICE = 'panic.notice';
const MESSAGE_MAX = 200;
/** The most of a crash file one look reads, from its end: the writer keeps the file near 100 KB, but another version's file or
 * a damaged one is not trusted to be small. */
const READ_MAX = 256 * 1024;
/** A line dated further ahead than this (a damaged clock or file) is not new: it would hide every real line after it. */
const AHEAD_MAX = 5 * 60 * 1000;

const tryNow = <T>(work: () => T): T | undefined => {
  try {
    return work();
  } catch {
    return undefined;
  }
};
const whole = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
const parsed = (line: string): unknown[] => tryNow(() => [JSON.parse(line) as unknown]) ?? [];

// ----- A crash's line -----

const slash = (c: string): boolean => c === '/' || c === '\\';
/**
 * `text` with the home folder written `~`, cut to `max` characters. Either slash matches either slash, the `\\?\` form of the
 * folder matches too, and with `caseBlind` so does any case. A home folder under 3 characters once its trailing slashes are cut
 * (`/`, `C:`) is left alone: it would turn every slash into `~`.
 */
export function clean(text: string, home: string, max: number, caseBlind = process.platform !== 'linux'): string {
  const plain = withoutLast(home.replace(/^\\\\\?\\/, ''), '/\\');
  const needles = Array.from(plain).length < 3 ? [] : [`\\\\?\\${plain}`, plain].map((n) => Array.from(n));
  const same = (a: string | undefined, b: string): boolean => a === b || (a !== undefined && ((slash(a) && slash(b)) || (caseBlind && a.toLowerCase() === b.toLowerCase())));
  const chars = Array.from(text);
  let out = '';
  for (let at = 0, written = 0; written < max && at < chars.length; written += 1) {
    const found = needles.find((n) => n.every((c, i) => same(chars[at + i], c)));
    out += found ? '~' : chars[at];
    at += found?.length ?? 1;
  }
  return out;
}

export interface CrashLine {
  readonly at: number;
  readonly kind: 'panic';
  readonly version: string;
  readonly commit: string;
  readonly thread: string;
  readonly message: string;
  readonly location: string;
}
export interface Crash {
  readonly at: number;
  readonly version: string;
  readonly commit: string;
  readonly thread: string;
  readonly message: string;
  /** `file:line:column`. */
  readonly location: string;
  readonly home: string;
}
/**
 * Where a message stops being Faber's own words: at the first quote of any kind, or at the word that has the first slash. A
 * path may have spaces, so nobody can tell where it ends, and nothing after its start is kept.
 */
const THEIRS = /["'`\u2018-\u201F\u00AB\u00BB]|(?<!\S)\S*[\\/]/;
/** Looked at before the cut, so a path is never cut in its first name, before the slash that tells what it is. */
const LOOKED_AT = 10 * MESSAGE_MAX;
const ownWords = (message: string): string => {
  const first = (message.split(/\r?\n/, 1)[0] ?? '').slice(0, LOOKED_AT);
  const theirs = first.search(THEIRS);
  return takeChars(theirs < 0 ? first : first.slice(0, theirs), MESSAGE_MAX);
};
/** The line of a crash. What a message quotes can be a few words of the person's text, and a path names their files. */
export function crashLine({ at, version, commit, thread, message, location, home }: Crash): CrashLine {
  return {
    at, kind: 'panic', version, commit, thread: clean(thread, home, 60),
    message: ownWords(message),
    location: clean(location.replaceAll('\\', '/'), home, 160),
  };
}

/** On the disk the names are in the order Rust always wrote them. */
const inOrder = (line: object): string => JSON.stringify(Object.fromEntries(Object.entries(line).sort(([a], [b]) => (a < b ? -1 : 1))));

/** Adds one line, and says whether it is on the disk. At the cap the oldest half goes and the newest lines stay. At once: the
 * process may be ending. */
function append(path: string, line: object): boolean {
  return tryNow(() => {
    if ((tryNow(() => statSync(path).size) ?? 0) >= CRASHES_MAX) {
      const old = readFileSync(path);
      const start = old.indexOf(10, Math.max(0, old.length - CRASHES_MAX / 2));
      writeFileSync(`${path}.part`, start < 0 ? '' : old.subarray(start + 1));
      renameSync(`${path}.part`, path);
    }
    appendFileSync(path, `${inOrder(line)}\n`);
    return true;
  }) ?? false;
}

/** Whether this process started a run: before that (or in a second launch, which ends before its setup) the marker on the disk
 * is the last run's or the first instance's, and a crash here must leave it. */
let started = false;
/** Writes a crash's line. When the crash ends the process the marker goes too, once the line is on the disk: the next start
 * would count the same crash a second time. */
export function recordCrash(dir: string, line: CrashLine, endsTheRun: boolean): void {
  if (!append(join(dir, CRASHES), line)) return;
  tryNow(() => writeFileSync(join(dir, NOTICE), String(line.at)));
  if (endsTheRun) endRun(dir);
}

/** What an error says without the path or the words it failed on: the system's errors name a file. */
const saidBy = (error: unknown): string => {
  const syscall = asText(field(error, 'syscall')) ?? asText((error as { syscall?: unknown } | null)?.syscall);
  if (syscall !== null) return `${codeOf(error) ?? 'error'}: ${syscall}`;
  return error instanceof Error ? `${error.name}: ${error.message}` : 'something that is not an error was thrown';
};
const placeOf = (error: unknown): string => {
  const frame = error instanceof Error ? /^ +at (?:.*\()?(?:file:\/\/\/?)?([^()\n]+:\d+:\d+)\)?$/m.exec(error.stack ?? '')?.[1] : undefined;
  return frame ?? '';
};
/** Makes every crash of this process leave a line in `dir`, then end, or live on, as it would have: where somebody handles an
 * error nobody caught (src/host/serve.ts) the run goes on, and its marker stays. Answers what takes the hook off. Throws for a
 * data folder behind a link: nothing is written through one. */
export function installHook(dir: string, version: string, commit: string): () => void {
  realPathNow(dir);
  const home = process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] ?? '';
  const hook = (error: unknown): void => {
    // Nothing may fail in here: a second error would hide the first.
    tryNow(() => recordCrash(dir, crashLine({ at: Date.now(), version, commit, thread: isMainThread ? 'main' : 'worker', message: saidBy(error), location: placeOf(error), home }), started && process.listenerCount('uncaughtException') === 0));
  };
  process.on('uncaughtExceptionMonitor', hook);
  // A promise nobody waited for comes as an exception too, unless somebody handles those apart. To listen for them where
  // nobody does would keep alive a process that was to end.
  const apart = process.listenerCount('unhandledRejection') > 0;
  if (apart) process.on('unhandledRejection', hook);
  return () => {
    process.off('uncaughtExceptionMonitor', hook);
    process.off('unhandledRejection', hook);
  };
}

// ----- Reading the record -----

/**
 * A character that shows nothing or reorders what is around it, and so can hide text from a person reading a brief that a
 * model reads whole: controls, format characters (soft hyphen, zero-width, direction marks and overrides, the invisible
 * operators, tag characters, variation selectors and the blank fillers), the line and paragraph separators, and private use.
 */
const HIDDEN =
  /[\p{Cc}\u{AD}\u{34F}\u{600}-\u{605}\u{61C}\u{6DD}\u{70F}\u{8E2}\u{115F}\u{1160}\u{180B}-\u{180E}\u{3164}\u{200B}-\u{200F}\u{2028}-\u{202E}\u{2060}-\u{206F}\u{FE00}-\u{FE0F}\u{FEFF}\u{FFA0}\u{FFF9}-\u{FFFB}\u{E000}-\u{F8FF}\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;

/** One line of a crash file: only the known fields, each cut and cleaned of hidden characters and backticks, since its text
 * goes into a brief as data. */
export interface Seen {
  readonly at: number;
  readonly kind: string;
  readonly version: string;
  readonly commit: string;
  readonly thread: string;
  readonly message: string;
  readonly location: string;
}
/** The whole lines at the end of the file. A missing file has none; one that cannot be read throws. */
async function lastLines(path: string): Promise<unknown[]> {
  const file = await open(path, 'r').catch((e: unknown) => {
    if (missing(e)) return null;
    throw e;
  });
  if (!file) return [];
  try {
    const stat = await file.stat();
    // Windows opens a folder too.
    if (!stat.isFile()) throw new Fail('error.store.read');
    const { size } = stat;
    const buffer = Buffer.alloc(Math.min(size, READ_MAX));
    let held = 0;
    for (let got = -1; got !== 0 && held < buffer.length; held += got) got = (await file.read(buffer, held, buffer.length - held, size - buffer.length + held)).bytesRead;
    const text = buffer.toString('utf8', 0, held);
    // From the end of a big file the first line is cut in two.
    return (size > READ_MAX ? text.slice(text.indexOf('\n') + 1 || text.length) : text).split('\n').flatMap(parsed);
  } finally {
    await file.close();
  }
}
/**
 * The lines of the crash file at `path` dated after `after` (Unix milliseconds), oldest first. Read only. A line that is not
 * whole JSON with a time is skipped, and so is one dated more than five minutes after `now`. A time, never a place in the file,
 * tells a line from an old one, so the file dropping its oldest half neither repeats lines nor loses new ones.
 */
export async function since(path: string, after: number, now: number): Promise<Seen[]> {
  const seen = (await lastLines(path)).flatMap((line): Seen[] => {
    const at = whole(field(line, 'at'));
    if (at === undefined || at <= after || at > now + AHEAD_MAX) return [];
    const said = (key: string, max: number): string => trim(takeChars((asText(field(line, key)) ?? '').replace(HIDDEN, ' ').replaceAll('`', "'"), max));
    return [{ at, kind: said('kind', 24), version: said('version', 64), commit: said('commit', 64), thread: said('thread', 60), message: said('message', MESSAGE_MAX), location: said('location', 160) }];
  });
  return seen.sort((a, b) => a.at - b.at);
}

// ----- How the last run ended -----

const unclean = new Map<string, UncleanExit>();
const startedIn = new Set<string>();

/** Whether the file has a crash since the last unclean exit, and not older than `from`. */
async function crashedSince(dir: string, from: number | undefined): Promise<boolean> {
  let crashed = false;
  for (const line of await lastLines(join(dir, CRASHES)).catch(() => [])) {
    const kind = field(line, 'kind');
    const at = whole(field(line, 'at'));
    if (kind === 'unclean-exit') crashed = false;
    else if (kind === 'panic' && (from === undefined || at === undefined || at >= from)) crashed = true;
  }
  return crashed;
}
/** What the marker says; undefined without one. One that is there but unreadable still counts. */
const markerIn = (dir: string): unknown => {
  const text = tryNow(() => readFileSync(join(dir, MARKER), 'utf8'));
  return text === undefined ? undefined : (parsed(text)[0] ?? null);
};
async function recordUnclean(dir: string, last: unknown, now: number): Promise<UncleanExit> {
  const from = whole(field(last, 'at'));
  const panic = await crashedSince(dir, from);
  const of = (key: string): string => takeChars(asText(field(last, key)) ?? 'unknown', 64);
  append(join(dir, CRASHES), { at: now, kind: 'unclean-exit', version: of('version'), commit: of('commit'), started: from ?? null });
  return { at: now, ...(from !== undefined && { started: from }), panic, panicOnly: false };
}

/**
 * Starts a run: when the last one left its marker, one `unclean-exit` line says so (with that run's version and build, which
 * differ after an update), then the marker is written again for this run. Says whether the last run ended badly.
 */
export async function startRun(dir: string, version: string, commit: string, now: number = Date.now()): Promise<boolean> {
  const last = markerIn(dir);
  const notice = tryNow(() => readFileSync(join(dir, NOTICE), 'utf8'));
  const at = notice !== undefined && /^\d{1,15}$/.test(notice) ? Number(notice) : undefined;
  if (at !== undefined) tryNow(() => rmSync(join(dir, NOTICE), { force: true }));
  if (last !== undefined) unclean.set(dir, await recordUnclean(dir, last, now));
  else if (at !== undefined) unclean.set(dir, { at, panic: true, panicOnly: true });
  else unclean.delete(dir);
  startedIn.add(dir);
  tryNow(() => writeFileSync(join(dir, MARKER), inOrder({ at: now, version, commit })));
  started = true;
  return last !== undefined;
}
/** Takes the notice of `dir` once. When no run started there in this process, a marker on the disk is taken now, so the notice
 * is shown once and not at the next start too. */
export async function takeUnclean(dir: string, now: number = Date.now()): Promise<UncleanExit | null> {
  const known = unclean.get(dir);
  if (known) {
    unclean.delete(dir);
    return known;
  }
  const last = startedIn.has(dir) ? undefined : markerIn(dir);
  if (last === undefined) return null;
  const found = await recordUnclean(dir, last, now);
  tryNow(() => rmSync(join(dir, MARKER), { force: true }));
  return found;
}
/** Ends a run the normal way (Quit, the end of the Windows session, or the close before an update installs): the next start
 * finds no marker. */
export function endRun(dir: string): void {
  unclean.delete(dir);
  startedIn.delete(dir);
  tryNow(() => rmSync(join(dir, MARKER), { force: true }));
}
