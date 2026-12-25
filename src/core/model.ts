// The rules that belong to the records of src/shared/model.ts: limits, defaults and the small questions everyone asks of them.
// (Rust: the methods and constants of engine-core/src/model.rs. Ids and epochs are in src/lib/ids.ts, how a turn stands in
// conversation_state.ts, the flags of a CLI in src/drivers/claude/launch.ts.)
import { createHash } from 'node:crypto';
import type { Permissions, Tuning } from '../contract/driver.ts';
import { newEpoch, revision } from '../lib/ids.ts';
import { field } from '../lib/json.ts';
import { charCount, equalsIgnoringAsciiCase, takeChars, trim, trimEnd, words } from '../lib/text.ts';
import { valueText } from '../shared/codec/json.ts';
import type { KeptDecision } from '../shared/kept.ts';
import type { Access, Conversation, Dictation, Ended, FolderState, Follow, Message, PermissionMode, Plan, PlanCount, PlanSize, Project, QueuedTurn, Role, Settings, ToolUse, Vendor, Wake, WebSearch, WorkCopy, WrapUp } from '../shared/model.ts';
import { committed } from './follow.ts';
import { command } from './nudge.ts';
import { replyChecks } from './proof.ts';

const CONTROL = /\p{Cc}/gu;
const clean = (text: string): string => text.replace(CONTROL, '');

// ---- Vendors ----

/** In the order Rust declares them, which is how it sorts them. */
export const VENDOR_ORDER: readonly Vendor[] = ['claude', 'codex', 'gemini', 'local'];
/** The ones with an account, which Faber can discover and start. Whether the account is ready is checked apart. */
export const RUNNABLE: readonly Vendor[] = ['claude', 'codex', 'gemini'];
export const vendorNamed = (name: string): Vendor | null => VENDOR_ORDER.find((v) => v === name) ?? null;
/** Whose CLI runs its sessions, and so whose protocol, flags and files they use. */
export const vendorDriver = (vendor: Vendor): Vendor => (vendor === 'local' ? 'claude' : vendor);

// ---- Tools ----

export const appKey = (call: string): string => `app:${call}`;
/** How two calls with one input are known. */
export const inputHash = (input: unknown): string => createHash('sha256').update(valueText(input)).digest('hex');
/** A helper the agent sent to the background: its call returns when it starts, and it finishes later. */
export const runsInBackground = (tool: ToolUse): boolean => tool.parent === undefined && (tool.name === 'Agent' || tool.name === 'Task') && field(tool.input, 'run_in_background') === true;

/** The most a subagent's own words keep, in characters, over the whole call. */
export const WORDS_LIMIT = 16_000;
/** The start of `text` that fits `room` characters and ends at its last paragraph or sentence break; null when it has none. */
function cleanCut(text: string, room: number): string | null {
  const head = takeChars(text, room);
  let cut = head.lastIndexOf('\n\n');
  for (const end of head.matchAll(/[.!?。]/g)) {
    const after = end.index + 1;
    if (after === text.length || /^\p{White_Space}/u.test(text.slice(after, after + 2))) cut = Math.max(cut, after);
  }
  return cut < 0 ? null : trimEnd(head.slice(0, cut)) || null;
}
/**
 * Keeps what a subagent wrote after its first `at` steps. Words with no step between join one entry (the blank line that joins
 * them counts). Past the limit the text is cut at a clean place, never mid-sentence, and nothing later is kept.
 */
export function addWords(tool: ToolUse, at: number, said: string): void {
  const text = trim(said);
  if (text === '' || tool.wordsCut) return;
  const kept = tool.words ?? [];
  const last = kept.at(-1);
  const joins = last?.at === at;
  const used = kept.reduce((sum, w) => sum + charCount(w.text), 0);
  const room = Math.max(0, WORDS_LIMIT - used - (joins ? 2 : 0));
  let fits: string | null = text;
  if (charCount(text) > room) {
    tool.wordsCut = true;
    // A whole entry or nothing, except one that is over the limit on its own.
    fits = used === 0 ? cleanCut(text, room) : null;
  }
  if (fits === null) return;
  if (last && joins) last.text += `\n\n${fits}`;
  else tool.words = [...kept, { at, text: fits }];
}

// ---- Messages ----

export const newMessage = (id: string, role: Role, text: string, at: number): Message => ({ id, role, text, at });

/** The recap and question shown with a reply. */
export const visibleWords = (box: WrapUp): string => (box.ask === undefined ? box.recap : `${box.recap}\n${box.ask} (${(box.actions ?? []).join(' / ')})`);
/** What a reply said to the person: its text, then its closing words. Another agent taking over reads this, not the text alone. */
export const said = (message: Message): string => (message.wrapUp ? trim(`${message.text}\n\n${visibleWords(message.wrapUp)}`) : message.text);

/** The successful commit calls among a reply's tools: what `commits` holds. */
export const foundCommits = (message: Message): string[] =>
  (message.tools ?? [])
    .filter((tool) => {
      const line = tool.ok === true && !tool.declined ? command(tool) : null;
      return line !== null && committed(line, tool.output ?? '');
    })
    .map((tool) => tool.id);

/** A tool call without what the screen loads apart (a subagent's words) or never sees. */
function toolForScreen(tool: ToolUse): ToolUse {
  const { verify_checks: _checks, failure_tail: _tail, exitCode: _exit, words: own, ...shown } = tool;
  if (own?.length) shown.wordsChars = own.reduce((sum, w) => sum + charCount(w.text), 0);
  return shown;
}
/** The copy of a message the screen is sent. The message itself does not change. */
export function messageForScreen(message: Message): Message {
  const { visualFiles, ...shown } = message;
  if (visualFiles?.length) shown.visualFileCount = visualFiles.length;
  else delete shown.visualFileCount;
  if (message.status !== 'streaming' || message.finishedAt !== undefined) shown.replyChecks = replyChecks(message);
  if (message.tools) shown.tools = message.tools.map(toolForScreen);
  return shown;
}

// ---- Wakes and the queue ----

export const wakeOf = (why: string): Wake => ({ why });
/** Whether the message or queued item `own` (its id) carrying this wake delivered the report `id`. */
export const wakeCarries = (own: string, wake: Wake | undefined, id: string): boolean => own === id || (wake?.ids?.includes(id) ?? false);
/** Holds the person's waiting messages: none of them goes until the person sends it. False when there was none to hold. */
export function holdQueue(queued: QueuedTurn[] | undefined): boolean {
  const mine = (queued ?? []).filter((q) => !q.wake && !q.held);
  for (const q of mine) q.held = true;
  return mine.length > 0;
}
/** A queued message will still go out by itself. */
export const queueWaits = (queued: readonly QueuedTurn[] | undefined): boolean => (queued ?? []).some((q) => !q.held);

// ---- Plans and followed pull requests ----

const SIZES: readonly PlanSize[] = ['small', 'normal', 'risky'];
/** Whether a plan's contract is enough for work of this size. */
export function planCovers(plan: Plan, size: PlanSize): boolean {
  const contract = plan.contract;
  if (size === 'small') return true;
  return contract !== undefined && SIZES.indexOf(contract.size ?? 'small') >= SIZES.indexOf(size) && (contract.extends !== undefined || contract.newBecause !== undefined) && contract.proof !== undefined;
}
export const planCount = (plan: Plan): PlanCount => ({ done: plan.steps.filter((s) => s.state === 'done').length, total: plan.steps.length });
/** When the map last changed; on a plan saved before that was kept, the newest change of a part. */
export const partsChanged = (plan: Pick<Plan, 'parts' | 'partsAt'>): number => Math.max(plan.partsAt ?? 0, ...(plan.parts ?? []).map((part) => part.since ?? 0));

/** Whether Faber still looks at the pull request. */
export const followOpen = (state: Follow['state']): boolean => state === 'pending' || state === 'failing' || state === 'conflict';
/** Whether a timer still reads it: a green one too, until it is merged or closed, since a queue run may turn it red. */
export const followWatched = (state: Follow['state']): boolean => followOpen(state) || state === 'passing';

// ---- Conversations ----

/** Its last answer came from the model on this PC: Faber sends no line of it to another AI by itself (R622). */
export const onThisPc = (c: Conversation): boolean => c.messages.findLast((m) => m.vendor !== undefined)?.vendor === 'local';
/** The only catalog skills a session of it may get, null for all: those its lead handed over, and none on this PC's own model. */
export const onlySkills = (c: Conversation, vendor: Vendor): string[] | null => (vendor === 'local' || c.delegatedSkills?.length ? [...(c.delegatedSkills ?? [])] : null);
/** The plan as the screen draws it, with the job's estimate in it (rule 7). */
export function shownPlan(c: Conversation): Plan | null {
  if (!c.plan) return null;
  const { estimate: _own, ...plan } = c.plan;
  return c.estimate ? { ...plan, estimate: c.estimate } : plan;
}
/** What it has cost so far, in whole US$ cents. */
export const spentCents = (c: Conversation): number => Math.max(0, Math.round((c.spentUsd ?? 0) * 100));
/** The session to go on with: the one that has shown output, else one whose turn was accepted and then cut off. */
export const resumable = (c: Conversation, vendor: Vendor): string | null => (c.temporary ? null : (c.sessions?.[vendor] ?? c.tentative?.[vendor] ?? null));
/** The messages the agent's context holds: those after its last `clear`, or all when the message it names is gone. */
export const contextMessages = (c: Conversation): readonly Message[] => c.messages.slice(c.freshAfter === undefined ? 0 : c.messages.findIndex((m) => m.id === c.freshAfter) + 1);
export function conversationForScreen(c: Conversation): Conversation {
  const { sessionStartCards: _cards, codexGoalIntent: _intent, plan: _plan, ...shown } = c;
  const plan = shownPlan(c);
  return { ...shown, messages: c.messages.map(messageForScreen), ...(plan ? { plan } : {}) };
}
/** Whether the card of an ended turn still shows: a failure for a day, the rest for a week. */
export const endedCurrent = (ended: Ended, now: number): boolean => now - ended.at < (ended.kind === 'failed' ? 1 : 7) * 86_400_000;

// ---- Projects ----

export const newProject = (id: string, name: string, path: string): Project => ({ id, name, path, separateCopies: true });
/** What was read of a project's folder travels with it to the screen and is never stored. */
export interface FolderNow {
  readonly state: FolderState;
  /** It is in a git repository with a commit; without one no conversation can have a separate copy. */
  readonly repository: boolean;
}
const FOLDER_STATES: readonly unknown[] = ['present', 'missing', 'disconnected'] satisfies FolderState[];
export function folderNow(project: Project): FolderNow {
  const state = field(project, 'state');
  return { state: FOLDER_STATES.includes(state) ? (state as FolderState) : 'present', repository: field(project, 'repository') === true };
}
export const withFolderNow = (project: Project, now: FolderNow): Project => ({ ...project, ...now });
export function withoutFolderNow(project: Project): Project {
  const { state: _state, repository: _repository, ...stored } = project as Project & Partial<FolderNow>;
  return stored;
}
/** The folder an agent starts in. */
export const copyFolder = (copy: WorkCopy): string => [copy.path, ...(copy.sub ?? '').split('/').filter((part) => part !== '')].join(process.platform === 'win32' ? '\\' : '/');

/** How a decision is known: by its first line, spaces apart, and by its whole text. */
export function keptDecisionOf(body: string): Exclude<KeptDecision, string> {
  const first = trim(body.split('\n', 1)[0] ?? '').replace(/^[-*+] /, '');
  return { id: revision(words(first).join(' ')), hash: revision(trim(body)) };
}
export function keptDecisionMatches(kept: KeptDecision, record: KeptDecision): boolean {
  if (typeof record === 'string') return kept === record;
  if (typeof kept === 'string') return record.hash.length >= 32 && record.hash.slice(0, 32) === kept;
  return kept.id === record.id && kept.hash === record.hash;
}

// ---- Access ----

/** A level of its own, with fresh tokens: no grant or plan card made before it counts under it. */
export const ownAccess = (level: PermissionMode): Access => ({ level, epoch: newEpoch(), revision: newEpoch() });
/** How far a mode lets the CLI act alone, from loosest to strictest. Moving to a higher number stops the turns in flight. */
export const strictness = (mode: Permissions): number => ({ dontAsk: 0, auto: 1, acceptEdits: 2, ask: 3, plan: 4, isolated: 4 })[mode];
export const supportsAntigravity = (mode: Permissions): boolean => mode === 'ask' || mode === 'dontAsk';
/** The locale key of the line that says a mode runs as another one. Only Auto does, on a CLI without it. */
export const fallbackNote = (asked: Permissions, runs: Permissions): string | null => (asked === runs ? null : 'mode.fallback.auto');
/** How little of the web it lets in: a higher number is stricter, and turning it up stops the turns under way. */
export const webStrictness = (web: WebSearch): number => ({ live: 0, cached: 1, off: 2 })[web];

// ---- Settings ----

/** The longest name Faber keeps, in characters. */
export const NAME_LIMIT = 40;
/** The name as Faber keeps it; null when nothing is left, which is how a cleared name is stored. */
export const cleanName = (raw: string): string | null => trimEnd(takeChars(trim(clean(raw)), NAME_LIMIT)) || null;

/**
 * The programs kept out of the AI's sight until the person edits the list: password managers, authenticators, disk encryption
 * and key tools, a finance app, and the system's own sign-in prompts.
 */
export const DEFAULT_OUT_OF_REACH: readonly string[] = [
  '1password.exe', 'bitwarden.exe', 'keepass.exe', 'keepassxc.exe', 'lastpass.exe', 'nordpass.exe', 'proton pass.exe', 'enpass.exe',
  'roboform.exe', 'keeperpasswordmanager.exe', 'keeper password manager.exe', 'authenticator.exe', 'veracrypt.exe', 'kleopatra.exe',
  'qw.exe', 'consent.exe', 'credentialuibroker.exe',
];
export const OUT_OF_REACH_LIMIT = 100;
export const PROGRAM_NAME_LIMIT = 128;
/** The list as Faber keeps it: file names (a pasted path keeps its last part) in lower case, once each, in the person's order. */
export function cleanPrograms(raw: readonly string[]): string[] {
  const kept = new Set<string>();
  for (const entry of raw) {
    // A quote is never part of a Windows file name: a pasted quoted path keeps what lies between them.
    const path = clean(entry).replaceAll('"', '');
    const name = trimEnd(takeChars(trim(path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)).toLowerCase(), PROGRAM_NAME_LIMIT));
    if (name !== '' && kept.size < OUT_OF_REACH_LIMIT) kept.add(name);
  }
  return [...kept];
}

export const DICTATION_WORDS = 60;
export const DICTATION_WORD_LIMIT = 40;
/** The languages the speech models know that Faber's screen offers, plus `auto`. */
export const DICTATION_LANGUAGES: readonly string[] = ['auto', 'en', 'pt', 'es', 'fr', 'de'];
const DICTATION_MODELS: readonly string[] = ['tiny', 'base', 'small', 'medium'];
/** The choices as they may be kept: a language or model Faber does not know is dropped, words are single clean lines. */
export function cleanDictation(dictation: Dictation): Dictation {
  const kept: string[] = [];
  for (const raw of dictation.words ?? []) {
    const word = takeChars(trim(clean(raw)), DICTATION_WORD_LIMIT);
    if (word !== '' && kept.length < DICTATION_WORDS && !kept.some((w) => equalsIgnoringAsciiCase(w, word))) kept.push(word);
  }
  const { language, model } = dictation;
  const device = takeChars(clean(dictation.device ?? ''), 256);
  return {
    ...(language !== undefined && DICTATION_LANGUAGES.includes(language) ? { language } : {}),
    ...(model !== undefined && DICTATION_MODELS.includes(model) ? { model } : {}),
    ...(device ? { device } : {}),
    ...(kept.length ? { words: kept } : {}),
  };
}

export const cleanReplyStyleText = (text: string): string =>
  takeChars(text.replace(/^[\p{White_Space}\p{Cc}]+/u, '').replace(/(?<![\p{White_Space}\p{Cc}])[\p{White_Space}\p{Cc}]+$/u, '').replace(/[^\P{Cc}\n\t]/gu, ''), 400);

/** The shells the terminal setting offers: `auto` is PowerShell 7 when installed, else Windows PowerShell. */
export const TERMINAL_SHELLS: readonly string[] = ['auto', 'pwsh', 'powershell', 'cmd', 'bash', 'zsh', 'fish', 'sh'];
const within = (value: number, least: number, most: number): number => Math.min(Math.max(value, least), most);

/**
 * Every switch with its value: what the screen is sent, and what the engine and the window read. Each default lives here and
 * nowhere else. The file keeps only what the person changed, since saving is a patch.
 */
export const shownSettings = (settings: Settings) => ({
  ...settings,
  userHooks: settings.userHooks ?? false,
  permissions: settings.permissions ?? ('dontAsk' as const),
  notifications: settings.notifications ?? true,
  notificationSound: settings.notificationSound ?? true,
  keepAwake: settings.keepAwake ?? true,
  resumeInterrupted: settings.resumeInterrupted ?? true,
  autostart: settings.autostart ?? false,
  strongerWhenStuck: settings.strongerWhenStuck ?? false,
  seeOtherWindows: settings.seeOtherWindows ?? false,
  programsOutOfReach: settings.programsOutOfReach ?? [...DEFAULT_OUT_OF_REACH],
  terminalShell: settings.terminalShell !== undefined && TERMINAL_SHELLS.includes(settings.terminalShell) ? settings.terminalShell : 'auto',
  terminalFontSize: within(settings.terminalFontSize ?? 13, 10, 24),
  terminalScrollback: within(settings.terminalScrollback ?? 5000, 200, 20_000),
  extensionDevMode: settings.extensionDevMode ?? false,
  extensionReload: settings.extensionReload ?? true,
  profile: settings.profile ?? ('chat' as const),
});
/** Full trust for Faber's own setup: the project agent installs from the catalog without a card. Never sending, publishing, paying or deleting. */
export const faberTrust = (settings: Settings): boolean => settings.faberTrust ?? false;

/** What a launch takes from the settings besides the mode. The web is on for the person's own sessions (R140), and answers are short (R605). */
export const tuningOf = (settings: Settings): Tuning => ({
  web: settings.webSearch ?? 'live',
  summary: settings.reasoningSummary ?? 'default',
  replyStyle: settings.replyStyle ?? 'short',
  replyStyleText: cleanReplyStyleText(settings.replyStyleText ?? ''),
  ...(settings.language === undefined ? {} : { language: settings.language }),
  assumptions: settings.showAssumptions === true,
  apps: settings.mcpApps !== false,
});
