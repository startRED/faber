// Done only with proof. A project agent that edited code and concludes done names, for each thing the person asked, the
// receipt that shows it: a command it ran, `verify`, or `look` for a page it opened, and every plan step with an executable
// `check` must have passed after the last source edit. Faber matches each against what the agent's tools really ran after
// its last edit to source, with no process or model call, and reads the edits themselves (`guard.ts`). A known check whose
// exit a pipe or a `;` hid is neither believed nor sent back: Faber runs it (`rerun`). Once a check of the finished work passed,
// a measurement made before the last edit or an inspection told in words is shown as not confirmed (`standsUnconfirmed`); a
// test that did not run again, a command that never passed and a failure are
// refused at most `MAX_ASKS` times per done claim with the failing command, exit code and error output; after that Faber
// does not accept done and downgrades the conclusion to `needs_you` with the proof diagnostics attached (hard gate, amends
// R571, chosen by Erick, 2026-11-30; the count is per done claim).
import { posix, win32 } from 'node:path';
import type { ConclusionSummary, Conversation, Message, Proof, ToolUse, VerifyChecks } from '../shared/model.ts';
import { isComplete, newBatchProof, recordIntegratedProof, recordPieceProof } from './batch.ts';
import { TOOL as BROWSER_TOOL } from './browser.ts';
import { freshPlan } from './conversation_state.ts';
import { TOOL_OUTPUT_CHARS } from '../contract/driver.ts';
import * as guard from './guard.ts';
import {
  command, commandScope, edited, isCheck, isSource, judged, nativePowershell, program, provenSegments, RAN, runsCheck,
  runsProvenCheck, segments, successfulSegments, TOOL,
} from './nudge.ts';
import { asciiLower, byCodePoint, charCount as count, isSpace, lines as textLines, nthAt, takeChars as take, trim, trimStart, words } from '../lib/text.ts';

/** How many repair attempts a request's done conclusion gets before Faber stops it as `needs_you` (never `done`). */
export const MAX_ASKS = 3;
/** Maximum characters of a failing command's output tail kept per check in a refusal. */
const FAILURE_SNIPPET_CHARS = 500;
/** How a refusal begins, so the engine counts them in the stored conclusion errors. */
export const REFUSED = 'Faber did not accept done';
/** The shortest command a proof may name inside its own words. */
const NAMED_CHARS = 6;
/** The longest requirement text kept in a label. */
const ASK_CHARS = 160;
/** How the id of a check Faber ran by itself begins (`Core::start_named_checks`). */
export const OWN_RUN = 'faber-check-';


const WINDOWS = process.platform === 'win32';

/**
 * Where the request under way starts: the person's last message that began a turn. A message sent while the reply ran
 * (`Message.joins`) adds to the request and Faber's own wakes belong to it, so neither starts a new one.
 */
export function start(c: Conversation): number | null {
  return startIn(c.messages);
}

export function startIn(messages: readonly Message[]): number | null {
  const at = messages.findLastIndex((m) => m.role === 'user' && !m.wake && !m.joins);
  return at < 0 ? null : at;
}

/** The replies of the request under way, after the message that started it. */
export function request(c: Conversation): Message[] {
  const at = start(c);
  return c.messages.slice(at === null ? 0 : at + 1);
}

/** The person's words for the request: the message that started it and everything they added while it ran. */
export function asked(c: Conversation): string {
  return askedIn(c.messages);
}

/** `asked` for the request that ended the given messages. */
export function askedIn(messages: readonly Message[]): string {
  return messages
    .slice(startIn(messages) ?? 0)
    .filter((m) => m.role === 'user' && !m.wake)
    .map((m) => m.text)
    .join('\n\n');
}

/**
 * How many refusals the done claim now under way has had, the reply under way included: each refusal is counted on its
 * reply (`Message.proofAsks`), so retries inside one reply count too. A done Faber accepted earlier in the request starts
 * the count again, so a long request with several claims gets `MAX_ASKS` for each.
 */
export function refusals(c: Conversation): number {
  const replies = request(c);
  const last = Math.max(replies.findLastIndex((m) => m.role === 'assistant'), 0);
  const from = replies.slice(0, last).findLastIndex((m) => m.wrapUp?.done === true) + 1;
  return replies.slice(from).reduce((sum, m) => sum + (m.proofAsks ?? 0), 0);
}

type Kind = 'verify' | 'check' | 'run' | 'look';

interface Receipt {
  kind: Kind;
  verifyLevel: 'full' | 'fast' | null;
  /** The whole command line, then each command of a chain (`cd app && npm test` also gives `npm test`). */
  commands: string[];
  /** What a headless browser run in this call shows (`headless`). */
  browser: Kind[];
}

const lookReceipt = (): Receipt => ({ kind: 'look', commands: [], verifyLevel: null, browser: [] });

const commandText = (text: string): string => words(text.replace(/[`"']/g, ' ')).join(' ');
const normal = (text: string): string => commandText(text).toLowerCase();

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;

/** The picture a call opened: Claude Code's and Antigravity's `Read`, Codex's `imageView`. */
export function picture(tool: ToolUse): string | null {
  const key = tool.name === 'Read' || tool.name === 'readFile' ? 'file_path' : tool.name === 'imageView' ? 'path' : null;
  const path = key === null ? undefined : field(tool.input, key);
  if (typeof path !== 'string') return null;
  const dot = path.lastIndexOf('.');
  return dot >= 0 && ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(asciiLower(path.slice(dot + 1))) ? path : null;
}

/**
 * The looks at the work as the last edit left it: each picture opened after that edit and made after it too, so one taken
 * before the change shows nothing (`ToolUse.made`).
 */
function pictures(after: readonly ToolUse[], editedAt: number | null): Receipt[] {
  return after
    .filter((t) => t.ok === true && !t.declined && picture(t) !== null)
    .filter((t) => editedAt !== null && t.made !== undefined && t.made >= editedAt)
    .map(lookReceipt);
}

function isLook(tool: ToolUse): boolean {
  const name = tool.name.toLowerCase();
  return tool.name === BROWSER_TOOL || name.includes('screenshot') || name.includes('browser');
}

/** The live CLI also emits one executable per line, exiting on each nonzero code before the next command. */
const EXIT_IF_FAILED = 'if ($lastexitcode -ne 0) { exit $lastexitcode }';

/**
 * One thing a script sets before its commands: a variable or a setting (`$k = "…"`, `[Console]::OutputEncoding = …`). It ends
 * before the commands start and leaves their exit alone; a block, a pipe, a function given another name or a way out of the
 * script (`$(exit 0)`) is not one.
 */
const NAMED = String.raw`\s*(?:\$(?!function:|alias:)[\w:]+|\[[\w.]+\]::\w+)\s*=`;
const SETUP = new RegExp(String.raw`^(?![^;\n]*\b(?:exit|return|break|continue|throw)\b)(?:${NAMED})+(?:'[^']*'|"(?:[^"\x60$]|\$(?!\())*"|\([^()$;\n|&{}'"\x60]*\)|\$(?!\()|[^;\n|&{}@#'"\x60=()$])*(?:;|\n)`, 'i');

/** A script without what it sets first. A folder it moves to stays: PowerShell goes on where it was when there is none. */
function afterSetup(script: string): string {
  let text = script.trimStart();
  for (let set = SETUP.exec(text); set; set = SETUP.exec(text)) text = text.slice(set[0].length).trimStart();
  return text;
}

function powershellCommands(script: string): string[][] | null {
  const all = textLines(afterSetup(script)).map(trim).filter((l) => l !== '');
  const first = all[0];
  if (first === undefined) return null;
  if (all.length === 1) return barePowershell(first);
  const runs: string[][] = [];
  for (let at = 0; ; ) {
    const call = barePowershell(all[at] as string);
    if (call?.length !== 1 || !nativeProcess(call[0] as string[])) return null;
    runs.push(...call);
    at++;
    if (asciiLower(all[at] ?? '') === EXIT_IF_FAILED) at++;
    else if (at < all.length) return null;
    if (at >= all.length) return runs;
  }
}

/**
 * A quoted expression can print a command without running it, and PowerShell's stop-parsing token can turn later commands
 * into arguments. Lines may contain one command or an `&&` chain, whose program is bare and whose quoted arguments are plain text.
 */
function barePowershell(script: string): string[][] | null {
  const bare = script.replace(/'[^'"`$\\]*'|"[^'"`$\\]*"/g, '\0');
  // Two quoted pieces side by side hold a quote of their own, and PowerShell reads curly quotes as quotes too.
  if (/['"`${}%@<>\u2018-\u201e]|(?:^|&)\s*\0|\0\0/.test(bare)) return null;
  const found = successfulSegments(script);
  const flow = ['exit', 'return', 'break', 'continue', '.'];
  return found?.every((run) => run[0] !== undefined && !flow.includes(asciiLower(run[0]))) ? found : null;
}

const SHELLS = ['cmd', 'pwsh', 'powershell', 'bash', 'sh', 'zsh', 'dash'];
const NATIVE = ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'git', 'cargo', 'rustfmt', 'python', 'python3', 'py', 'uv', 'go', 'dotnet', 'make', 'cmake', 'ctest', 'rg'];

/** Shell cmdlets can report success while returning a false value. A bare child process has an exit status. */
function nativeProcess(run: readonly string[]): boolean {
  const first = run[0];
  if (first === undefined) return false;
  const name = program(first);
  // `bash all.sh` ends as its script does; a line given to a shell may hide a failure inside it.
  if (SHELLS.includes(name)) return run.length > 1 && !(run[1] as string).startsWith('-') && !(run[1] as string).startsWith('/');
  const executable = asciiLower(first);
  return ['.exe', '.cmd', '.bat'].some((e) => executable.endsWith(e)) || runsCheck(run, 0) || NATIVE.includes(name);
}

/** The script a shell call ran, and whether it came inside the PowerShell launcher of a native receipt. */
function script(tool: ToolUse): { text: string; native: boolean } | null {
  const line = command(tool);
  if (line === null) return null;
  const inner = nativePowershell(tool);
  return inner === null ? { text: line, native: false } : { text: inner, native: true };
}

/** Only successful Verify reports have exclusively verifier-authored rows. Drop a possibly clipped last row. */
function verifyCommands(tool: ToolUse): string[] {
  if (tool.verify_checks) return [...tool.verify_checks.passed];
  let report = tool.output ?? '';
  if (count(report) >= TOOL_OUTPUT_CHARS) {
    const end = report.lastIndexOf('\n');
    report = end < 0 ? '' : report.slice(0, end);
  }
  const found: string[] = [];
  for (const line of textLines(report).slice(1)) {
    if (line.startsWith('The whole output')) break;
    if (line.startsWith('unchanged since it passed: ')) {
      found.push(line.slice('unchanged since it passed: '.length));
    } else if (line.startsWith('passed: ')) {
      const rest = line.slice('passed: '.length);
      const at = rest.lastIndexOf(' (');
      if (at >= 0 && rest.slice(at + 2).endsWith(' s)')) found.push(rest.slice(0, at));
    }
  }
  return found;
}

/** Declared checks run as whitespace-separated arguments. Keep argument and filename case intact. */
const verifyKey = (line: string): string => words(line).join(' ');

/**
 * The receipt of one call, when it ended well: Faber's verify that ran checks, a command that exited cleanly (a check
 * command counts as a check), or a page or screen opened.
 */
function receipt(tool: ToolUse): Receipt | null {
  if (tool.declined || tool.ok !== true) return null;
  if (judged(tool) === true) {
    const report = tool.output ?? '';
    const verifyLevel = (['full', 'fast'] as const).find((level) => report.startsWith(`${RAN}${level} checks`)) ?? null;
    // Faber's run of a check the agent named stands for that command in the agent's own shell, however it is cited.
    return { kind: ownRun(tool) ? 'check' : 'verify', commands: verifyCommands(tool), verifyLevel, browser: [] };
  }
  const line = command(tool);
  if (line === null) return isLook(tool) ? lookReceipt() : null;
  // Only what the clean exit covers counts (`provenSegments`): never a command before `||`, nor the first one after it.
  const shellScript = nativePowershell(tool);
  const nested = shellScript === null ? null : powershellCommands(shellScript);
  // Only the commands the clean exit proves: `npm test | tail` and `npm test; echo done` exit as their last command.
  const proven = provenSegments(line, tool.output ?? null);
  const check =
    shellScript !== null
      ? (nested?.some((run) => nativeProcess(run) && runsCheck(run, 0)) ?? false)
      : (proven?.some((w) => runsProvenCheck(w, 0)) ?? false);
  // The whole line names a proof only when its exit covers every command of it.
  const commands = successfulSegments(line) ? [commandText(line)] : [];
  // Each command of a chain, without its redirections (`npm test > out.txt 2>&1` reads as `npm test`).
  const plain = (w: string[]): string => commandScope(w, shellScript ?? line);
  commands.push(...(proven ?? []).map((w) => commandText(plain(w))));
  commands.push(...(nested ?? []).filter(nativeProcess).map((w) => commandText(plain(w))));
  // `TMPDIR=. bash all.sh` and `bash -lc 'bash all.sh'` are cited by the command they run.
  commands.push(...[...(proven ?? []), ...(nested ?? []).filter(nativeProcess)].flatMap((w) => unwrapped(w, 0)));
  // A clean exit says nothing about a browser run around an `||`: such a call shows no headless proof.
  const browser = line.includes('||') ? [] : headless(commandLines(line).join('\n'));
  return { kind: check ? 'check' : 'run', commands, verifyLevel: null, browser };
}

/** One recorded inspection or check that names the file it opened. The caller still checks file freshness. */
export interface FileReceipt {
  toolId: string;
  started: number;
  ended: number;
  kind: 'inspection' | 'check';
}

/** A path as `std::path` compares it: the drive in capitals, `.` and doubled separators gone, `..` kept. */
function parts(path: string): string {
  const slashed = WINDOWS ? path.replaceAll('\\', '/') : path;
  const drive = WINDOWS ? /^[A-Za-z]:/.exec(slashed)?.[0] : undefined;
  const rest = slashed.slice(drive?.length ?? 0);
  const rooted = rest.startsWith('/');
  const names = rest.split('/').filter((p, i) => p !== '' && (p !== '.' || (i === 0 && !drive)));
  return `${drive?.toUpperCase() ?? ''}${rooted ? '/' : ''}${names.join('/')}`;
}

function joined(root: string, path: string): string {
  const paths = WINDOWS ? win32 : posix;
  if (paths.isAbsolute(path) || (WINDOWS && /^[A-Za-z]:/.test(path))) return path;
  return root === '' || root.endsWith('/') || (WINDOWS && root.endsWith('\\')) ? root + path : `${root}/${path}`;
}

/** `Path::file_stem`. */
function fileStem(path: string): string | null {
  const name = parts(path).split('/').at(-1) ?? '';
  if (name === '' || name === '..') return null;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function fileReceipt(tool: ToolUse, root: string, path: string): FileReceipt | null {
  if (tool.declined || tool.interrupted || tool.ok !== true) return null;
  const { started, ended } = tool;
  if (started === undefined || ended === undefined || ended < started) return null;
  const namesFile = (word: string): boolean => {
    const found = parts(word.replaceAll('\\', '/'));
    return found === parts(path) || found === parts(joined(root, path));
  };
  const read = field(tool.input, 'file_path');
  const kind =
    (tool.name === 'Read' || tool.name === 'readFile') && typeof read === 'string' && namesFile(read) ? 'inspection' : ranOn(tool, namesFile);
  return kind === null ? null : { toolId: tool.id, started, ended, kind };
}

function ranOn(tool: ToolUse, namesFile: (word: string) => boolean): FileReceipt['kind'] | null {
  const checked = receipt(tool);
  for (const line of checked?.commands ?? []) {
    const found = successfulSegments(line);
    const args = found?.length === 1 ? (found[0] as string[]) : null;
    if (!args?.slice(1).some(namesFile)) continue;
    if (checked?.kind === 'verify' || runsProvenCheck(args, 0)) return 'check';
    const stem = args[0] === undefined ? null : fileStem(args[0]);
    if (stem !== null && (headless(line).includes('look') || stem === 'ffprobe' || stem === 'pdfinfo')) return 'inspection';
  }
  return null;
}

/** A failed check remains unsettled until a passing run covers the same check. */
export function hasUnsettledChecks(tools: readonly ToolUse[], root: string): boolean {
  return failingChecks(tools, root).length > 0;
}

/**
 * What a call says about the checks it ran: passed (true), failed, or nothing when it has no result yet or its exit does
 * not cover them (`npm test | tail` exits as `tail` does; `npm test; false` fails whatever the test did). Faber's own
 * record for a lead (`results.recordLine`) reads checks the same way.
 */
export function checkVerdict(tool: ToolUse): boolean | null {
  if (tool.declined) return null;
  const own = judged(tool);
  if (own !== null) return own;
  if (!isCheck(tool)) return null;
  const ok = tool.ok;
  if (ok === undefined) return null;
  // A line Faber cannot read still counts when it failed: a failure it cannot place keeps a done from passing.
  const inner = nativePowershell(tool);
  let covered: boolean;
  if (inner !== null) {
    // A script Faber reads runs one command per line and stops at the first failure, so its exit covers them all.
    covered = powershellCommands(inner)?.some((run) => runsCheck(run, 0)) ?? !ok;
  } else {
    const line = command(tool);
    const found = line === null ? null : provenSegments(line, ok ? (tool.output ?? null) : null);
    covered = found?.some((w) => runsCheck(w, 0)) ?? !ok;
  }
  return covered ? ok : null;
}

/**
 * Which checks a call ran, so a later run of the same check replaces its verdict and a different one does not: Faber's
 * verify, or each check command its exit covers, without its redirections and with the folder a `cd` before it moved to
 * (`cd api && npm test` and `cd web && npm test` are two checks; `cd` to the project's own folder changes nothing).
 */
function checkKeys(tool: ToolUse, root: string): string[] {
  const passed = judged(tool);
  if (passed !== null) {
    if (!passed) {
      // Failure details can include a child's output. Only a later full Verify settles this aggregate failure.
      return tool.verify_checks?.failed.length ? tool.verify_checks.failed.map(verifyKey) : ['verify'];
    }
    const keys = verifyCommands(tool).map(verifyKey);
    if (tool.output?.startsWith('Faber ran the full checks ')) keys.push('verify');
    return keys;
  }
  const line = command(tool);
  if (line === null) return [];
  const inner = nativePowershell(tool);
  const plain = (w: string[]): string => commandScope(w, inner ?? line);
  const folderOf = (path: string): string => path.replace(/(?<![/\\])[/\\]+$/, '');
  const home = folderOf(root);
  let keys: string[] = [];
  let folder = '';
  const move = (to: string | undefined): void => {
    const next = parts(folderOf((to ?? '').replace(/^['"]|['"]$/g, '')));
    folder = next === '.' || next === parts(home) ? '' : next;
  };
  const named = (check: string): string => (folder === '' ? check : `${check} in ${folder}`);
  if (inner !== null) {
    for (const run of powershellCommands(inner) ?? []) {
      if (run[0] === 'cd') move(run[1]);
      else if (runsCheck(run, 0)) keys.push(named(plain(run)));
    }
  } else {
    const covered = provenSegments(line, tool.ok === true ? (tool.output ?? null) : null) ?? [];
    for (const w of segments(line) ?? []) {
      if (w[0] === 'cd') move(w[1]);
      else if (covered.some((c) => sameList(c, w)) && runsCheck(w, 0)) keys.push(named(plain(w)));
    }
  }
  // Of a line Faber cannot read, the checks it seems to run: whatever stood around them, the same check settles them later.
  if (keys.length === 0) {
    folder = '';
    for (const run of (inner ?? line).split(/&&|[;|\n]/).map(words)) {
      if (['cd', 'sl', 'set-location', 'pushd', 'push-location'].includes(asciiLower(run[0] ?? ''))) move(run.at(-1));
      else if (runsCheck(run, 0)) keys.push(named(run.join(' ')));
    }
  }
  return keys.length ? keys : [trim(line)];
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((w, i) => w === b[i]);

/** Unsettled failures since the last edit. A passing Verify settles only the commands its report covers. */
function failingChecks(after: readonly ToolUse[], root: string): string[][] {
  let failures: string[][] = [];
  for (const tool of after) {
    const passed = checkVerdict(tool);
    if (passed === null) continue;
    const keys = checkKeys(tool, root);
    if (passed) {
      failures = failures.map((f) => f.filter((k) => !keys.includes(k))).filter((f) => f.length > 0);
    } else {
      failures = failures.filter((f) => !sameList(f, keys));
      failures.push(keys);
    }
  }
  return failures;
}

/** Latest result of each command in this reply. Use the full receipts before the screen trims them. */
export function replyChecks(message: Message): [string, boolean][] {
  const calls = (message.tools ?? [])
    .filter((tool) => !tool.interrupted && tool.parent === undefined)
    .flatMap((tool) => {
      const passed = checkVerdict(tool);
      return passed === null ? [] : [{ tool, passed }];
    })
    .sort((a, b) => (a.tool.ended ?? -1) - (b.tool.ended ?? -1));
  const latest = new Map<string, boolean>();
  for (const { tool, passed } of calls) {
    if (tool.verify_checks) {
      for (const line of tool.verify_checks.passed) latest.set(verifyKey(line), true);
      for (const line of tool.verify_checks.failed) latest.set(verifyKey(line), false);
      continue;
    }
    // A chain's failing exit does not identify which command failed or which later commands ran.
    const ran = script(tool);
    if (ran && (segments(ran.text) ?? []).filter((w) => w[0] !== undefined && w[0] !== 'cd').length > 1) {
      if (!passed) {
        latest.set(trim(ran.text), false);
        continue;
      }
      latest.delete(trim(ran.text));
    }
    for (const key of checkKeys(tool, '')) if (key !== 'verify') latest.set(key, passed);
  }
  return [...latest].sort((a, b) => byCodePoint(a[0], b[0]));
}

const replyTools = (c: Conversation): ToolUse[] =>
  request(c)
    .filter((m) => m.role === 'assistant')
    .flatMap((m) => m.tools ?? []);

/**
 * Every check the request under way ran, oldest first, with how it ended: each check command a call's exit covers, by the
 * name a later run of the same check has (`checkKeys`). Faber's own reading of the tool record, never the agent's words: a
 * lesson may cite one of these as checked by a machine. The aggregate `verify` names no command, so it is left out.
 */
export function checkRuns(c: Conversation, root: string): [string, boolean][] {
  return replyTools(c).flatMap((tool) => {
    const passed = checkVerdict(tool);
    if (passed === null) return [];
    return checkKeys(tool, root)
      .filter((key) => key !== 'verify')
      .map((key): [string, boolean] => [key, passed]);
  });
}

/** The command inside what sets its environment or starts a shell for it; none when nothing wraps it. */
function unwrapped(run: readonly string[], depth: number): string[] {
  const at = run.findIndex((w) => !/^\w+=/.test(w));
  if (at < 0 || depth > 2) return [];
  const inner = run.slice(at);
  const flag = SHELLS.includes(program(inner[0] ?? '')) ? ['-c', '-lc'].indexOf(inner[1] ?? '') + 1 : 0;
  // An escaped `;` is a word of the command before it.
  if (flag > 0 && inner[2]?.includes('\\')) return [];
  if (flag > 0) return (provenSegments(inner[2] ?? '') ?? []).flatMap((w) => [commandText(w.join(' ')), ...unwrapped(w, depth + 1)]);
  return at > 0 ? [commandText(inner.join(' '))] : [];
}

const trimTicks = (s: string): string => s.replace(/^`+|(?<!`)`+$/g, '');

/** Remove the optional prose prefix without folding case-sensitive command arguments. */
function namedCommand(text: string): string {
  const bare = trim(trimTicks(trim(text)));
  for (const prefix of ['run:', 'ran ', 'run ']) {
    if (asciiLower(bare.slice(0, prefix.length)) === prefix) return trimTicks(trim(bare.slice(prefix.length)));
  }
  return bare;
}

/** A citation can put a command in prose or parentheses. Its first and last words must still be whole. */
function citesCommand(citation: string, line: string): boolean {
  if (citation === line) return true;
  if (Buffer.byteLength(line) < NAMED_CHARS) return false;
  for (let at = citation.indexOf(line); at >= 0; at = citation.indexOf(line, at + line.length)) {
    const before = citation.slice(0, at);
    const after = citation.slice(at + line.length);
    const enclosed = (before.endsWith('(') && after.startsWith(')')) || (before.endsWith('[') && after.startsWith(']'));
    const left = before === '' || isSpace(before.slice(-1));
    if (enclosed || (left && (after === '' || /^[,:.]?(?:\s|$)/.test(after)))) return true;
  }
  return false;
}

const WORD_EDGE = /^[^\p{Alphabetic}\p{N}]+|(?<![^\p{Alphabetic}\p{N}])[^\p{Alphabetic}\p{N}]+$/gu;
const LOOKS = ['look', 'looked', 'screenshot', 'screenshots', 'picture', 'pictures'];
const CHECKED = ['checks', 'checked', 'verified'];

/**
 * Whether a proof the agent named matches a receipt: `verify` or `check` any passing check or headless scripted walk,
 * `look` or `screenshot` any page opened or headless picture, and a command the agent ran: the proof names the command
 * (`npm test (node test.js) exit 0`; at least `NAMED_CHARS`, so a bare `npm` proves no `npm test`) or the proof is the
 * complete command. A proof told in words is held to each kind it names. A command that only carries another as text
 * (`echo npm test`) proves nothing.
 */
function matches(proof: string, receipts: readonly Receipt[]): boolean {
  const lowered = normal(proof);
  const prefix = ['run:', 'ran ', 'run '].find((p) => lowered.startsWith(p));
  const p = trim(prefix ? lowered.slice(prefix.length) : lowered);
  if (Buffer.byteLength(p) < 3) return false;
  const level = p.startsWith('verify ') ? p.slice(7).split(/[^\p{Alphabetic}\p{N}_]/u)[0] : undefined;
  if (level === 'full' || level === 'fast') return receipts.some((r) => r.verifyLevel === level);
  // Words split at spaces only, so a command such as `npm run check:payments` names no kind.
  const said = words(p).map((w) => w.replace(WORD_EDGE, ''));
  const first = said[0] ?? '';
  // A bare `check` or `verify` names a kind only first: later it is usually a script's name (`npm run check`).
  const wantsLook = said.some((w) => LOOKS.includes(w));
  const wantsCheck = first === 'verify' || first === 'check' || said.some((w) => CHECKED.includes(w));
  const of = (kind: Kind): boolean =>
    receipts.some((r) => r.kind === kind || (kind === 'check' && r.kind === 'verify') || r.browser.includes(kind));
  // A proof that names a kind, first or in words ("phone screenshot with the menu open", "scripted checks of the
  // sorting"), needs a receipt of each kind it names after the last edit, even beside a command it names.
  if (wantsLook || wantsCheck) return (!wantsLook || of('look')) && (!wantsCheck || of('check'));
  const bare = namedCommand(proof);
  const named = commandText(bare);
  return (
    receipts.some((r) => r.kind === 'verify' && r.commands.some((c) => sameList(words(c), words(bare)))) ||
    receipts.filter((r) => r.kind === 'run' || r.kind === 'check').some((r) => r.commands.some((c) => citesCommand(named, c)))
  );
}

/** Programs a headless run may start: Chromium browsers, by file name with or without `.exe`. */
const BROWSERS = ['chrome', 'msedge', 'brave', 'chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome-headless-shell'];

/**
 * What a shell call's headless browser runs show: frontend-proof teaches them when the session has no browser tool. A
 * picture (`--screenshot`, or `playwright screenshot`) is a look and a scripted walk read back with `--dump-dom` a check.
 * Only a command whose program is a browser, or a variable holding one (`"$C" --headless`), counts, so
 * `echo chrome --headless --screenshot` shows nothing. A variable could hold another program: this reads what ran, it does
 * not catch an agent set on deceiving it.
 */
function headless(text: string): Kind[] {
  const out: Kind[] = [];
  for (const raw of text.split(/[\n;|&]/)) {
    const piece = trim(raw).toLowerCase();
    if (piece.startsWith('npx playwright screenshot') || piece.startsWith('playwright screenshot')) {
      out.push('look');
      continue;
    }
    // The first word, or the whole quoted path when it is quoted: `echo '/usr/bin/chrome --headless'` runs echo.
    const quote = piece[0] === '"' || piece[0] === "'" ? piece[0] : null;
    const first = (quote ? piece.slice(1).split(quote)[0] : words(piece)[0]) ?? '';
    const name = first.split(/[/\\]/).at(-1) ?? '';
    const browser = first.startsWith('$') || first.startsWith('%') || BROWSERS.includes(name.replace(/(?<!\.exe)(\.exe)+$/, ''));
    // The flags may sit in a variable (`"$B" $F --screenshot=p.png`); only a browser reads the two below.
    if (!browser || !(piece.includes(' --headless') || piece.includes(' $'))) continue;
    if (piece.includes(' --screenshot')) out.push('look');
    if (piece.includes(' --dump-dom')) out.push('check');
  }
  return out;
}

const trimQuotes = (s: string): string => s.replace(/^["']+|(?<!["'])["']+$/g, '');

/** The lines of a shell call that are commands, without the bodies of its heredocs (`<<'EOF'` … `EOF`). */
function commandLines(text: string): string[] {
  const out: string[] = [];
  let end: string | null = null;
  for (const line of textLines(text)) {
    if (end !== null) {
      if (trim(line) === end) end = null;
      continue;
    }
    out.push(line);
    const at = line.indexOf('<<');
    end = at < 0 ? null : words(trimQuotes(trim(line.slice(at + 2).replace(/^-+/, ''))))[0] || null;
  }
  return out;
}

const IN_NAME = /^[A-Za-z0-9_]$/;
const PLAIN = /^[\p{Alphabetic}\p{N}._-]+$/u;

/**
 * A path whose variable the same command set to plain text (`T=/f/tmp && cat > $T/x.rs`), with that text in its place. Null
 * when that is not certain, and then the write counts as an edit. Certain is one shape: the command opens with the
 * assignment, as a statement of its own, of a plain path, and from there on only reads the variable.
 */
function withVariable(path: string, all: string, powershell: boolean): string | null {
  const inName = (c: string): boolean => IN_NAME.test(c);
  // PowerShell reads a name in any case.
  const cased = (text: string): string => (powershell ? asciiLower(text) : text);
  if (!path.startsWith('$')) return null;
  let name = path.slice(1);
  let rest: string;
  if (name.startsWith('{')) {
    const close = name.indexOf('}');
    if (close < 0) return null;
    rest = name.slice(close + 1);
    name = name.slice(1, close);
  } else {
    const found = /[^A-Za-z0-9_]/.exec(name);
    const at = found ? found.index : name.length;
    rest = name.slice(at);
    name = name.slice(0, at);
  }
  if (!/^[A-Za-z0-9_]+$/.test(name)) return null;
  name = cased(name);
  let text = trimStart(all);
  if (powershell) {
    if (!text.startsWith('$')) return null;
    text = text.slice(1);
  } else if (text.startsWith('export ')) {
    text = text.slice(7);
  }
  if (cased(text.slice(0, name.length)) !== name) return null;
  text = text.slice(name.length);
  if (powershell) {
    text = trimStart(text);
    if (!text.startsWith('=')) return null;
    text = trimStart(text.slice(1));
  } else {
    if (!text.startsWith('=')) return null;
    text = text.slice(1);
  }
  const head = text[0];
  if (head === undefined) return null;
  let value: string;
  let after: string;
  if (head === '"' || head === "'") {
    const close = text.indexOf(head, 1);
    if (close < 0) return null;
    value = text.slice(1, close);
    after = text.slice(close + 1);
  } else {
    if (powershell) return null;
    const found = /[\p{White_Space};\\]/u.exec(text);
    if (!found) return null;
    value = text.slice(0, found.index);
    after = text.slice(found.index);
  }
  after = cased(trimStart(after));
  if (!after.startsWith(';') && !after.startsWith('&&')) return null;
  // A parameter of the same name holds another value inside its function.
  if (powershell && (after.includes('function') || after.includes('param'))) return null;
  for (let at = after.indexOf(name); at >= 0; at = after.indexOf(name, at + name.length)) {
    let before = after.slice(0, at);
    let next = after.slice(at + name.length);
    if (inName(before.slice(-1)) || inName(next.slice(0, 1))) continue;
    if (before.endsWith('{')) before = before.slice(0, -1);
    if (!before.endsWith('$')) return null;
    before = before.slice(0, -1);
    // Quoted or escaped, `$T` is the text itself. PowerShell also sets a variable by `$t = …`, `$t, $u = …` or `$t in …`.
    if (next.startsWith('}')) next = next.slice(1);
    const sets = (n: string): boolean => {
      const s = n.replace(/^[) ]+/, '');
      return /^[=+*/%?,]/.test(s) || (s.startsWith('-') && !/^\p{Alphabetic}/u.test(s.slice(1)));
    };
    const read = (n: string): boolean => n === '' || (/^[;|)-]/.test(n) && !sets(n));
    if (/['\\`]$/.test(before) || (powershell && !/^[/\\"]/.test(next) && !read(trimStart(next)))) return null;
  }
  const whole = `${value}${rest}`.replaceAll('\\', '/');
  const [first = '', ...others] = whole.split('/');
  const drive = /^[A-Za-z]:$/.test(first);
  const plain = (part: string): boolean => !part.endsWith('.') && PLAIN.test(part);
  // PowerShell reads a leading slash from the drive it is on, which may be the project's.
  return (drive || (first === '' && !powershell) || plain(first)) && others.every(plain) ? whole : null;
}

/**
 * Source files a shell command wrote in the project: the target of `>` or `>>` (`cat > form.js <<'EOF'`), of `tee`,
 * `sed -i`, `cp` or `mv`. Agents edit this way too, and an edit Faber does not see would skip the proof. A scratch file
 * outside the project (`/tmp/x.js`, or `$T/x.js` after `T=/tmp`) is not an edit.
 */
export function written(tool: ToolUse, root: string): string[] {
  const ran = script(tool);
  if (!ran) return [];
  return writtenBy(commandLines(ran.text).join('\n'), tool.name === 'PowerShell' || ran.native, root);
}

const cleanWord = (w: string): string => w.replace(/^["';)(]+|(?<!["';)(])["';)(]+$/g, '');
const SEPARATORS = ['&&', ';', '|', '||'];
const VALUED = ['-encoding', '-erroraction', '-warningaction', '-path', '-literalpath', '-filepath', '-destination', '-newname', '-itemtype', '-value', '-filter', '-include', '-exclude', '-width'];
const PATHS = ['-Path', '-LiteralPath'];

/** Adds what one command of the line writes. */
function recordRun(run: readonly string[], powershell: boolean, out: string[]): void {
  const first = run[0];
  if (first === undefined) return;
  const args = run.slice(1).filter((w) => !w.startsWith('-'));
  const named = (flags: readonly string[]): string | undefined => {
    for (let i = 0; i + 1 < run.length; i++) {
      if (flags.some((flag) => asciiLower(flag) === asciiLower(run[i] as string))) return run[i + 1];
    }
    return undefined;
  };
  const positional = (index: number): string | undefined => {
    let seen = 0;
    for (let i = 1; i < run.length; i++) {
      const arg = run[i] as string;
      if (VALUED.includes(asciiLower(arg))) i++;
      else if (!arg.startsWith('-') && seen++ === index) return arg;
    }
    return undefined;
  };
  const push = (word: string | undefined): void => {
    if (word !== undefined) out.push(cleanWord(word));
  };
  switch (program(cleanWord(first))) {
    case 'tee':
      args.forEach(push);
      break;
    case 'sed':
      if (run.some((w) => w.startsWith('-i'))) push(run.at(-1));
      break;
    case 'cp':
    case 'mv':
    case 'copy':
    case 'move':
    case 'copy-item':
    case 'move-item':
      if (powershell) push(named(['-Destination']) ?? positional(named(PATHS) === undefined ? 1 : 0));
      else push(args.at(-1));
      break;
    case 'set-content':
    case 'sc':
    case 'add-content':
    case 'ac':
    case 'new-item':
    case 'ni':
    case 'clear-content':
    case 'clc':
    case 'remove-item':
    case 'ri':
    case 'rm':
    case 'del':
    case 'erase':
      if (powershell) push(named(PATHS) ?? positional(0));
      break;
    case 'out-file':
    case 'tee-object':
      if (powershell) push(named(['-FilePath', '-LiteralPath']) ?? positional(0));
      break;
    case 'rename-item':
      if (powershell) {
        const path = named(PATHS);
        push(path ?? positional(0));
        push(named(['-NewName']) ?? positional(path === undefined ? 1 : 0));
      }
      break;
  }
}

/** The words of each command, splitting only where a separator stands alone. */
function looseRuns(all: readonly string[]): string[][] {
  const runs: string[][] = [[]];
  for (const w of all) {
    if (SEPARATORS.includes(w)) runs.push([]);
    else runs.at(-1)?.push(w);
  }
  return runs;
}

/** `written` for a command already without the bodies of its heredocs. */
function writtenBy(text: string, powershell: boolean, root: string): string[] {
  const all = text.replaceAll('\n', ' ; ');
  const said = words(all);
  const out: string[] = [];
  said.forEach((w, i) => {
    if (w === '>' || w === '>>') {
      const next = said[i + 1];
      if (next !== undefined) out.push(cleanWord(next));
    } else if (w.startsWith('>') && !w.startsWith('>&')) {
      out.push(cleanWord(w.replace(/^>+/, '')));
    }
  });
  const whole = powershell ? segments(text) : null;
  if (whole) {
    for (const run of whole) recordRun(run, powershell, out);
  } else if (powershell) {
    for (const run of looseRuns(said)) recordRun(run, powershell, out);
  } else {
    for (const line of textLines(text)) {
      // Read whole when it can be: `sed -i s/a/b/ a.js; node a.js` writes a.js, its `;` glued to the name.
      for (const run of segments(line) ?? looseRuns(words(line))) recordRun(run, powershell, out);
    }
  }
  return out.filter((path) => {
    const p = withVariable(path, all, powershell) ?? path;
    return isProduct(p) && inside(p, root);
  });
}

/** A path as this PC's programs read it: Git Bash writes `C:/w` as `/c/w`. */
export function drivePath(path: string): string {
  const p = path.replaceAll('\\', '/');
  return WINDOWS && /^\/[A-Za-z]\//.test(p) ? `${p[1]}:${p.slice(2)}` : p;
}

/** Whether a path a command wrote is the project's: relative, or under its folder. */
function inside(path: string, root: string): boolean {
  const home = root.replaceAll('\\', '/').replace(/(?<!\/)\/+$/, '').toLowerCase();
  let p = path.replaceAll('\\', '/').toLowerCase();
  if (home[1] === ':' && p.startsWith('/') && p[2] === '/') p = `${p[1]}:${p.slice(2)}`;
  const absolute = p.startsWith('/') || p[1] === ':';
  return !absolute || (home !== '' && p.startsWith(`${home}/`));
}

/**
 * Source the person gets. A script in `.faber/verify/`, where Faber's skills keep what proves the work, is not: writing one
 * changes nothing a check already proved.
 */
function isProduct(path: string): boolean {
  const whole = `/${path.replaceAll('\\', '/')}`;
  return isSource(path) && !(whole.includes('/.faber/verify/') && !whole.includes('/../'));
}

/**
 * A call that changed source: an edit step that did not fail, or a shell call that writes a source file, failed or not (a
 * shell line can write its file and then fail on a later command).
 */
function editsSource(tool: ToolUse, root: string, scratch: ReadonlySet<string> = NONE): boolean {
  const stays = (path: string): boolean => !scratch.has(nameOf(path, root)) && (inside(path, root) || !TEMPORARY.test(path));
  return (
    !tool.declined &&
    ((tool.ok !== false && edited(tool).some((path) => isProduct(path) && stays(path))) ||
      written(tool, root).some(stays) ||
      guard.deletedByCommand(tool).some(stays))
  );
}

const NONE: ReadonlySet<string> = new Set();
/** A script kept in the PC's temporary folder, or in the one the CLI gives for that, is no work of the person's. */
const TEMPORARY = /(?:^|[\\/])(?:te?mp|scratchpad)[\\/]/i;
const nameOf = (path: string, root: string): string => guard.norm(guard.short(path, root));

/**
 * The files the request made and took away again, by their name in the project: a try-out the agent cleaned up is neither its
 * last edit nor a lost test. A file first seen by an edit was there before, and one written again after it went is back.
 */
function scratchOf(tools: readonly ToolUse[], root: string): ReadonlySet<string> {
  const made = new Map<string, 'there' | 'made' | 'gone'>();
  const see = (path: string, isNew: boolean): void => {
    const name = nameOf(path, root);
    const before = made.get(name);
    if (before === undefined) made.set(name, isNew ? 'made' : 'there');
    else if (before === 'gone') made.set(name, 'made');
  };
  for (const tool of tools) {
    if (tool.declined || tool.ok === false) continue;
    for (const path of edited(tool)) see(path, madeNew(tool, path));
    // A shell line does not say whether its file was there before, so what it writes is never a try-out.
    for (const path of written(tool, root)) see(path, false);
    for (const path of [...guard.removedByCommand(tool), ...guard.removedByChange(tool)]) {
      const name = nameOf(path, root);
      made.set(name, ['made', 'gone'].includes(made.get(name) ?? '') ? 'gone' : 'there');
    }
  }
  return new Set([...made].filter(([, state]) => state === 'gone').map(([name]) => name));
}

/**
 * What a shell call that edits ran after its last write (`cp new.js form.js && npm test` gives `npm test`), as a call of its
 * own: a check before the write (`npm test && cp broken.js a.js`) proves nothing about the written file.
 */
function afterWrite(tool: ToolUse, root: string): ToolUse | null {
  const ran = script(tool);
  if (!ran || (ran.native && !powershellCommands(ran.text))) return null;
  const text = commandLines(ran.text).join('\n');
  const shell = ran.native || tool.name === 'PowerShell';
  const targets = writtenBy(text, shell, root);
  const named: [number, string][] = [];
  for (const target of targets) {
    if (target === '') continue;
    for (let at = text.indexOf(target); at >= 0; at = text.indexOf(target, at + target.length)) named.push([at, target]);
  }
  named.sort((a, b) => a[0] - b[0] || byCodePoint(a[1], b[1]));
  // The last write, never a later mention: cut before a mention (`cat > a.py … ; python a.py`), every write is still there.
  const last = named.findLast(([at]) => !sameList(writtenBy(text.slice(0, at).replace(/(?<!["'])["']+$/, ''), shell, root), targets));
  if (!last) return null;
  const skip = /^[\p{White_Space}&;|'"]+/u;
  let rest = text.slice(last[0] + last[1].length).replace(skip, '');
  // A heredoc marker (`<<'EOF'`) is the write itself; its body is already gone (`commandLines`).
  if (rest.startsWith('<<')) {
    const marker = rest.slice(2).replace(/^[- ]+/, '');
    const found = /[\p{White_Space};&]/u.exec(marker);
    rest = found ? marker.slice(found.index).replace(skip, '') : '';
  }
  // This is a receipt projection, not a new invocation. Preserve the same restrictions on inner scripts.
  return trim(rest) === '' ? null : { ...tool, input: ran.native ? `pwsh -Command '${rest}'` : { command: rest } };
}

/** When a file was last changed, in Unix milliseconds, or null when it cannot be read. */
export type Modified = (file: string) => number | null;

/**
 * The time a finished call left on disk, in Unix milliseconds (`ToolUse.made`): when the picture it opened was made, or for a
 * shell call that wrote source, when those files last changed, as it may have gone on to picture them. Null when a file
 * cannot be read, and then the call counts as writing until it ended.
 */
export function made(tool: ToolUse, root: string, modified: Modified): number | null {
  // By the name a shell of this PC gives it (`/c/w/a.js` is `C:/w/a.js`).
  const changed = (path: string): number | null => modified((WINDOWS ? win32 : posix).resolve(root, drivePath(path)));
  const opened = picture(tool);
  if (opened !== null) return changed(opened);
  const ran = script(tool);
  if (!ran) return null;
  const all = commandLines(ran.text).join('\n');
  const paths = written(tool, root);
  if (paths.length === 0) return null;
  const times: number[] = [];
  for (const path of paths) {
    const p = setOnce(path, all) ?? path;
    if (!isProduct(p) || !inside(p, root)) continue;
    const time = changed(p);
    if (time === null) return null;
    times.push(time);
  }
  if (tool.started !== undefined) times.push(tool.started);
  return times.length ? Math.max(...times) : null;
}

/**
 * A path whose opening variable the command sets exactly once, to plain text, with that text in its place. Only to date a
 * write: what counts as an edit asks for more (`withVariable`).
 */
function setOnce(path: string, all: string): string | null {
  if (!path.startsWith('$')) return null;
  const rest = path.slice(1);
  const found = /[^A-Za-z0-9_]/.exec(rest);
  const at = found ? found.index : rest.length;
  const set = `${rest.slice(0, at)}=`;
  const values = all.split(/[ ;\n]/).filter((w) => w.startsWith(set));
  if (values.length !== 1) return null;
  const value = trimQuotes((values[0] as string).slice(set.length));
  return value !== '' && !/[$`"']/.test(value) ? `${value}${rest.slice(at)}` : null;
}

/**
 * Whether the call is Faber's own run of the checks a conclusion named. It proves those commands and never the project's
 * whole list, so the done gate still runs that.
 */
const ownRun = (tool: ToolUse): boolean => tool.name === TOOL && tool.id.startsWith(OWN_RUN);

/** Where a shell stands, as its `cd`s say. Null once a line leaves it unknown. */
interface Stands {
  now: string | null;
  before: string | null;
}

function goes(shell: Stands, to: string | undefined): void {
  let next: string | null = null;
  if (to === '-') {
    next = shell.before;
  } else if (to !== undefined && to !== '' && !/^[~-]/.test(to) && !/[$%`*]/.test(to)) {
    const there = place(to);
    const whole = there.startsWith('/') || there[1] === ':' ? there : shell.now === null ? null : `${shell.now}/${there}`;
    next = whole === null ? null : place(whole);
  }
  shell.before = shell.now;
  shell.now = next;
}

/** A folder's path with one spelling: `/f/w/../w/` and `F:\w` are the same place. */
function place(path: string): string {
  const p = path.replaceAll('\\', '/');
  const spelled = WINDOWS && /^\/[A-Za-z]$/.test(p) ? `${p[1]}:` : drivePath(p);
  const all: string[] = [];
  for (const part of spelled.split('/')) {
    if (part === '.' || (part === '' && all.length)) continue;
    const last = all.at(-1);
    if (part === '..' && last !== undefined && last !== '' && last !== '..') all.pop();
    else all.push(part);
  }
  const whole = all.join('/');
  return WINDOWS ? whole.toLowerCase() : whole;
}

const BUILDERS = ['mvn', 'mvnw', 'gradle', 'gradlew'];
const GOALS = ['test', 'check', 'verify', 'build', 'compile', 'test-compile', 'package', 'clean'];

/**
 * A known check Faber may run again by itself: plain words, no shell around it, and nothing that changes files, waits for
 * changes or publishes.
 */
function repeatable(run: readonly string[]): boolean {
  const first = run[0];
  if (first === undefined) return false;
  const shell = ['time', 'exec', 'env', ...SHELLS];
  if (first.includes('=') || shell.includes(program(first)) || !runsCheck(run, 0)) return false;
  const args = run.map((w) => w.toLowerCase());
  // `--watch=false` asks for one run; `-update`, `--updateSnapshot` and `--test-update-snapshots` rewrite expected files.
  const changes = (w: string): boolean =>
    w.startsWith('-') &&
    !w.endsWith('=false') &&
    (w === '-u' || w === '-w' || ['--fix', '--write', '--watch'].some((flag) => w.startsWith(flag)) || w.includes('update'));
  // These two run any goal by name, a deployment included.
  const goals = args.findIndex((w) => BUILDERS.includes(program(w)));
  return (
    !run.some((w) => w === '' || /\p{White_Space}/u.test(w)) &&
    !args.some(changes) &&
    (goals < 0 || args.slice(goals + 1).every((w) => w.startsWith('-') || GOALS.includes(w)))
  );
}

const MOVES = ['cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location', 'popd', 'pop-location'];

/**
 * The known checks the request's own shell calls ran in the project's folder, however the call hid their exit
 * (`node --test | tail -5`, `npm test; git status`): the commands Faber may run again to read it. A shell may keep its folder
 * from one message to the next, so the whole conversation says where the request found it. Codex's shell calls carry no
 * folder, so none of theirs is taken.
 */
function ranInProject(c: Conversation, root: string): string[] {
  const at = place(root);
  const home: Stands = { now: at, before: at };
  // One CLI's shell keeps its folder between calls and another's starts in the project's: a check counts where both agree.
  let kept: Stands = { ...home };
  const out: string[] = [];
  const begin = start(c);
  const from = begin === null ? 0 : begin + 1;
  for (const [index, message] of c.messages.entries()) {
    if (message.role !== 'assistant') continue;
    for (const tool of message.tools ?? []) {
      if ((tool.name !== 'Bash' && tool.name !== 'PowerShell') || tool.declined) continue;
      const text = command(tool);
      if (text === null) continue;
      const elsewhere = ['cwd', 'workdir'].some((key) => {
        const dir = field(tool.input, key);
        return typeof dir === 'string' && place(dir) !== home.now;
      });
      const fresh: Stands = { ...home };
      // A subagent's shell is its own: it starts where the agent's stands and never moves it.
      const agents: Stands | null = tool.parent === undefined ? null : { ...kept };
      let strayed = kept.now !== home.now;
      for (const full of commandLines(text)) {
        // As far as this reader follows the line (`npm test | tail & node "$(…)"`): the longest start of it that ends at a
        // separator and reads whole. The rest still says where the shell went.
        const ends = [...full.matchAll(/[;&|]/g)].map((m) => m.index);
        ends.push(full.length);
        let cutAt = 0;
        let runs: string[][] = [];
        for (let i = ends.length - 1; i >= 0; i--) {
          const read = segments(full.slice(0, ends[i]));
          if (read) {
            cutAt = ends[i] as number;
            runs = read;
            break;
          }
        }
        const line = full.slice(0, cutAt);
        const rest = full
          .slice(cutAt)
          .split(/[;&|]/)
          .map((piece) => words(piece).map(trimQuotes));
        const every = [...runs.map((run) => ({ run, known: true })), ...rest.map((run) => ({ run, known: false }))];
        for (const { run, known } of every) {
          const head = run[0];
          if (head === undefined) continue;
          const name = program(head);
          if (MOVES.includes(name)) {
            goes(kept, run[1]);
            goes(fresh, run[1]);
            strayed ||= kept.now !== home.now;
          } else if (!name.startsWith('(') && run.includes('cd')) {
            // `then cd web`, `do cd web`: somewhere this reader does not follow. A subshell's own `cd` ends with it.
            goes(kept, undefined);
            goes(fresh, undefined);
            strayed = true;
          } else if (
            index >= from &&
            known &&
            !elsewhere &&
            !tool.interrupted &&
            tool.ok !== undefined &&
            kept.now === home.now &&
            fresh.now === home.now
          ) {
            const plain = commandScope(run, line).split(' ');
            const check = plain.join(' ');
            if (repeatable(plain) && !out.includes(check)) out.push(check);
          }
        }
      }
      // A call that failed, never ended or went to the background may have stopped before the `cd` that brings it back.
      if (strayed && (tool.ok !== true || tool.interrupted || field(tool.input, 'run_in_background') === true)) {
        kept = { now: null, before: null };
      }
      if (agents) kept = agents;
    }
  }
  return out;
}

/**
 * The checks a refused done names and already ran, when all it lacks is their exit, hidden by a pipe or a `;`: passing, they
 * would prove it whole, so Faber runs them itself instead of sending the agent back. Null when anything else is missing.
 * `runs` says whether Faber's checks take a command.
 */
export function rerun(c: Conversation, summary: ConclusionSummary, root: string, runs: (check: string) => boolean): string[] | null {
  const now = assess(c, summary, root);
  // A check that failed after the last edit is a failure already; running it again would only fish for a pass.
  if (!now || now.problems.length === 0 || now.proof.failed) return null;
  const plan = freshPlan(c) ?? (c.plan?.contract ? c.plan : null);
  const batch = plan?.contract?.batch;
  const unproven = (summary.requirements ?? []).filter((_, i) => !now.requirements[i]).map((r) => r.proof ?? '');
  const steps = (plan?.steps ?? []).flatMap((s) => (s.check === undefined ? [] : [s.check]));
  const named = [...unproven, ...steps, ...(batch ? [batch.integratedCheck] : [])].map((proof) => commandText(namedCommand(proof)));
  const commands = ranInProject(c, root).filter((check) => runs(check) && named.some((n) => citesCommand(n, check)));
  if (commands.length === 0) return null;
  const checks: VerifyChecks = { passed: [...commands], failed: [] };
  const passing: ToolUse = {
    id: OWN_RUN,
    name: TOOL,
    input: null,
    ok: true,
    output: RAN,
    verify_checks: checks,
    started: Number.MAX_SAFE_INTEGER,
  };
  return assessWith(c, summary, root, passing)?.problems.length === 0 ? commands : null;
}

/**
 * Strict receipt matching for an executable `PlanStep.check`: a compound `a && b` check requires every segment to have
 * passed, and a weaker command (`cargo test`) never satisfies a flag-qualified check (`cargo test --all-features`).
 */
function matchesStepCheck(check: string, receipts: readonly Receipt[]): boolean {
  const trimmed = trim(check);
  if (trimmed === '') return true;
  const all = namedCommand(trimmed).split('&&').map(trim).filter((s) => s !== '');
  if (all.length === 0) return false;
  const kinds = ['verify', 'verify fast', 'verify full', 'check', 'checks', 'look', 'looked', 'screenshot'];
  return all.every((part) => {
    const exact = commandText(part);
    if (kinds.includes(asciiLower(exact))) return matches(part, receipts);
    return receipts.some((r) => {
      if (r.kind === 'verify') return r.commands.some((c) => sameList(words(c), words(trimTicks(part))));
      return r.kind !== 'look' && r.commands.includes(exact);
    });
  });
}

/** Whether the request under way edited any source file. */
export function hasSourceEdits(c: Conversation, root: string): boolean {
  const tools = replyTools(c);
  const scratch = scratchOf(tools, root);
  return tools.some((t) => editsSource(t, root, scratch));
}

/** The calls since the last source edit, the edit's own remainder first; null when nothing was edited. */
function sinceLastEdit(c: Conversation, root: string): ToolUse[] | null {
  const tools = replyTools(c);
  const scratch = scratchOf(tools, root);
  const at = tools.findLastIndex((t) => editsSource(t, root, scratch));
  if (at < 0) return null;
  const own = afterWrite(tools[at] as ToolUse, root);
  return [...(own ? [own] : []), ...tools.slice(at + 1)];
}

/**
 * Whether Faber's own `verify` tool passed after the last source edit and no later check failed. Faber's run of a check the
 * conclusion named is not it: that one covers the check alone, never the project's list. Nor is a verify in which no check
 * passed, because every one was left out or no file had changed.
 */
export function hasPassingVerifyAfterLastEdit(c: Conversation, root: string): boolean {
  const after = sinceLastEdit(c, root);
  if (!after || failingChecks(after, root).length) return false;
  return after.some((t) => !t.declined && !ownRun(t) && judged(t) === true && verifyCommands(t).length > 0);
}

/** Whether any passing check command or `verify` ran after the last source edit and no check failed since. */
export function hasCheckReceiptAfterLastEdit(c: Conversation, root: string): boolean {
  const after = sinceLastEdit(c, root);
  if (!after || failingChecks(after, root).length) return false;
  return after.some((t) => {
    const found = receipt(t);
    return found?.kind === 'check' || found?.kind === 'verify';
  });
}

/** The bounded tail of a failed check's output, kept short so repair turns get the exact error without bloating context. */
function failureSnippet(tool: ToolUse): string | null {
  const raw = trim(tool.failure_tail ?? tool.output ?? '');
  if (raw === '') return null;
  const length = count(raw);
  let tail = raw;
  if (length > FAILURE_SNIPPET_CHARS) {
    const slice = raw.slice(nthAt(raw, length - FAILURE_SNIPPET_CHARS) ?? 0);
    const line = slice.indexOf('\n');
    tail = line < 0 ? slice : trim(slice.slice(line + 1));
  }
  return tail === '' ? null : tail;
}

/** Each unsettled failing check with its exit code and bounded error tail when recorded on the tool call. */
function failingDetails(after: readonly ToolUse[], failing: readonly string[][], root: string): string[] {
  return failing.map((keys) => {
    let out = keys.join(' && ');
    const tool = after.findLast((t) => checkVerdict(t) === false && checkKeys(t, root).some((k) => keys.includes(k)));
    if (!tool) return out;
    if (tool.exitCode !== undefined) out += ` (exit ${tool.exitCode})`;
    const snippet = failureSnippet(tool);
    if (snippet !== null) out += `: ${snippet}`;
    return out;
  });
}

/** What Faber reads behind a done conclusion, and what it would tell the agent (English, empty when all is proven). */
export interface Assessment {
  proof: Proof;
  requirements: boolean[];
  problems: string[];
}

function passingReceipt(tool: ToolUse, failing: readonly string[][], root: string): Receipt | null {
  const broken = failing.flat();
  if (judged(tool) !== true) {
    const stale = checkVerdict(tool) === true && checkKeys(tool, root).some((key) => broken.includes(key));
    return stale ? null : receipt(tool);
  }
  if (broken.includes('verify')) return null;
  const result = receipt(tool);
  if (!result || failing.length === 0) return result;
  const commands = result.commands.filter((c) => !broken.includes(verifyKey(c)));
  return commands.length ? { ...result, commands } : null;
}

const passingSince = (after: readonly ToolUse[], since: number, failing: readonly string[][], root: string): Receipt[] =>
  after.filter((t) => t.started !== undefined && t.started > since).flatMap((t) => passingReceipt(t, failing, root) ?? []);

/** Check the joined pilot in the lead's copy, after its plan state and any source edits. */
export function batchCheckPassed(c: Conversation, check: string, root: string, since: number): boolean {
  const tools = replyTools(c);
  const at = tools.findLastIndex((t) => editsSource(t, root));
  const own = at < 0 ? null : afterWrite(tools[at] as ToolUse, root);
  const after = [...(own ? [own] : []), ...tools.slice(at + 1)];
  return matchesStepCheck(check, passingSince(after, since, failingChecks(after, root), root));
}

/**
 * Weigh a done conclusion against the request's own calls. Null when the request edited no source file: an answer or a note
 * needs no receipt, unless the lead declared a batch.
 */
export function assess(c: Conversation, summary: ConclusionSummary, root: string): Assessment | null {
  return assessWith(c, summary, root, null);
}

/** The call a refusal names as the last edit: the files it changed, else its command. */
const editName = (tool: ToolUse, root: string): string => {
  const files = new Set([...edited(tool).filter(isProduct), ...written(tool, root), ...guard.deletedByCommand(tool)]);
  return take([...files].slice(0, 3).join(', ') || (command(tool) ?? tool.name), ASK_CHARS);
};

/** What names a test or claims one ran: it has to run again. */
const TESTED = /test|spec|check|verif|lint|smoke|e2e|suite|build|pass/i;

/**
 * Whether a proof that matches nothing after the last edit may stand beside a passing check of the finished work: a
 * measurement, a publication or another run that passed before it and is no test, or an inspection told in words. A test has
 * to run again, and a command that never passed is no proof.
 */
function standsUnconfirmed(proof: string, before: readonly Receipt[], tested: boolean): boolean {
  const named = commandText(namedCommand(proof));
  const cited = before.filter((r) => r.commands.some((c) => citesCommand(named, c)));
  if (cited.length > 0) return tested && cited.every((r) => r.kind === 'run') && !TESTED.test(named);
  const said = words(normal(proof)).map((w) => w.replace(WORD_EDGE, ''));
  // `node x.mjs`, a path or a flag anywhere in it is a command, and so are the kinds Faber matches by name.
  const command = NATIVE.includes(program(words(named)[0] ?? '')) || words(named).some((w) => /^-|[\\/]|\.\w{1,5}$/.test(w));
  return !command && said.length > 3 && !TESTED.test(proof) && !said.some((w) => LOOKS.includes(w) || CHECKED.includes(w) || w === 'verify' || w === 'check');
}

/** The newest commands that passed, checks first, each short enough to be cited whole. */
function citable(receipts: readonly Receipt[]): string[] {
  const isTest = (r: Receipt): boolean => r.kind === 'check' || r.kind === 'verify';
  const newest = receipts.toReversed();
  const lines = [...newest.filter(isTest), ...newest.filter((r) => !isTest(r))].flatMap((r) => r.commands);
  return [...new Set(lines)].filter((line) => count(line) >= NAMED_CHARS && count(line) <= ASK_CHARS).slice(0, 6);
}

/** Whether a Claude Code Write or a Codex change made this file, rather than changed one that was there. */
const madeNew = (tool: ToolUse, path: string): boolean => (tool.name === 'Write' && (tool.output ?? '').startsWith('File created')) || guard.addedByChange(tool, path);

/** The pages the request made that nothing opened since: a small model reads its own page's text and calls it working. */
function unseenPages(tools: readonly ToolUse[], root: string, scratch: ReadonlySet<string>): string[] {
  const pages = new Map<string, string>();
  for (const tool of tools) {
    if (tool.declined || tool.ok === false) continue;
    if (isLook(tool) || (receipt(tool)?.browser.length ?? 0) > 0 || picture(tool) !== null) pages.clear();
    for (const path of edited(tool)) {
      const name = nameOf(path, root);
      if (/\.html?$/i.test(path) && inside(path, root) && !guard.isTest(path) && !scratch.has(name) && madeNew(tool, path)) pages.set(name, guard.short(path, root));
    }
    for (const path of [...guard.removedByCommand(tool), ...guard.removedByChange(tool)]) pages.delete(nameOf(path, root));
  }
  return [...pages.values()];
}

/** `assess` as it would read with one more call at the end. */
function assessWith(c: Conversation, summary: ConclusionSummary, root: string, next: ToolUse | null): Assessment | null {
  const savedBatch = c.plan?.contract?.batch ? c.plan : null;
  const plan = freshPlan(c) ?? savedBatch;
  const batch = savedBatch?.contract?.batch;
  const tools = replyTools(c);
  const scratch = scratchOf(tools, root);
  const lastEdit = tools.findLastIndex((t) => editsSource(t, root, scratch));
  if (lastEdit < 0 && !batch) return null;
  // A shell call that writes and then tests (`cp new.js form.js && npm test`) proves its own edit.
  const edit = lastEdit < 0 ? null : (tools[lastEdit] as ToolUse);
  const own = edit ? afterWrite(edit, root) : null;
  const after = [...(own ? [own] : []), ...tools.slice(lastEdit + 1), ...(next ? [next] : [])];
  const failing = failingChecks(after, root);
  // A shell call that went on after its write may have pictured it: its files say when it ended, any other call its end.
  const editedAt = (own ? edit?.made : undefined) ?? edit?.ended ?? null;
  const receipts = [...after.flatMap((t) => passingReceipt(t, failing, root) ?? []), ...pictures(after, editedAt)];
  const failingDesc = failingDetails(after, failing, root);
  const failed = failingDesc.length > 0;
  const requirements = summary.requirements ?? [];
  const confirmed = requirements.map((r) => matches(r.proof ?? '', receipts));
  const missing = requirements.filter((_, i) => !confirmed[i]).map((r) => take(r.asked, ASK_CHARS));
  const facts = guard.facts(tools, asked(c), plan, root, scratch);
  const said = normal([summary.did, summary.result, summary.notDone, summary.leftOut, summary.assumed, summary.verified].map((s) => s ?? '').join(' '));
  const explained = (f: guard.Fact): boolean => guard.files(f).every((file) => said.includes(normal(file.split('/').at(-1) ?? file)));
  const problems: string[] = [];
  if (failed) problems.push(`a check after your last edit failed and has not passed since: ${failingDesc.join(', ')}`);
  if (requirements.length === 0) {
    problems.push('requirements is empty: list each thing the person asked, with the command, verify or look that proves it');
  }
  if (receipts.length === 0) problems.push('nothing ran after your last edit: no check, command or look');
  // Asked once: where no browser can be had, the person reads that nobody opened it.
  const unseen = refusals(c) === 0 ? unseenPages([...tools, ...(next ? [next] : [])], root, scratch) : [];
  if (unseen.length > 0) problems.push(`nothing opened ${unseen.slice(0, 3).join(', ')} since you made it: open it in a hidden browser, try what the person will do there and look at a picture of it; if you cannot, tell the person nobody opened it`);
  const before = confirmed.every(Boolean) ? [] : tools.slice(0, Math.max(lastEdit, 0)).flatMap((t) => receipt(t) ?? []);
  // With the finished work checked, what a check cannot repeat is only shown as not confirmed: sending the agent back over
  // its wording cost a turn each time and found nothing.
  const tested = !failed && receipts.some((r) => r.kind !== 'run' || r.browser.length > 0);
  const checked = tested || (!failed && confirmed.some(Boolean));
  let unmatched = false;
  requirements.forEach((r, i) => {
    if (confirmed[i]) return;
    const proof = trim(r.proof ?? '');
    if (checked && proof !== '' && standsUnconfirmed(proof, before, tested)) return;
    unmatched ||= proof !== '';
    const why = matches(proof, before) ? 'passed only before the last edit' : 'matches nothing your tools ran after the last edit';
    problems.push(proof === '' ? `"${r.asked}" names no proof` : `"${r.asked}": "${proof}" ${why}`);
  });
  // The agent sees neither which call Faber counts as its last edit nor the words it read: with both it corrects in one go.
  if (edit && (unmatched || receipts.length === 0)) problems.push(`your last edit was ${editName(edit, root)}`);
  const ran = unmatched ? citable(receipts) : [];
  if (ran.length > 0) problems.push(`what passed after it, to cite word for word where it proves the thing asked: ${ran.map((line) => `\`${line}\``).join(', ')}`);
  // A step the person redirected the agent from, named in leftOut (its words or id), is dropped work: it owes no check.
  const dropped = normal(summary.leftOut ?? '');
  if (plan) {
    for (const step of plan.steps) {
      const check = trim(step.check ?? '');
      if (check === '') continue;
      const byText = trim(step.text) !== '' && dropped.includes(normal(step.text));
      const id = step.id ?? '';
      const byId = id !== '' && words(dropped).includes(normal(id));
      if (byText || byId || matchesStepCheck(check, receipts)) continue;
      const item = take(`${step.text}: ${check}`, ASK_CHARS);
      if (!missing.includes(item)) missing.push(item);
      problems.push(`plan step "${step.text}": check "${check}" has not passed after the last edit`);
    }
    if (batch) {
      const proof = newBatchProof(Object.keys(batch.items));
      for (const step of plan.steps) {
        const id = step.id ?? '';
        if (!Object.hasOwn(batch.items, id)) continue;
        recordPieceProof(proof, id, step.state === 'done' && step.check !== undefined && matchesStepCheck(step.check, receipts));
      }
      const changes = Object.values(batch.changedAfter ?? {});
      const since = changes.length ? Math.max(...changes) : plan.at;
      const integrated = passingSince(after, since, failing, root).filter((r) => r.kind === 'verify' || r.kind === 'check');
      recordIntegratedProof(proof, matchesStepCheck(batch.integratedCheck, integrated));
      if (!isComplete(proof)) {
        missing.push(take(batch.integratedCheck, ASK_CHARS));
        problems.push(
          `batch proof is incomplete: finish and check every piece, then run "${batch.integratedCheck}" on the combined work after the last change`,
        );
      }
    }
  }
  if (summary.couldNotReach) {
    missing.push(take(summary.couldNotReach, ASK_CHARS));
    problems.push(`you could not reach ${summary.couldNotReach}, so the request is not done`);
  }
  problems.push(...facts.filter((f) => !explained(f)).map((f) => `${guard.told(f)}; restore it, or say why in left_out`));
  const proof: Proof = {
    confirmed: confirmed.filter(Boolean).length,
    total: requirements.length,
    ...(missing.length ? { missing } : {}),
    ...(receipts.length === 0 ? { unchecked: true } : {}),
    ...(failed ? { failed: true } : {}),
    ...(facts.length ? { facts } : {}),
  };
  return { proof, requirements: confirmed, problems };
}

/** What the agent reads when its done conclusion is refused. */
export function refusal(problems: readonly string[]): string {
  return `${REFUSED}: If Verify already passed after your last edit, cite the exact command from its report for each requirement it actually tested. ${problems.join('; ')}. Run any missing or failing check by itself, with no pipe and nothing after it, until it exits 0. Name the proof (the command, verify, or look), or conclude needs_you if only the person can resolve it. After ${MAX_ASKS} failed attempts, Faber stops the task as needs_you (never done).`;
}

/** Whether the screen has something to say under the conclusion. */
export function worthShowing(p: Proof): boolean {
  return p.total > 0 || (p.labelled ?? false) || (p.facts?.length ?? 0) > 0 || (p.failed ?? false) || (p.noCheck ?? false);
}
