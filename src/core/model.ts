// The behaviour and limits of the conversation model. The shapes themselves are in src/shared/model.ts, and how each is read
// and written is in src/shared/codec.
import { createHash, randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import type { Permissions, Tuning } from '../contract/driver.ts';
import { floatText } from '../shared/codec/codec.ts';
import type { KeptDecision } from '../shared/kept.ts';
import type {
  Access, Conversation, Dictation, Ended, FollowState, FolderState, Message, PermissionMode, Plan, PlanCount, PlanSize,
  Profile, Project, Role, Settings, ToolUse, Vendor, Wake, WorkCopy, WrapUp,
} from '../shared/model.ts';
import { committed } from './follow.ts';
import { command } from './nudge.ts';
import { replyChecks } from './proof.ts';
import { asciiLower, byCodePoint, count, isSpace, lines, nthAt, take, trim, trimEnd, trimStart, words } from './text.ts';
import { field, isRecord } from './value.ts';

export { outcomeOf } from './conversation_state.ts';

// ---- Vendors ----

/** The declaration order of the Rust enum: how Rust sorts vendors. */
export const VENDOR_ORDER: readonly Vendor[] = ['claude', 'codex', 'gemini', 'local'];
export const RUNNABLE: readonly Vendor[] = ['claude', 'codex', 'gemini'];
export const vendorNamed = (name: string): Vendor | null => VENDOR_ORDER.find((v) => v === name) ?? null;
export const vendorDriver = (vendor: Vendor): Vendor => (vendor === 'local' ? 'claude' : vendor);

// ---- Tool calls ----

export const appKey = (call: string): string => `app:${call}`;

/**
 * A number as serde writes it inside a `Value`. A parsed value no longer says whether an integral number was written `1` or
 * `1.0`: it is taken for the integer, as `src/shared/codec` takes it.
 */
const numberText = (v: number): string => (Number.isSafeInteger(v) && !Object.is(v, -0) ? String(v) : floatText(v));

/** serde's `Value::to_string`: compact, with object keys sorted. */
function sortedJson(value: unknown): string {
  if (typeof value === 'number') return numberText(value);
  if (typeof value === 'string') return JSON.stringify(value.toWellFormed());
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value) ?? 'null';
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort(byCodePoint);
  return `{${keys.map((k) => `${sortedJson(k)}:${sortedJson(value[k])}`).join(',')}}`;
}

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

export const inputHash = (input: unknown): string => sha256(sortedJson(input));

/** The most characters of a subagent's words a call keeps. */
export const WORDS_LIMIT = 16_000;

/** The longest start of `text` of at most `room` characters that ends at a paragraph or a sentence. */
function cleanCut(text: string, room: number): string | null {
  const head = text.slice(0, nthAt(text, room) ?? text.length);
  let sentence = -1;
  for (const found of head.matchAll(/[.!?。]/g)) {
    const next = text[found.index + 1];
    if (next === undefined || isSpace(next)) sentence = found.index + 1;
  }
  const cut = Math.max(head.lastIndexOf('\n\n'), sentence);
  if (cut < 0) return null;
  return trimEnd(head.slice(0, cut)) || null;
}

/** Keeps a subagent's words on its call: a whole entry or nothing, except one that is over the limit on its own. */
export function addWords(call: ToolUse, at: number, written: string): void {
  const text = trim(written);
  if (text === '' || call.wordsCut) return;
  const all = call.words ?? [];
  const last = all.at(-1)?.at === at ? all.at(-1) : undefined;
  const used = all.reduce((sum, w) => sum + count(w.text), 0);
  const room = Math.max(WORDS_LIMIT - used - (last ? 2 : 0), 0);
  let kept: string | null = text;
  if (count(text) > room) {
    call.wordsCut = true;
    kept = used === 0 ? cleanCut(text, room) : null;
  }
  if (kept === null) return;
  if (last) last.text += `\n\n${kept}`;
  else call.words = [...all, { at, text: kept }];
}

export const runsInBackground = (tool: ToolUse): boolean =>
  tool.parent === undefined && (tool.name === 'Agent' || tool.name === 'Task') && field(tool.input, 'run_in_background') === true;

// ---- Following, waking, plans ----

export const followOpen = (state: FollowState): boolean => state === 'pending' || state === 'failing' || state === 'conflict';
export const followWatched = (state: FollowState): boolean => followOpen(state) || state === 'passing';

export const wakeOf = (why: Wake['why']): Wake => ({ why });
export const wakeCarries = (own: string, wake: Wake | null, id: string): boolean => own === id || (wake?.ids?.includes(id) ?? false);

const SIZES: readonly PlanSize[] = ['small', 'normal', 'risky'];

export function planCovers(plan: Plan, size: PlanSize): boolean {
  if (size === 'small') return true;
  const contract = plan.contract;
  if (!contract) return false;
  return (
    SIZES.indexOf(contract.size ?? 'small') >= SIZES.indexOf(size) &&
    (contract.extends !== undefined || contract.newBecause !== undefined) &&
    contract.proof !== undefined
  );
}

export const planCount = (plan: Plan): PlanCount => ({
  done: plan.steps.filter((s) => s.state === 'done').length,
  total: plan.steps.length,
});

export const partsChanged = (plan: Plan): number => (plan.parts ?? []).reduce((most, p) => Math.max(most, p.since), plan.partsAt ?? 0);

// ---- Closing boxes and messages ----

export const visibleWords = (box: WrapUp): string =>
  box.ask === undefined ? box.recap : `${box.recap}\n${box.ask} (${(box.actions ?? []).join(' / ')})`;

export const withReply = (box: WrapUp, reply: string): string => trim(`${reply}\n\n${visibleWords(box)}`);

/** The reply and its closing words, as another agent reads them. */
export const said = (message: Message): string => (message.wrapUp ? withReply(message.wrapUp, message.text) : message.text);

export const foundCommits = (message: Message): string[] =>
  (message.tools ?? [])
    .filter((tool) => tool.ok === true && !tool.declined)
    .filter((tool) => {
      const line = command(tool);
      return line !== null && committed(line, tool.output ?? '');
    })
    .map((tool) => tool.id);

/** The copy of a message the screen gets: no snapshot bytes, verdict details or a subagent's words. */
export function messageForScreen(message: Message): Message {
  const { visualFiles, ...shown } = message;
  if (visualFiles?.length) shown.visualFileCount = visualFiles.length;
  else delete shown.visualFileCount;
  if (message.status !== 'streaming' || message.finishedAt !== undefined) {
    const checks = replyChecks(message);
    if (checks.length) shown.replyChecks = checks;
    else delete shown.replyChecks;
  }
  if (message.tools) {
    // A subagent's words are loaded when its side chat opens, so they never ride in every update.
    shown.tools = message.tools.map((tool) => {
      const { verify_checks: _, failure_tail: __, exitCode: ___, words: held, ...call } = tool;
      if (held?.length) call.wordsChars = held.reduce((sum, w) => sum + count(w.text), 0);
      return call;
    });
  }
  return shown;
}

export const newMessage = (id: string, role: Role, text: string, at: number): Message => ({ id, role, text, at });

// ---- Conversations ----

export const onThisPc = (c: Conversation): boolean => c.messages.findLast((m) => m.vendor !== undefined)?.vendor === 'local';

export const onlySkills = (c: Conversation, vendor: Vendor): string[] | null =>
  vendor === 'local' || (c.delegatedSkills?.length ?? 0) > 0 ? [...(c.delegatedSkills ?? [])] : null;

/** Holds every queued message that is the person's own. True when one changed. */
export function holdQueue(c: Conversation): boolean {
  let held = false;
  for (const turn of c.queued ?? []) {
    if (turn.wake || turn.held) continue;
    turn.held = true;
    held = true;
  }
  return held;
}

export const queueWaits = (c: Conversation): boolean => c.queued?.some((turn) => !turn.held) ?? false;

export const shownPlan = (c: Conversation): Plan | null => {
  if (!c.plan) return null;
  const { estimate: _, ...plan } = c.plan;
  return c.estimate === undefined ? plan : { ...plan, estimate: c.estimate };
};

export function conversationForScreen(c: Conversation): Conversation {
  const { sessionStartCards: _, codexGoalIntent: __, plan: ___, ...shown } = c;
  const plan = shownPlan(c);
  return { ...shown, messages: c.messages.map(messageForScreen), ...(plan ? { plan } : {}) };
}

export const spentCents = (c: Conversation): number => Math.max(Math.round((c.spentUsd ?? 0) * 100), 0);

export const resumable = (c: Conversation, vendor: Vendor): string | null =>
  c.temporary ? null : (c.sessions[vendor] ?? c.tentative?.[vendor] ?? null);

/** The messages after the last "clear context"; all of them when its mark is gone. */
export function contextMessages(c: Conversation): Message[] {
  const mark = c.freshAfter === undefined ? -1 : c.messages.findIndex((m) => m.id === c.freshAfter);
  return c.messages.slice(mark + 1);
}

export function forgetSession(c: Conversation, vendor: Vendor): void {
  delete c.sessions[vendor];
  if (c.tentative) delete c.tentative[vendor];
}

export const endedCurrent = (ended: Ended, now: number): boolean =>
  Math.max(now - ended.at, 0) < (ended.kind === 'failed' ? 1 : 7) * 86_400_000;

export const validId = (id: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(id);

// ---- The person's names and lists ----

export const NAME_LIMIT = 40;

export function cleanName(raw: string): string | null {
  return trimEnd(take(trim(raw.replace(/\p{Cc}/gu, '')), NAME_LIMIT)) || null;
}

export const DEFAULT_OUT_OF_REACH: readonly string[] = [
  '1password.exe', 'bitwarden.exe', 'keepass.exe', 'keepassxc.exe', 'lastpass.exe', 'nordpass.exe', 'proton pass.exe',
  'enpass.exe', 'roboform.exe', 'keeperpasswordmanager.exe', 'keeper password manager.exe', 'authenticator.exe',
  'veracrypt.exe', 'kleopatra.exe', 'qw.exe', 'consent.exe', 'credentialuibroker.exe',
];

export const OUT_OF_REACH_LIMIT = 100;
export const PROGRAM_NAME_LIMIT = 128;

export function cleanPrograms(raw: readonly string[]): string[] {
  const kept: string[] = [];
  for (const entry of raw) {
    // A quote is never part of a Windows file name: a pasted quoted path keeps what lies between them.
    const file = entry.replace(/[\p{Cc}"]/gu, '').split(/[/\\]/).at(-1) ?? '';
    const name = trimEnd(take(trim(file).toLowerCase(), PROGRAM_NAME_LIMIT));
    if (name !== '' && !kept.includes(name) && kept.length < OUT_OF_REACH_LIMIT) kept.push(name);
  }
  return kept;
}

export const DICTATION_WORDS = 60;
export const DICTATION_WORD_LIMIT = 40;
export const DICTATION_LANGUAGES: readonly string[] = ['auto', 'en', 'pt', 'es', 'fr', 'de'];
const DICTATION_MODELS = ['tiny', 'base', 'small', 'medium'];

export function cleanedDictation(dictation: Dictation): Dictation {
  const kept: string[] = [];
  for (const raw of dictation.words ?? []) {
    const word = take(trim(raw.replace(/\p{Cc}/gu, '')), DICTATION_WORD_LIMIT);
    if (word !== '' && kept.length < DICTATION_WORDS && !kept.some((w) => asciiLower(w) === asciiLower(word))) kept.push(word);
  }
  const { language, model, device } = dictation;
  const microphone = device === undefined ? '' : take(device.replace(/\p{Cc}/gu, ''), 256);
  return {
    ...(language !== undefined && DICTATION_LANGUAGES.includes(language) ? { language } : {}),
    ...(model !== undefined && DICTATION_MODELS.includes(model) ? { model } : {}),
    ...(microphone === '' ? {} : { device: microphone }),
    ...(kept.length ? { words: kept } : {}),
  } as Dictation;
}

export const TERMINAL_SHELLS: readonly string[] = ['auto', 'pwsh', 'powershell', 'cmd', 'bash', 'zsh', 'fish', 'sh'];

const epoch = (): string => `${randomUUID()}${randomUUID()}`.replaceAll('-', '');
export const newEpoch = epoch;

/** A conversation's own access, with a new epoch and revision. */
export const ownAccess = (level: PermissionMode, mint: () => string = epoch): Access => ({ level, epoch: mint(), revision: mint() });

// ---- Settings ----

export const terminalShell = (s: Settings): string =>
  s.terminalShell !== undefined && TERMINAL_SHELLS.includes(s.terminalShell) ? s.terminalShell : 'auto';

const clamp = (n: number, least: number, most: number): number => Math.min(Math.max(n, least), most);
export const terminalFontSize = (s: Settings): number => clamp(s.terminalFontSize ?? 13, 10, 24);
export const terminalScrollback = (s: Settings): number => clamp(s.terminalScrollback ?? 5000, 200, 20_000);
export const profileOf = (s: Settings): Profile => s.profile ?? 'chat';
export const programsOutOfReach = (s: Settings): string[] => [...(s.programsOutOfReach ?? DEFAULT_OUT_OF_REACH)];

/** Every switch with the value in force, as the screen is sent them. The file keeps only what the person changed. */
export const shownSettings = (s: Settings): Settings => ({
  ...s,
  userHooks: s.userHooks ?? false,
  permissions: s.permissions ?? 'dontAsk',
  notifications: s.notifications ?? true,
  notificationSound: s.notificationSound ?? true,
  keepAwake: s.keepAwake ?? true,
  resumeInterrupted: s.resumeInterrupted ?? true,
  autostart: s.autostart ?? false,
  strongerWhenStuck: s.strongerWhenStuck ?? false,
  seeOtherWindows: s.seeOtherWindows ?? false,
  programsOutOfReach: programsOutOfReach(s),
  terminalShell: terminalShell(s),
  terminalFontSize: terminalFontSize(s),
  terminalScrollback: terminalScrollback(s),
  extensionDevMode: s.extensionDevMode === true,
  extensionReload: s.extensionReload !== false,
  profile: profileOf(s),
});

export const cleanReplyStyleText = (text: string): string =>
  take(text.replace(/^[\p{White_Space}\p{Cc}]+|(?<![\p{White_Space}\p{Cc}])[\p{White_Space}\p{Cc}]+$/gu, '').replace(/[^\P{Cc}\n\t]/gu, ''), 400);

/** What a launch takes from the person's saved settings. */
export const tuningOf = (s: Settings): Tuning => ({
  // Live is the default for the person's chat settings (R140); a launch nobody chose for is off.
  web: s.webSearch ?? 'live',
  summary: s.reasoningSummary ?? 'default',
  // Concise, result-first answers are the default unless the person chose another style (R605).
  replyStyle: s.replyStyle ?? 'short',
  replyStyleText: s.replyStyleText === undefined ? '' : cleanReplyStyleText(s.replyStyleText),
  ...(s.language === undefined ? {} : { language: s.language }),
  assumptions: s.showAssumptions === true,
  apps: s.mcpApps !== false,
});

// ---- Permissions ----

export const supportsAntigravity = (mode: Permissions): boolean => mode === 'ask' || mode === 'dontAsk';

const STRICTNESS: Readonly<Record<Permissions, number>> = { dontAsk: 0, auto: 1, acceptEdits: 2, ask: 3, plan: 4, isolated: 4 };
export const strictness = (mode: Permissions): number => STRICTNESS[mode];
export const webStrictness = (web: 'off' | 'cached' | 'live'): number => (web === 'live' ? 0 : web === 'cached' ? 1 : 2);

/** What the installed Claude Code is known to accept. */
export interface ClaudeFlags {
  autocompact: boolean;
  permissionPrompts: boolean;
  autoMode: boolean;
  pluginDir: boolean;
  agents: boolean;
}

export const forClaude = (mode: Permissions, flags: ClaudeFlags): Permissions => (mode === 'auto' && !flags.autoMode ? 'acceptEdits' : mode);
export const fallbackNote = (chosen: Permissions, runs: Permissions): string | null => (chosen !== runs ? 'mode.fallback.auto' : null);

export function claudeFlags(help: string): ClaudeFlags {
  const declaring = (line: string, flag: string): boolean => {
    if (!line.startsWith(' ') && !line.startsWith('\t')) return false;
    let rest = trimStart(line);
    if (rest.startsWith('-') && !rest.startsWith('--')) {
      const comma = rest.indexOf(', ');
      if (comma >= 0) rest = trimStart(rest.slice(comma + 2));
    }
    if (!rest.startsWith(flag)) return false;
    const tail = rest.slice(flag.length);
    return tail === '' || tail.startsWith('  ') || tail.startsWith('\t') || /^[<[]/.test(trimStart(tail));
  };
  const all = lines(help);
  const declares = (flag: string): boolean => all.some((line) => declaring(line, flag));
  // The choices of `--permission-mode` are quoted words on the option's own lines, up to the next option.
  const at = all.findIndex((line) => declaring(line, '--permission-mode'));
  const block = at < 0 ? [] : all.slice(at + 1);
  const end = block.findIndex((line) => trimStart(line).startsWith('-'));
  const modes = at < 0 ? '' : [all[at] as string, ...block.slice(0, end < 0 ? block.length : end)].join(' ');
  return {
    autocompact: declares('--autocompact'),
    permissionPrompts: declares('--permission-prompts'),
    autoMode: modes.includes('"auto"'),
    pluginDir: declares('--plugin-dir'),
    agents: declares('--agents'),
  };
}

// ---- Projects and work copies ----

export const newProject = (id: string, name: string, path: string): Project => ({ id, name, path, separateCopies: true });

export const folderState = (project: Project): FolderState => project.state ?? 'present';
export const folderNow = (project: Project): [FolderState, boolean] => [folderState(project), project.repository ?? false];
export function setFolderNow(project: Project, [state, repository]: readonly [FolderState, boolean]): void {
  project.state = state;
  project.repository = repository;
}
export function forgetFolderNow(project: Project): void {
  delete project.state;
  delete project.repository;
}

/** The folder a conversation works in inside its copy. */
export const copyFolder = (copy: WorkCopy): string =>
  (process.platform === 'win32' ? win32 : posix).join(copy.path, ...(copy.sub ?? '').split('/').filter((part) => part !== ''));

// ---- Kept decisions ----

export const revision = (data: string | Uint8Array): string => sha256(data);

export function keptDecision(body: string): KeptDecision {
  const first = trim(lines(body)[0] ?? '');
  const bullet = ['- ', '* ', '+ '].find((b) => first.startsWith(b));
  const normal = words(bullet ? first.slice(2) : first).join(' ');
  return { id: revision(normal), hash: revision(trim(body)) };
}

export function keptMatches(kept: KeptDecision, record: KeptDecision): boolean {
  if (typeof record === 'string') return kept === record;
  // An old file kept the first 32 characters of the hash alone.
  if (typeof kept === 'string') return record.hash.slice(0, 32) === kept && record.hash.length >= 32;
  return kept.id === record.id && kept.hash === record.hash;
}
