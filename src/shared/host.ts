// The shapes of what the command table answers. A value in memory is its JSON: an absent property is a field the file
// leaves out, and reads as empty, false or none. How each is read and written is in codec/host.ts.
import type { Area, BackgroundList, Choice, ModelProfile, Project, QuotaReading, Role, RunningList, Settings, Status, Summary, ToolBreak, Vendor, VendorUsage } from './model.ts';
import type { ChatGroup } from './store.ts';
import type { PluginPartKind, ReplacementPlan, StorageMoveOutcome, ToolRuntime, ToolTier, UncleanExit } from './projects.ts';
import type { AccountStatus, LocalChoice, LocalStatus, ModelInfo } from './engine.ts';

export type Motion = 'full' | 'reduced' | 'none';

export type AskState = 'pending' | 'allowed' | 'denied' | 'expired' | 'spent';

export interface AgentAsk {
  id: string;
  conversation: string;
  label: 'organize' | 'wake' | 'settings' | 'tools' | 'projects' | 'environments' | 'rewind' | 'panel';
  state: AskState;
}

export interface DictationKit {
  /** The speech kit (the catalog's `faster-whisper`) is installed and intact. */
  installed: boolean;
  /** This computer can install it (a supported system, and the tool that builds its environment is present). */
  available: boolean;
  uv: boolean;
  /** What installing it downloads, in bytes (the kit and its `tiny` model). */
  size: number;
}

export interface DictationModel {
  id: string;
  installed: boolean;
  /** What downloading it takes, in bytes; zero for the model the kit ships. */
  size: number;
  /** The one Faber suggests for this computer. */
  recommended: boolean;
}

export interface DictationStatus {
  kit: DictationKit;
  models: DictationModel[];
  /** What would load now: the person's pick when it is here, else the best installed one for this computer. */
  chosen?: string | null;
  /** What is in memory now, if a worker is alive. */
  loaded?: string | null;
  cores: number;
  freeMb: number;
  /** The microphone the person picked, as the web view named it. */
  device?: string | null;
}

export interface DictationStarted {
  session: string;
  model: string;
  language: string;
  /** The model is below what this language needs and no bigger one is installed. */
  better: boolean;
}

export interface DictationPiece {
  seq: number;
  text: string;
  heard: boolean;
  language: string | null;
}

export interface Effects {
  ambient: boolean;
  texture: boolean;
  glow: boolean;
}

/** The choices behind a look. The saved appearance and the theme file share this shape; only `base` is required. */
export interface Appearance {
  base: string;
  ground?: string;
  accent?: string;
  textFont?: string;
  headingFont?: string;
  textSize?: number;
  density?: number;
  corners?: number;
  motion?: Motion;
  effects?: Effects;
  colors?: Record<string, string>;
}

/** One of the required contrast pairs, measured. */
export interface LookCheck {
  a: string;
  b: string;
  ratio: number;
  min: number;
  pass: boolean;
}

/**
 * What the screen applies: the CSS variables (without the leading `--`), the motion level the user chose, the
 * effect switches, the contrast checks and any notices. `appearance` is the choices with every field filled in
 * from the base, so the screen can show which control is on.
 */
export interface Look {
  vars: Record<string, string>;
  scheme: 'dark' | 'light';
  motion: Motion;
  effects: Effects;
  checks: LookCheck[];
  notices: string[];
  appearance: Required<Omit<Appearance, 'colors' | 'headingFont'>> & Pick<Appearance, 'colors' | 'headingFont'>;
}

/** What `open_theme` hands to the screen: the file's name and its choices. */
export interface ThemeFile {
  name: string;
  base: string;
  ground?: string;
  accent?: string;
  textFont?: string;
  headingFont?: string;
  textSize?: number;
  density?: number;
  corners?: number;
  motion?: Motion;
  effects?: Effects;
  colors?: Record<string, string>;
}

/** What the panel shows of an extension, from its `manifest.json`. */
export interface ExtensionManifest {
  name: string;
  version: string;
}

/** Why a site's sign-ins deserve a second look before they are brought over. */
export type CookieSiteKind = 'money' | 'email' | 'signin';

/** One thing that went wrong on the page, masked. */
export interface PageError {
  /** The page's message, or for a request its address (path only on the page's own host), after its method when not GET. */
  text: string;
  /** Where: the script's path and line (`/src/google.ts:14`), or for a request its status or why it failed. */
  at: string;
  /** A request, not the page's own code. */
  network: boolean;
}

export interface ProblemReport {
  version: string;
  environment: string;
  url: string;
}

export interface CheckResult {
  vendor: Vendor;
  installed: boolean;
  account: AccountStatus;
  canInstall: boolean;
  /** What the tool's latest update stopped from reaching it, read from its start report (`faber_engine::sentinels`). */
  broken?: ToolBreak[];
}

export interface SetupProgressEvent {
  type: 'setup';
  vendor: Vendor;
  step: string;
  error?: string;
  detail?: string;
}

export interface StorageMoveRequest {
  /** The `Faber-storage` folder the person chose when asking: a change of choice since then cancels the move. */
  target: string;
}

/** What Storage shows about moving. */
export interface StorageMove {
  /** Installed tools in the main data folder that a move would take to the chosen folder, and their size. */
  movable: number;
  movableBytes: number;
  /** A move waits for the next start. */
  pending: boolean;
  /** What the originals kept from moves take; None when it could not be read. */
  oldBytes: number | null;
  /** What the originals waiting to go back to their place take; absent when there are none. Faber never deletes them. */
  heldBytes?: number;
  /** How the last move ended. */
  last: StorageMoveOutcome | null;
}

/** Where Faber is and what waits there, for Storage. */
export interface PlaceStatus {
  /** The folder that holds everything of Faber's; for the usual place its data folder. */
  folder: string;
  /** The person chose it. */
  custom: boolean;
  /** Whether this Faber can be moved: an installed one, or one that runs from its sources on the usual data. */
  movable: boolean;
  /** The installed program's folder; null when nothing of it can go along. */
  program: string | null;
  /** The old places not deleted yet. */
  old: { folder: string; bytes: number }[];
  /** How the last move ended, until the next one. */
  last: { at: number; stopped: string | null; detail: string | null } | null;
}
/** What a move takes and whether it fits. */
export interface PlacePlan {
  folder: string;
  files: number;
  bytes: number;
  free: number;
  enough: boolean;
}

/** A move's progress for the screen while Faber starts: item `number` of `total`, `copied` of its `bytes`. */
export interface StorageMoveProgress {
  number: number;
  total: number;
  copied: number;
  bytes: number;
  done: boolean;
}

export interface StorageChoiceSaved {
  folder: string | null;
  roots: string[];
}

export interface StorageChoice {
  folder: string;
  custom: boolean;
  locked: boolean;
  notice: 'reason.storage.default' | 'reason.storage.unreadable' | null;
  ask: boolean;
}

/**
 * What `state` answers: the engine's state, with the look of the saved appearance (the screen applies it before it renders),
 * the models this account can use, and the version running.
 */
export interface AppState {
  gitReason?: 'reason.git_missing';
  background?: BackgroundList;
  conversations: Summary[];
  projects: Project[];
  groups?: ChatGroup[];
  vendors: Vendor[];
  /** The models on this PC a conversation may pick; none while the program that drives them is missing. */
  localModels?: LocalChoice[];
  /** What the one that is loaded does now, for a window that opens after it said so. */
  localStatus?: LocalStatus;
  settings: Settings;
  /** The running list as last emitted, with its revision. */
  running: RunningList;
  /**
   * The latest reading of each vendor's quota windows, with the time each resets. The screen decides which count as
   * expired; the engine reports what the CLIs said.
   */
  quotas: QuotaReading[];
  usage?: VendorUsage[];
  /** The previous run ended unexpectedly: shown once as a calm home note until dismissed. */
  uncleanExit?: UncleanExit;
  look: Look;
  models: ModelInfo[];
  antigravityModels?: ModelInfo[];
  /** What each model scored, for the model menu; an alias runs the version named here (`router::pinned`). */
  profiles?: ModelProfile[];
  version: string;
  storageChoice?: StorageChoice;
}

/** What `save_settings` answers: the settings as stored, and the look computed from the stored appearance. */
export interface SavedSettings {
  settings: Settings;
  look: Look;
}

/** How the AI uses a skill: it chooses when, it reads it in every conversation, or never. */
export type SkillMode = 'auto' | 'always' | 'off';
/** What a row says of a skill the person wrote, or of their version of a catalog one. */
export interface OwnSkillRow {
  /** What the person called it; empty for a version of a catalog skill. */
  name: string;
  /** Missing while it is what the original says. */
  use?: string;
  /** A version of a catalog skill; otherwise the person wrote it whole. */
  copy: boolean;
  /** The original is another than the one theirs came from: here already, or waiting to be downloaded. */
  original?: 'changed' | 'waiting';
  versions: OwnSkillVersion[];
}
export interface OwnSkillVersion {
  digest: string;
  at: number;
}

/** The files of a skill, and one of them as text. */
export interface SkillReading {
  files: { path: string; size: number }[];
  path: string;
  /** None for what is not text or is too large to show. */
  text?: string;
  /** Of its instructions (`SKILL.md`): when to use it, and what follows the front matter. */
  use?: string;
  body?: string;
}
/** A skill as an AI wrote or changed it: words the person reads, and nothing any session is given until they accept it. */
export interface SkillProposal {
  name: string;
  use: string;
  body: string;
  /** What it did, in a sentence or two for the person. */
  note: string;
}
/** What the person saves of a skill of theirs. */
export interface SkillEdit {
  /** Missing for a new one. */
  id?: string;
  /** The version it was opened at (a digest; null for the original), so two windows never undo each other. */
  base?: string | null;
  name: string;
  use: string;
  body: string;
  /** Other files, by path: their text, or null for one to take out. */
  files?: Record<string, string | null>;
}
/** One an agent left for the person from a conversation. */
export interface SkillDraft extends SkillProposal {
  id: string;
  /** The skill it changes; missing for a new one. */
  skill?: string;
  /** The version it was written from: what the person changed meanwhile is never lost to it. */
  base?: string;
  at: number;
  conversation?: string;
}

/** One the person took out of use, while it can still come back. */
export interface RemovedSkill {
  id: string;
  /** Empty for a version of a catalog skill. */
  name: string;
  at: number;
}

/** One row of the list: the catalog's entry and whether this computer has it. */
export interface ToolRow {
  id: string;
  cliName?: string | null;
  job: string;
  tier?: ToolTier;
  license: string;
  repo: string;
  home: string;
  installed: boolean;
  hasCopy?: boolean;
  removedEnabled?: boolean;
  /** An engine key explaining why a present item needs reinstalling. */
  status?: string | null;
  /** The copy is one Faber checked before: it works as it is, and `status` only offers the newer one. */
  older?: boolean;
  enabled?: boolean;
  version?: string;
  nodeAvailable?: boolean;
  /** A tool server (an npm package Node runs) rather than a skill. */
  server: boolean;
  pluginParts?: PluginPartRow[];
  claudePluginsAvailable?: boolean;
  requiresNode?: boolean;
  runtime?: ToolRuntime | null;
  uvAvailable?: boolean;
  runtimeAvailable?: boolean;
  runtimeFits?: boolean;
  runtimeDownloadSize?: number;
  /** For a skill: how the AI uses it, and the projects where that differs. */
  mode?: SkillMode;
  modes?: Record<string, SkillMode>;
  own?: OwnSkillRow;
  /** Who installed the copy Faber holds, when the install log still says so; none means unknown and shows nothing. */
  installedBy?: InstallOrigin;
}

/**
 * The conversation whose agent installed an item (none: the person, from this screen), and whether Full access let the
 * agent skip the card.
 */
export interface InstallOrigin {
  conv?: string;
  fullAccess: boolean;
}

/** Items that work well together, installed and removed as one; their order is the one they are shown in. */
export interface ToolKit {
  id: string;
  items: string[];
}

/** One unchecked public hit for the open shelf: no install path, link or instruction comes with it. */
export interface OpenHit {
  id: string;
  source: string;
  installs: number;
  server: boolean;
}

export interface PluginPartRow {
  id: string;
  kind: PluginPartKind;
}

export interface PreparedReplacement {
  plan: ReplacementPlan;
  from: string;
  to: string;
  enabled: boolean;
}

/**
 * A text in two forms, as the screen sends it: `one` for a count of 1 and `other` for any other count. That is what
 * `Intl.PluralRules` picks in all five languages for counts of 1 and more.
 */
export interface Plural {
  one: string;
  other: string;
}

/**
 * The words the shell shows by itself, which the screen sends whenever the language changes. They stay here, so a
 * closed window still has them, and on disk, so a Faber started hidden has them too.
 */
export interface ShellTexts {
  open: string;
  quit: string;
  /** The tooltip while something runs, with `{n}` for the count: "Faber: {n} running". */
  running: Plural;
  /** Added to it while something needs the user, with `{n}`: ", {n} needs you". */
  needsYou: Plural;
  /** The notification, with `{title}` for the conversation: "{title} needs you". */
  notify: string;
  /** The notification for several requests held back in one turn, with `{title}` and `{n}`: "{title}: {n} requests need you". */
  notifyMany: string;
  /**
   * The notification when "keep going" stops by itself, by reason (the last part of `reason.keepGoing.*`), with
   * `{title}` and `{ai}`: "{title}: kept going until nothing was left".
   */
  stopped: Record<string, string>;
  /** Asked before Quit while something runs: it stops with Faber. */
  quitAsk: string;
  /** The button that cancels that question and lets the work go on. */
  quitKeep: string;
  /** The note after the window closes while something runs: Faber stays in the tray. */
  closedNote: string;
}

/** What a conversation that called `mark_waiting` waits for. */
export interface ViewWaitingOn {
  ids: string[];
  note: string;
  since: number;
  until: number;
  problem?: string;
}

/** One conversation in a list. */
export interface ConversationRow {
  id: string;
  title: string;
  area: Area;
  projectId?: string;
  /** The conversation whose AI started this one. */
  startedBy?: string;
  /** The first conversation of its family: an AI acts freely within its own. */
  family: string;
  state: 'working' | 'waiting' | 'idle' | 'concluded' | 'ended' | 'interrupted' | 'stopped' | 'failed' | 'new';
  waitingOn?: ViewWaitingOn;
  childChoice?: Choice;
  childLine?: string;
  /** How its last run ended, while the person has not opened it since (`done`, `needsYou`, `failed`). */
  ended?: unknown;
  archived: boolean;
  pinned: boolean;
  keepGoing: boolean;
  /** Milliseconds since the Unix epoch. */
  updatedAt: number;
}

/** A message without what only the screen draws. */
export interface ViewMessage {
  id: string;
  role: Role;
  text: string;
  at: number;
  vendor?: Vendor;
  model?: string;
  status?: Status;
  error?: string;
  /** Each tool's recorded result, including the command's exit code when known. */
  tools?: ViewStep[];
}

export interface ViewStep {
  name: string;
  ok?: boolean;
  exitCode?: number;
  declined?: boolean;
  interrupted?: boolean;
}

/** The AI's own conclusion, from the closing box of its latest reply that has one. */
export interface ViewConclusion {
  messageId: string;
  at: number;
  /** What is now true, then what is not done or not verified. */
  recap: string;
  /** The whole request is finished and verified. */
  done: boolean;
  ask?: string;
}

/** One conversation as an AI reads it. */
export interface ConversationRead {
  id: string;
  title: string;
  state: 'working' | 'waiting' | 'concluded' | 'ended' | 'interrupted' | 'stopped' | 'failed' | 'new';
  waitingOn?: ViewWaitingOn;
  projectId?: string;
  /** How many messages it has; `messages` holds the selected ones. */
  count: number;
  /** Number of the first message returned by a numbered read. */
  first?: number;
  messages: ViewMessage[];
  conclusion?: ViewConclusion;
  /** The reply Faber was closed under, which `continue_closed` goes on with. */
  interruptedTurn?: string;
}
