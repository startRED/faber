// Who may send which command (R499). Every caller goes through the same rule, in the engine, before a command runs: the
// screen, the command line and the AI's own tools alike. A command's reach is written beside it in the table; this decides
// it for one caller.
//
// An AI that Faber started acts freely on its own family (the conversation it works in, the one that started it and every
// conversation started from them), reads and organizes anything, and needs the person's yes for the rest. Signing in,
// answering a card, granting a folder, raising permissions, money, security settings and deleting for good stay with the
// person on the screen, whoever asks (R585).
import type { Reach } from '../contract/command.ts';
import type { PermissionMode } from '../shared/model.ts';

/** Who sends a command. `person` is someone at a terminal, or a program of theirs that Faber did not start. */
export type Caller =
  | { kind: 'screen' }
  | { kind: 'person' }
  /** An AI that Faber started. With no conversation it has no family of its own. */
  | { kind: 'agent'; conversation?: string | null };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Only what the arguments themselves hold, never what every object inherits. */
const own = (v: Json, key: string): unknown => (Object.hasOwn(v, key) ? v[key] : undefined);

/** The settings only the person changes on the screen, even through `save_settings`. */
export const PERSON_SETTINGS: readonly string[] = [
  'automationsOff',
  'permissions',
  'userHooks',
  'faberTrust',
  'grantsEpoch',
  'permissionsRevision',
  'beforePlan',
  'blockedHosts',
  'previews',
  'autostart',
  'seeOtherWindows',
  'programsOutOfReach',
  // Apps of tool servers ask the person before they change anything; whether they run at all is the person's too.
  'mcpApps',
  // Voice is the person's alone: its words steer what the recogniser writes and its model costs memory.
  'dictation',
  'terminalShell',
  'terminalFontSize',
  'terminalScrollback',
  // Extension code runs in the developer profile only when the person turns it on (R577).
  'extensionDevMode',
  'extensionReload',
  'browserExtensions',
];

export const SCREEN_ONLY = 'error.reach.screen';
export const PERSON_ONLY = 'error.reach.person';
export const ASK_PERSON = 'error.reach.ask';
export const BAD_ARGS = 'error.host.badArgs';
/** An agent in Plan or Isolated, which change nothing, asked for a command that is not a read (R585). */
export const READ_ONLY = 'error.reach.readOnly';

/** The id of computer control, which only the person switches on. */
const COMPUTER = 'computer-control';

export type TargetFound = { id: string | undefined } | { refusal: string };
/**
 * The conversation a command names at `pointer`, walking object by object. A step that is there but is not an object, or a
 * name that is not text, is refused; one that is absent or null names no existing conversation.
 */
export const targetOf = (args: unknown, pointer: string): TargetFound => {
  let at = args;
  for (const step of pointer.split('/').slice(1)) {
    if (!isObject(at)) return { refusal: BAD_ARGS };
    at = own(at, step);
    if (at === undefined || at === null) return { id: undefined };
  }
  return typeof at === 'string' ? { id: at } : { refusal: BAD_ARGS };
};

/** What switches computer control on names a tool at this pointer. */
const turnsOn = (command: string, args: unknown): string | undefined => {
  if (command === 'tools_install' || command === 'tools_restore') return '/id';
  if (command === 'tools_replace') return '/plan/item/id';
  if (command === 'tools_set_enabled' && !(isObject(args) && own(args, 'enabled') === false)) return '/id';
  return undefined;
};

/**
 * Why `caller` may not send `command` with `args` (an error key), or undefined when it may. `family` gives the first
 * conversation of a conversation's family, undefined for one that does not exist.
 */
export const refusalOf = (caller: Caller, command: string, spec: { reach: Reach; conversation?: string }, args: unknown, family: (id: string) => string | undefined): string | undefined => {
  if (caller.kind === 'screen') return undefined;
  const at = turnsOn(command, args);
  if (at) {
    const target = targetOf(args, at);
    if (!('id' in target) || target.id === undefined) return BAD_ARGS;
    if (target.id === COMPUTER) return PERSON_ONLY;
  }
  if (spec.reach === 'screen') return SCREEN_ONLY;
  if (spec.reach === 'person') return PERSON_ONLY;
  const given = isObject(args) ? args : {};
  if (command === 'save_settings') {
    const patch = own(given, 'patch') ?? {};
    if (!isObject(patch)) return BAD_ARGS;
    if (PERSON_SETTINGS.some((field) => Object.hasOwn(patch, field))) return PERSON_ONLY;
  }
  // A conversation's own level is the person's alone, also the one a new conversation starts with (board F08).
  if (command === 'send' && (own(given, 'access') ?? null) !== null) return PERSON_ONLY;
  if (caller.kind === 'person' || spec.reach === 'free') return undefined;
  if (spec.reach === 'ask') return ASK_PERSON;
  const target = targetOf(args, spec.conversation ?? '/id');
  if ('refusal' in target) return target.refusal;
  if (target.id === undefined) return undefined;
  const mine = caller.conversation ? family(caller.conversation) : undefined;
  return mine !== undefined && mine === family(target.id) ? undefined : ASK_PERSON;
};

/**
 * The settings that spend the person's quota or widen what the AI does in every conversation: `save_settings` touching one
 * keeps its card even in Full access.
 */
export const CARD_SETTINGS: readonly string[] = [
  'webSearch',
  'defaultModel',
  'reasoningSummary',
  'strongerWhenStuck',
  'resumeInterrupted',
  'replyStyle',
  'replyStyleText',
  'userName',
];

/** What a command in Full access acts on, for the caller's family to be checked against. */
export type Acted = { conversation: string } | { background: string };

/**
 * What an `ask` command does in Full access (R587): `card` keeps its request card as in every other mode; `runs` runs at
 * once; a pointer runs at once when what it names is the caller's own. A command not listed keeps its card: permanent
 * deletions, turns that spend quota, what other conversations read as their own, installs, and what stops running work.
 */
export const inFullAccess = (command: string, args: unknown): 'card' | 'runs' | { conversationAt: string } | { backgroundAt: string } => {
  switch (command) {
    case 'show_panel':
    case 'show_project':
      return 'runs';
    case 'save_settings': {
      const patch = isObject(args) ? own(args, 'patch') : undefined;
      return isObject(patch) && CARD_SETTINGS.some((field) => Object.hasOwn(patch, field)) ? 'card' : 'runs';
    }
    case 'move_to_project':
    case 'show_file':
    case 'show_conversation':
      return { conversationAt: '/id' };
    case 'rewind_restore':
    case 'rewind_redo':
      return { conversationAt: '/request/conversationId' };
    case 'stop_background':
      return { backgroundAt: '/id' };
    default:
      return 'card';
  }
};

/** Whether a conversation is in Full access: the stored mode is, and a session runs in it in that mode. */
export const fullAccess = (stored: PermissionMode, live: PermissionMode | undefined): boolean => stored === 'dontAsk' && live === 'dontAsk';

/**
 * Whether a refusal gives way to the calling conversation's mode (R587): in Full access an `ask` command from that
 * conversation's own agent runs at once, and the conversation says so. `full` is the mode the engine holds, never anything
 * the agent sends. Nothing else ever follows the mode.
 */
export const followsMode = (caller: Caller, command: string, reach: Reach, args: unknown, refusal: string, full: boolean, mine: (acted: Acted) => boolean): boolean => {
  if (!full || refusal !== ASK_PERSON || reach !== 'ask' || caller.kind !== 'agent' || !caller.conversation) return false;
  const what = inFullAccess(command, args);
  if (typeof what === 'string') return what === 'runs';
  const target = targetOf(args, 'conversationAt' in what ? what.conversationAt : what.backgroundAt);
  if (!('id' in target) || target.id === undefined) return false;
  return mine('conversationAt' in what ? { conversation: target.id } : { background: target.id });
};

/**
 * The first conversation of `id`'s family, following who started each one. `startedBy` answers undefined for one that does
 * not exist and null for one a person started. A loop or a missing starter ends the walk where it is.
 */
export const familyRoot = (id: string, startedBy: (id: string) => string | null | undefined): string | undefined => {
  if (startedBy(id) === undefined) return undefined;
  let at = id;
  for (let i = 0; i < 64; i++) {
    const parent = startedBy(at);
    if (!parent || startedBy(parent) === undefined) break;
    at = parent;
  }
  return at;
};
