import { invoke, listen } from './shell.ts';
import type { OwnServer as OwnServerSaved } from '../src/shared/model.ts';
import type { MemoryEdit as SentEdit } from '../src/shared/store.ts';
import type { ChangeList as StoredChanges, VisualAnswer as StoredAnswer, VisualVersion as StoredVersion } from '../src/shared/projects.ts';
import type {
  Area, BackgroundList, ChildWords, Choice, CliSession, AgentCommand as Command, Conversation, Effort, Message,
  OwnServerView as OwnServer, PermissionMode, Project, ProjectLimits, ProjectResultsView, Results, ReviewFinding,
  RewindPoint, Settings, SiteTabs, ToolUse, Vendor, Versions, VisualPiece, WebSearch,
} from '../src/shared/model.ts';
import type {
  Attachment, ChatGroup, GlobalMemoryCategory, GlobalMemoryView, LocalModel, LocalOffer, LocalVersion, MemoryList, ModelInstruction,
  MessageSearch, RecentsView, StorageUsage, TranscriptEntry,
} from '../src/shared/store.ts';
import type {
  AnswerChangePatch, AnswerChanges, ChangePatch, FileView, GoalsView, McpServerList, Mention, PrView,
  ProjectSettingsState, ProjectSkillList, ProofView, RewindPreview, RewindRedoInfo, RewindRedoRequest, RewindRequest,
  OutsideBrought, OutsideTool, RewindResult, ToolInventoryList,
} from '../src/shared/projects.ts';
import type {
  AnswerPage, Aside, HookPreview, InstructionFile, LessonChange, LessonList, LessonOutcome, LocalModelsView, LocalUse, McpAppView, ProjectAtlas, Room,
  RunAppOutput, RunAppView, SendRequest, TerminalOpened,
} from '../src/shared/engine.ts';
import type {
  AgentAsk, AppState, Appearance, CheckResult, DictationStatus, Look, OpenHit, PageError, SavedSettings, ShellTexts,
  PlacePlan, PlaceStatus, RemovedSkill, SkillDraft, SkillEdit, SkillMode, SkillProposal, SkillReading, StorageChoice, StorageMove, ThemeFile, ToolKit, ToolRow,
} from '../src/shared/host.ts';
import type {
  PieceValue,
} from '../src/shared/pieces.ts';
import type {
  AppEvent, CookieProfile, CookieSite, Failure, SiteExtension, SitePick, SiteTabStep, UpdateStatus,
} from '../src/shared/screen.ts';

// The shapes live in src/shared, one set for the screen and the engine; these are the names the screen knows them by.
export type {
  Area, BackgroundCommand, BackgroundList, Change, ChangedLine, Checks, ChecksState, ChildWords, Choice, CliSession,
  AgentCommand as Command, ContextFill, ContextPart, Conversation, Dictation as DictationPrefs, Effort, Ended,
  Experience, FaberAct, Actor as FaberActor, Follow, FollowState, GuardFact, HelperTeam, Image, LessonNote, Message,
  ModelProfile, OwnServerView as OwnServer, Parked, Part, Permission, PermissionMode, PieceData, Plan, PlanCount,
  PlanPart, PlanStep, Profile, Project, ProjectLimits, ProjectResultsView, Proof, QueuedTurn, QuotaReading,
  ReasoningSummary, ReplyStyle, Results, ReviewFinding, ReviewRound, RewindCoverage, RewindCursor, RewindPoint,
  RunStateName, RunningItem, RunningList, SentPart, Settings, SiteTab, SiteTabs, Stall, Status, Stuck, Summary,
  TeamMessage, ToolBreak, ToolUse, Vendor, VendorUsage, VersionAt, Versions, VisualPiece, WaitingOn, WebSearch,
  WindowUsage, WorkCopy, WrapUp,
} from '../src/shared/model.ts';
export type {
  Attachment, ChatGroup, EnvironmentView, FolderView, GlobalMemoryCategory, GlobalMemoryView, GlobalPreference,
  GlobalPromotionCandidate, Lesson, LessonState, LocalMeasured, LocalModel, LocalOffer, LocalVersion, MappedNote, MemoryEntry,
  MemoryFile, MemoryList, MessageHit, MessageSearch, ModelInstruction, RecentsView, StorageUsage, TranscriptEntry,
} from '../src/shared/store.ts';
export type {
  AnswerChangePatch, AnswerChanges, ChangePatch, FileChange, FileView, GoalRow, GoalsView, McpServerList, McpServerRow,
  Mention, PrView, ProjectSettingsState, ProjectSkill, ProjectSkillList, ProofView, RewindPreview, RewindRedoInfo,
  RewindRedoRequest, RewindRequest, RewindResult, StorageMoveOutcome, OutsideBrought, OutsideTool, ToolInventoryList,
} from '../src/shared/projects.ts';
export type {
  AccountStatus, AnswerPage, Aside, HookPreview, LessonChange, LessonList, LessonOutcome, InstructionFile, LocalChoice, LocalDownload,
  LocalModelsView, LocalStatus, LocalUse, McpAppView, ModelInfo, ProjectAtlas, Room, RunAppOutput, RunAppView, SendRequest,
  TerminalOpened,
} from '../src/shared/engine.ts';
export type {
  AgentAsk, AppState, Appearance, LookCheck as Check, CheckResult, DictationStatus, Effects, Look, Motion, OpenHit,
  PageError, PlacePlan, PlaceStatus, Plural, SavedSettings, SetupProgressEvent, ShellTexts, StorageChoice, StorageMove, StorageMoveProgress,
  RemovedSkill, SkillDraft, SkillEdit, SkillMode, SkillProposal, SkillReading, ThemeFile, ToolKit, ToolRow,
} from '../src/shared/host.ts';
export type {
  PieceValue,
} from '../src/shared/pieces.ts';
export type {
  AppEvent, CookieProfile, CookieSite, Failure, HeardMessage, SameTool, SiteExtension, SitePick, SiteTabStep,
  UpdateStatus,
} from '../src/shared/screen.ts';

/** The level a model starts at; the engine keeps the same default (`Effort` in engine-core/src/router.rs). */
export const DEFAULT_EFFORT: Effort = 'medium';

/** What the agent must fix (engine `Row::blocks`): what a person would notice, and P0 or P1 problems; a row with no severity blocks. */
export const findingBlocks = (f: ReviewFinding): boolean => !!f.visible || !f.severity || f.severity === 'P0' || f.severity === 'P1';
/** `view` is a `show_view` drawing opened in the pane; nothing is stored for it, and `call` is the call it is read from. */
export type VisualVersion = Omit<StoredVersion, 'kind'> & { kind: StoredVersion['kind'] | 'view'; call?: ToolUse };
export type VisualAnswer = Omit<StoredAnswer, 'versions'> & { versions: VisualVersion[] };

// The shapes the look engine sends and takes (src-tauri/src/look.rs). The screen never computes a colour.
/** What a deleted conversation's copy would take with it: `files` names a few, when there are any, and `changes` says that
 *  work on the project goes too, not only files git ignores. */
export interface Unsaved {
  files?: string;
  changes?: boolean;
}

/** Every mode the engine runs; what a person is offered is `accessChoices`. */
export const PERMISSION_MODES: PermissionMode[] = ['ask', 'acceptEdits', 'plan', 'auto', 'dontAsk'];
/** The four access levels a person picks (board F08), strictest first. Accept edits is no longer offered; a stored one is
 * listed while it is the current choice, so nothing changes what the CLI may do until the person picks again. */
export const ACCESS_LEVELS: PermissionMode[] = ['plan', 'ask', 'auto', 'dontAsk'];
export const accessChoices = (current: PermissionMode): PermissionMode[] => (ACCESS_LEVELS.includes(current) ? ACCESS_LEVELS : [...ACCESS_LEVELS, current]);
const MODE_RANK: Record<PermissionMode, number> = { dontAsk: 0, auto: 1, acceptEdits: 2, ask: 3, plan: 4 };
const WEB_RANK: Record<WebSearch, number> = { live: 0, cached: 1, off: 2 };
/** Whether a save narrows what the AI may do: the engine stops the replies under way for it (the ranks are the engine's). */
export const stricterPick = (patch: { permissions?: PermissionMode; webSearch?: WebSearch }, saved: { permissions?: PermissionMode; webSearch?: WebSearch }): boolean =>
  (patch.permissions !== undefined && MODE_RANK[patch.permissions] > MODE_RANK[saved.permissions ?? 'dontAsk']) ||
  (patch.webSearch !== undefined && WEB_RANK[patch.webSearch] > WEB_RANK[saved.webSearch ?? 'live']);

/** What the form saves: a program (`command`) or a web address (`url`). An empty value keeps the saved one. */
export type OwnServerDraft = Required<Omit<OwnServerSaved, 'revision'>>;

/** `failed`: the list could not be read at all (a folder that moved, git that did not answer): not "more files to come". */
/** `failed`: the list could not be read; `'gone'`: because the conversation's copy is no longer on disk. */
export type ChangeList = StoredChanges & { failed?: boolean | 'gone' };

/** The words the shell shows by itself. Counts are `{n}` and the conversation is `{title}`; the shell fills them. */
/** Why "keep going" stops by itself: the last part of the engine's `reason.keepGoing.*` keys. */
export const STOPS = ['done', 'silent', 'asked', 'failed', 'cap', 'pace', 'quota', 'billed', 'goal', 'stage', 'decision'] as const;

// Names this load of the screen to the shell's browser pane: a request of any other load (a screen that went away) is ignored.
const LOAD = crypto.getRandomValues(new Uint32Array(1))[0];

// Typed calls into the engine (the commands registered in src-tauri/src/main.rs and src-tauri/src/setup.rs).
/** `text` null deletes the entry. */
export type MemoryEdit = Omit<SentEdit, 'text'> & { text: string | null };

export const api = {
  state: () => invoke<AppState>('state'),
  results: (id: string) => invoke<Results | null>('results', { id }),
  projectResults: (projectId: string) => invoke<ProjectResultsView>('project_results', { projectId }),
  asks: () => invoke<AgentAsk[]>('asks'),
  answerAsk: (id: string, allow: boolean) => invoke<boolean>('answer_ask', { id, allow }),
  createChatGroup: (name: string) => invoke<ChatGroup>('create_chat_group', { name }),
  saveChatGroup: (id: string, name?: string, instructions?: string) => invoke<ChatGroup>('save_chat_group', { id, name, instructions }),
  addChatGroupFiles: (id: string, files: Attachment[]) => invoke<ChatGroup>('add_chat_group_files', { id, files }),
  removeChatGroupFile: (id: string, fileId: string) => invoke<ChatGroup>('remove_chat_group_file', { id, fileId }),
  removeChatGroup: (id: string) => invoke<void>('remove_chat_group', { id }),
  moveChatToGroup: (conversationId: string, groupId?: string) => invoke<void>('move_chat_to_group', { conversationId, groupId }),
  newGroupChat: (groupId: string) => invoke<Conversation>('new_group_chat', { groupId }),
  backgroundCommands: () => invoke<BackgroundList>('background_commands'),
  stopBackground: (id: string) => invoke<void>('stop_background', { id }),
  open: (id: string) => invoke<Conversation | null>('open', { id }),
  startTemporaryChat: () => invoke<string>('start_temporary_chat'),
  closeChat: (id: string) => invoke<void>('close_chat', { id }),
  startCard: (id: string) => invoke<string | null>('start_card', { id }),
  messagesBefore: (id: string, messageId: string) => invoke<Message[] | null>('messages_before', { id, messageId }),
  /** `access` is the level a new conversation starts with (board F08). */
  send: (req: SendRequest, access?: PermissionMode) => invoke<string>('send', { req, access: access ?? null }),
  forgetGrant: (id: string, tool: string) => invoke<void>('forget_grant', { id, tool }),
  setAccess: (id: string, level: PermissionMode) => invoke<PermissionMode>('set_access', { id, level }),
  branch: (req: { conversationId: string; messageId: string; text: string; choice: Choice }) => invoke<string>('branch', { req }),
  cliSessions: (projectId: string) => invoke<CliSession[]>('cli_sessions', { projectId }),
  pickUp: (projectId: string, session: CliSession) => invoke<string>('pick_up', { projectId, session }),
  branchHere: (conversationId: string, messageId: string) => invoke<string>('branch_here', { conversationId, messageId }),
  versions: (id: string) => invoke<Versions[]>('versions', { id }),
  visualAnswers: (id: string, messageId?: string, block?: number) => invoke<VisualAnswer[]>('visual_answers', { id, messageId, block }),
  visualPolicy: () => invoke<boolean>('visual_policy'),
  visualOpen: () => invoke<string>('visual_open'),
  visualPage: (id: string, revision: number, document: string, offline?: boolean, csp?: { connect: string[]; resource: string[] }) => invoke<{ url: string; live: boolean }>('visual_page', { id, revision, document, offline, csp }),
  toolDetail: (id: string, callId: string) => invoke<unknown>('tool_detail', { id, callId }),
  visualClose: (id: string) => invoke<void>('visual_close', { id }),
  visualPieces: (id: string, messageId: string) => invoke<VisualPiece[]>('visual_pieces', { id, messageId }),
  savePieceValue: (id: string, messageId: string, block: number, value: PieceValue) => invoke<void>('save_piece_value', { id, messageId, block, value }),
  warm: (req: { conversationId?: string; area: Area; projectId?: string; choice: Choice }) => invoke<void>('warm', { req }),
  routeDraft: (req: { conversationId?: string; area: Area; projectId?: string; choice: Choice }, text: string) =>
    invoke<void>('route_draft', { req, text }),
  /** Settings > Accounts and limits: Auto forgets what it learned from the answers redone or kept on this PC. */
  forgetAutoLearned: () => invoke<void>('forget_auto_learned'),
  interrupt: (id: string) => invoke<void>('interrupt', { id }),
  keepGoing: (id: string, on: boolean) => invoke<void>('keep_going', { id, on }),
  /** The conversation's model chip changed: the engine keeps it, so every later turn uses it, Faber's own too. */
  setChoice: (id: string, choice: Choice) => invoke<void>('set_choice', { id, choice }),
  /** The person has the conversation open on a visible window: the done card and the dot of its last run go. */
  seen: (id: string) => invoke<void>('seen', { id }),
  followUp: (id: string, file: string, dismiss: boolean) => invoke<void>('follow_up', { id, file, dismiss }),
  /** Archives a conversation, or brings an archived one back. */
  archive: (id: string, on: boolean) => invoke<void>('archive', { id, on }),
  pin: (id: string, on: boolean) => invoke<void>('pin', { id, on }),
  requestDeliveries: (id: string, request: string) => invoke<{ path: string; state: 'current' | 'changed' | 'unavailable' | 'superseded'; newerAt?: number | null; proof?: { kind: 'check' | 'inspection'; ended: number } | null }[]>('request_deliveries', { id, request }),
  continueProjectSummary: (sourceId: string, sourceMessage: string, projectId: string, summary: string, choice: Choice) =>
    invoke<string>('continue_project_summary', { sourceId, sourceMessage, projectId, summary, choice }),
  moveToProject: (id: string, projectId: string) => invoke<Conversation>('move_to_project', { id, projectId }),
  answer: (id: string, turnId: string, requestId: string, allow: boolean, always = false) =>
    invoke<void>('answer', { id, turnId, requestId, allow, always }),
  approvePlan: (id: string, turnId: string, requestId: string, mode?: PermissionMode, plan?: string) => invoke<void>('approve_plan', { id, turnId, requestId, mode: mode ?? null, plan: plan ?? null }),
  /** The person read the requests held back in a reply: it leaves the "needs you" list. */
  parkedSeen: (id: string, turnId: string) => invoke<void>('parked_seen', { id, turnId }),
  continueClosed: (id: string, turnId: string) => invoke<void>('continue_closed', { id, turnId }),
  /** The choices for a question the assistant asked: each question's text to the label picked (several joined by a comma). */
  answerQuestion: (id: string, turnId: string, requestId: string, answers: Record<string, string>) =>
    invoke<void>('answer_question', { id, turnId, requestId, answers }),
  searchMessages: (query: string, area: Area) => invoke<MessageSearch>('search_messages', { query, area }),
  promptHistory: (conversationId: string | undefined, area: Area, projectId?: string, signal?: AbortSignal) => {
    if (signal?.aborted) return Promise.resolve([]);
    const requestId = crypto.randomUUID();
    const args = { requestId, conversationId, area, projectId };
    const cancel = () => { void invoke<string[]>('prompt_history', { ...args, cancel: true }).catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    return invoke<string[]>('prompt_history', args).finally(() => signal?.removeEventListener('abort', cancel));
  },
  rename: (id: string, title: string) => invoke<void>('rename', { id, title }),
  exportConversation: (id: string, words: { you: string; auto: string; attachments: string; files: string; view: string }) => invoke<boolean>('export_conversation', { id, words }),
  showDamagedConversation: (id: string) => invoke<void>('show_damaged_conversation', { id }),
  removeDamagedConversation: (id: string) => invoke<void>('remove_damaged_conversation', { id }),
  /** Pending rewind recovery always refuses deletion; `discard` only overrides `error.copy.unsaved`, whose detail names files and whose data is the rest of `Unsaved`. */
  remove: (id: string, discard = false) => invoke<void>('remove', { id, discard }),
  removeQueued: (id: string, turnId: string) => invoke<void>('remove_queued', { id, turnId }),
  editQueued: (id: string, turnId: string, text: string) => invoke<void>('edit_queued', { id, turnId, text }),
  /** `cut` stops the reply under way first; the other waiting messages stay as they were. */
  sendQueued: (id: string, turnId: string, cut?: boolean) => invoke<void>('send_queued', { id, turnId, cut }),
  timeQueued: (id: string, turnId: string, after: boolean) => invoke<void>('time_queued', { id, turnId, after }),
  moveQueued: (id: string, turnId: string, up: boolean) => invoke<void>('move_queued', { id, turnId, up }),
  sentText: (id: string, text: string) => invoke<string>('sent_text', { id, text }),
  childWords: (id: string, callId: string) => invoke<ChildWords[]>('child_words', { id, callId }),
  childTranscript: (id: string, callId: string, page: number) => invoke<TranscriptEntry[]>('child_transcript', { id, callId, page }),
  stopHelper: (id: string, callId: string) => invoke<void>('stop_helper', { id, callId }),
  tellHelper: (id: string, callId: string, text: string) => invoke<void>('tell_helper', { id, callId, text }),
  /** `@` in the composer: the working folder's entries that match `query`, at most 50; a new chat has none. */
  mentions: (id: string | undefined, projectId: string | undefined, query: string) => invoke<Mention[]>('mentions', { id, projectId, query }),
  dictationStatus: (appLanguage: string) => invoke<DictationStatus>('dictation_status', { appLanguage }),
  dictationStart: (appLanguage: string, hints: string[]) => invoke<{ session: string; model: string; language: string; better: boolean }>('dictation_start', { appLanguage, hints }),
  dictationPiece: (session: string, seq: number, pcm: string) => invoke<{ seq: number; text: string; heard: boolean; language?: string }>('dictation_piece', { session, seq, pcm }),
  dictationEnd: (session: string, release: boolean) => invoke<void>('dictation_end', { session, release }),
  dictationModelInstall: (id: string) => invoke<void>('dictation_model_install', { id }),
  dictationModelRemove: (id: string) => invoke<void>('dictation_model_remove', { id }),
  commands: (id?: string, vendor?: Vendor) => invoke<Command[]>('commands', { id, vendor }),
  compactNow: (id: string) => invoke<void>('compact_now', { id }),
  contextParts: (id: string) => invoke<boolean>('context_parts', { id }),
  changes: (id: string, cursor?: string) => invoke<ChangeList>('changes', { id, cursor }),
  rewindPoints: (id: string) => invoke<RewindPoint[]>('rewind_points', { id }),
  answerChanges: (id: string, messageId: string, offset = 0) => invoke<AnswerChanges>('answer_changes', { id, messageId, offset }),
  answerChangePatch: (id: string, messageId: string, path: string, offset = 0) => invoke<AnswerChangePatch>('answer_change_patch', { id, messageId, path, offset }),
  rewindRedos: (id: string) => invoke<RewindRedoInfo[]>('rewind_redos', { id }),
  rewindRedoPreview: (request: RewindRedoRequest) => invoke<RewindPreview>('rewind_redo_preview', { request }),
  rewindRecover: (id: string) => invoke<void>('rewind_recover', { id }),
  rewindPreview: (request: RewindRequest) => invoke<RewindPreview>('rewind_preview', { request }),
  rewindRestore: (request: RewindRequest) => invoke<RewindResult>('rewind_restore', { request }),
  rewindRedo: (request: RewindRedoRequest) => invoke<RewindResult>('rewind_redo', { request }),
  changePatch: (id: string, path: string) => invoke<ChangePatch>('change_patch', { id, path }),
  /** The changed files a local commit may take (the person's screen only). */
  commitGitHub: (id: string) => invoke<boolean>('commit_github', { id }),
  commitFiles: (id: string) => invoke<string[]>('commit_files', { id }),
  /** One draft message for the chosen files; refused with `error.commit.noAi` when no model can be asked now. */
  commitMessage: (id: string, paths: string[]) => invoke<string>('commit_message', { id, paths }),
  /** Commits exactly these files on the conversation's own branch; refused with an `error.commit.*` key. Never pushes. */
  commitLocal: (id: string, paths: string[], message: string) => invoke<{ commit: string; files: number }>('commit_local', { id, paths, message }),
  /** What the project's folder still lacks of this conversation's commits, and bringing them there (the person's screen only). */
  commitWaiting: (id: string) => invoke<{ branch: string; commits: number } | null>('commit_waiting', { id }),
  commitBring: (id: string, branch: string) => invoke<{ branch: string; commits: number }>('commit_bring', { id, branch }),
  /** A quick question on the side (R250); refused with an `error.aside.*` key, `error.quotaOut` or `error.billedPerUse`. */
  askAside: (id: string, question: string, model?: string) => invoke<string>('ask_aside', { id, question, model }),
  stopAside: (asideId: string) => invoke<void>('stop_aside', { asideId }),
  asides: (id: string) => invoke<Aside[]>('asides', { id }),
  clearAsides: (id: string) => invoke<void>('clear_asides', { id }),
  unfollowPr: (id: string) => invoke<void>('unfollow_pr', { id }),
  /** The followed pull request for the PR tab: as last read, or read now with the person's gh when `fresh`. */
  prView: (id: string, fresh: boolean) => invoke<PrView>('pr_view', { id, fresh }),
  /** Merges the followed pull request at the commit the person saw, the way they confirmed; refused with an `error.pr.*` key. */
  prMerge: (id: string, head: string, method: string) => invoke<void>('pr_merge', { id, head, method }),
  removeProject: (id: string) => invoke<void>('remove_project', { id }),
  showProject: (id: string) => invoke<void>('show_project', { id }),
  addProject: () => invoke<Project | null>('add_project'),
  repointProject: (id: string, path?: string) => invoke<Project | null>('repoint_project', { id, path: path ?? null }),
  dismissUncleanExit: () => invoke<void>('dismiss_unclean_exit'),
  problemReport: (language: string, crash: boolean) => invoke<{ version: string; environment: string; url: string }>('problem_report', { language, crash }),
  openLogFolder: () => invoke<string>('open_log_folder'),
  chatFolder: (id: string | undefined, scratch = false, path?: string) =>
    invoke<Conversation | null>('chat_folder', { id: id ?? null, scratch, path: path ?? null }),
  recents: () => invoke<RecentsView>('recents'),
  openFolders: (paths: string[]) => invoke<Project[]>('open_folders', { paths }),
  forgetRecent: (path: string) => invoke<void>('forget_recent', { path }),
  saveEnvironment: (name: string, folders: string[]) => invoke<void>('save_environment', { name, folders }),
  forgetEnvironment: (id: string) => invoke<void>('forget_environment', { id }),
  startEnvironment: (id: string) => invoke<Project[]>('start_environment', { id }),
  previewLook: (appearance: Appearance) => invoke<Look>('preview_look', { appearance }),
  hookList: () => invoke<HookPreview[]>('hook_list'),
  saveSettings: (patch: Settings) => invoke<SavedSettings>('save_settings', { patch }),
  globalMemoryList: () => invoke<GlobalMemoryView>('global_memory_list'),
  globalMemoryAdd: (category: GlobalMemoryCategory, text: string) => invoke<GlobalMemoryView>('global_memory_add', { category, text }),
  globalMemoryRemove: (id: string) => invoke<GlobalMemoryView>('global_memory_remove', { id }),
  globalMemoryPromote: (id: string) => invoke<GlobalMemoryView>('global_memory_promote', { id }),
  globalMemoryDismiss: (id: string) => invoke<GlobalMemoryView>('global_memory_dismiss', { id }),
  storageUsage: () => invoke<StorageUsage>('storage_usage'),
  storageChoice: () => invoke<StorageChoice>('storage_choice'),
  storageChoose: (reset: boolean) => invoke<StorageChoice | null>('storage_choose', { reset }),
  storageMove: () => invoke<StorageMove>('storage_move'),
  /** True when Faber restarts now to move; otherwise the move waits for the next start. */
  storageMoveRequest: () => invoke<boolean>('storage_move_request'),
  storageMoveCancel: () => invoke<void>('storage_move_cancel'),
  storageMoveRemove: () => invoke<void>('storage_move_remove'),
  placeStatus: () => invoke<PlaceStatus>('place_status'),
  placePick: () => invoke<string | null>('place_pick'),
  placePlan: (usual: boolean, program: boolean) => invoke<PlacePlan>('place_plan', { usual, program }),
  placeMove: (usual: boolean, program: boolean) => invoke<void>('place_move', { usual, program }),
  placeRemoveOld: () => invoke<string[]>('place_remove_old'),
  saveTheme: (appearance: Appearance, name: string) => invoke<boolean>('save_theme', { appearance, name }),
  openTheme: () => invoke<ThemeFile | null>('open_theme'),
  saveFile: (id: string, path: string) => invoke<boolean>('save_file', { id, path }),
  showFile: (id: string, path: string) => invoke<void>('show_file', { id, path }),
  readImage: (id: string, path: string) => invoke<string | null>('read_image', { id, path }),
  mediaEnter: (id: string) => invoke<string>('media_enter', { id }),
  mediaGrant: (id: string, path: string) => invoke<string>('media_grant', { id, path }),
  mediaGrantWeb: (id: string, url: string) => invoke<string>('media_grant_web', { id, url }),
  mediaRelease: (lease: string, url: string) => invoke<void>('media_release', { lease, url }),
  mediaLeave: (lease: string) => invoke<void>('media_leave', { lease }),
  /** A file a reply names, for the person's click: also one in another folder of this PC. */
  readFileAt: (id: string, path: string) => invoke<FileView>('read_linked_file', { id, path }),
  viewDrawn: (id: string, call: string, trouble: string[] | null) => invoke<void>('view_drawn', { id, call, trouble }),
  pageParts: (id: string, page: string | null, names: string[]) => invoke<Record<string, string>>('page_parts', { id, page, names }),
  openLinkedFile: (id: string, path: string, reveal: boolean) => invoke<boolean>('open_linked_file', { id, path, reveal }),
  /** Faber's browser pane (R161 step 7): over a box of the screen, off it, a page the person opens, a call's picture. */
  sitePlace: (boxId: number, x: number, y: number, width: number, height: number) => invoke<boolean>('site_place', { load: LOAD, boxId, x, y, width, height }),
  /** The page's corners: the box's radius over the colour of the card around it, as red, green and blue. */
  siteRound: (radius: number, color: [number, number, number]) => invoke<void>('site_round', { radius, color }),
  sitePark: (boxId: number) => invoke<void>('site_park', { load: LOAD, boxId }),
  /** The screen sizes the pane can draw at and the one in use (none: the pane's own); with `pick`, `size` becomes it. */
  siteSize: (pick: boolean, size?: string | null) =>
    invoke<{ now: string | null; sizes: { name: string; screen: 'pc' | 'mac' | 'tablet' | 'phone'; width: number; height: number }[] }>('site_size', { pick, size: size ?? null }),
  siteOpen: (id: string, url: string) => invoke<boolean>('site_open', { id, url }),
  /** Back, forward or reload in Faber's browser, on that conversation's page only. */
  siteStep: (id: string, step: 'back' | 'forward' | 'reload') => invoke<boolean>('site_step', { id, step }),
  /** A conversation's tabs in Faber's browser, kept in its file (`engine-core/src/browser/tabs.rs`); null when it never had a page. */
  siteTabs: (id: string) => invoke<SiteTabs | null>('site_tabs', { id }),
  siteTab: (id: string, step: SiteTabStep, tab?: string) => invoke<{ tabs: SiteTabs; tab: string | null } | null>('site_tab', { id, step, tab: tab ?? null }),
  siteGo: (id: string, url: string) => invoke<boolean>('site_go', { id, url }),
  siteClear: (id: string) => invoke<void>('site_clear', { id }),
  siteHistory: (id: string) => invoke<[boolean, boolean]>('site_history', { id }),
  /** Pick mode on that conversation's page in view: with `on`, waits a few seconds for the person's pick (its words are
   * masked by the host, the picture is a JPEG); without, ends it. */
  sitePick: (id: string, on: boolean) => invoke<SitePick>('site_pick', { id, on }),
  /** What went wrong on that conversation's page in the pane since it started, oldest first; `onSiteErrors` says it changed. */
  siteErrors: (id: string) => invoke<PageError[]>('site_errors', { id }),
  onSiteErrors: (listener: () => void) => listen<null>('faber:site-errors', () => listener()),
  /** The extension folders of the browser's developer mode; `onSiteExtensions` says a save reloaded one. */
  siteExtensions: () => invoke<SiteExtension[]>('site_extensions'),
  /** "Load folder": the system's folder dialog; null when the person closed it. */
  siteExtensionAdd: () => invoke<SiteExtension[] | null>('site_extension_add'),
  siteExtensionSet: (folder: string, step: 'on' | 'off' | 'remove') => invoke<void>('site_extension_set', { folder, step }),
  siteExtensionProfileDelete: () => invoke<void>('site_extension_profile_delete'),
  onSiteExtensions: (listener: () => void) => listen<null>('faber:site-extensions', () => listener()),
  onSiteTabs: (listener: (id: string) => void) => listen<string>('faber:site-tabs', (e) => listener(e.payload)),
  onSiteBusy: (listener: (busy: { conversation: string; tab: string; busy: boolean }) => void) =>
    listen<{ conversation: string; tab: string; busy: boolean }>('faber:site-busy', (e) => listener(e.payload)),
  onSiteKey: (listener: (key: string) => void) => listen<string>('faber:site-key', (e) => listener(e.payload)),
  onSiteLoading: (listener: (loading: boolean) => void) => listen<boolean>('faber:site-loading', (e) => listener(e.payload)),
  sitePicture: (id: string, call: string) => invoke<string | null>('site_picture', { id, call }),
  toolImage: (id: string, call: string, n: number, pages: number, bytes: number, hash: string) =>
    invoke<string | null>('tool_image', { id, call, n, pages, bytes, hash }),
  sitePictures: (id: string) => invoke<{ call: string; at: number }[]>('site_pictures', { id }),
  /** Each project answer of a conversation that pictured its pages before and after it ran, by message id, in one read;
   * `sitePicture` shows each picture by its name. */
  answerPictures: (id: string) => invoke<Record<string, AnswerPage[]>>('answer_pictures', { id }),
  /** A project conversation's rooms, read once per open of the map and once per answer end. */
  projectAtlas: (projectId: string, conversation?: string) => invoke<ProjectAtlas>('project_atlas', { projectId, conversation: conversation ?? null }),
  projectRooms: (id: string) => invoke<Room[]>('project_rooms', { id }),
  cookieProfiles: () => invoke<CookieProfile[]>('cookie_profiles'),
  cookieSites: (profile: string) => invoke<{ ticket: string; sites: CookieSite[] }>('cookie_sites', { profile }),
  cookieImport: (id: string, ticket: string, sites: string[]) => invoke<number>('cookie_import', { id, ticket, sites }),
  cookieHeld: (id: string) => invoke<string[]>('cookie_held', { id }),
  cookieForget: (id: string) => invoke<void>('cookie_forget', { id }),
  /** Where the page in Faber's browser is now, at every page it finishes loading. */
  onSite: (listener: (url: string) => void) => listen<string>('faber:site', (e) => listener(e.payload)),
  openTerminal: (id: string) => invoke<boolean>('open_terminal', { id }),
  mcpApp: (id: string, callId: string) => invoke<McpAppView>('mcp_app', { id, callId }),
  mcpAppCheck: (id: string, callId: string) => invoke<boolean>('mcp_app_check', { id, callId }),
  mcpAppCall: (id: string, callId: string, name: string, args: unknown, approved: boolean) => invoke<{ ask: boolean; result: unknown }>('mcp_app_call', { id, callId, name, arguments: args, approved }),
  openLink: (url: string) => invoke<void>('open_link', { url }),
  setShellTexts: (texts: ShellTexts) => invoke<void>('set_shell_texts', { texts }),
  answerPlan: (vendor: Vendor, plan: string) => invoke<void>('answer_plan', { vendor, plan }),
  approveCredits: (id: string, turnId: string, vendor: Vendor) => invoke<void>('approve_credits', { id, turnId, vendor }),
  moveTurn: (id: string, turnId: string) => invoke<void>('move_turn', { id, turnId }),
  waitTurn: (id: string, turnId: string) => invoke<void>('wait_turn', { id, turnId }),
  setClock: (utcOffset: number) => invoke<void>('set_clock', { utcOffset }),
  /** Tells the engine whether the window is open and focused: it reads the quota every 5 minutes while open, every 15 while hidden, and at once on focus. */
  quotaAttention: (visible: boolean, focused: boolean) => invoke<void>('quota_attention', { visible, focused }),
  setupCheck: (vendor: Vendor) => invoke<CheckResult>('setup_check', { vendor }),
  setupInstall: (vendor: Vendor) => invoke<void>('setup_install', { vendor }),
  setupSignIn: (vendor: Vendor) => invoke<void>('setup_sign_in', { vendor }),
  /** The catalog's skills (R247) and whether each is installed; installing downloads it from its own repository. */
  toolsInventory: (projectId?: string) => invoke<ToolInventoryList[]>('tools_inventory', { projectId }),
  toolsList: () => invoke<ToolRow[]>('tools_list'),
  /** The catalog's kits: what is installed and removed as one. */
  toolsKits: () => invoke<ToolKit[]>('tools_kits'),
  toolsInstall: (id: string) => invoke<void>('tools_install', { id }),
  /** Public directories, only on the person's submitted search and with live web search on. */
  toolsSearch: (query: string) => invoke<OpenHit[]>('tools_search', { query }),
  toolsPrepareReplacement: (id: string) => invoke<{ plan: unknown; from: string; to: string; enabled: boolean }>('tools_prepare_replacement', { id }),
  toolsReplace: (plan: unknown) => invoke<void>('tools_replace', { plan }),
  toolsClearRemoved: () => invoke<void>('tools_clear_removed'),
  /** One file of a skill, as the AI reads it: what is installed, a version of the person's, or the original behind it. */
  skillRead: (id: string, path?: string, version?: string) => invoke<SkillReading>('skill_read', { id, path, version }),
  /** Saves a skill of the person's, or their version of a catalog one; answers its id. */
  skillSave: (edit: SkillEdit) => invoke<string>('skill_save', { edit }),
  /** Opens the system's folder window and brings the skill in it; nothing when it was closed. */
  skillBring: () => invoke<string | null>('skill_bring', {}),
  skillRemove: (id: string) => invoke<void>('skill_remove', { id }),
  /** Puts back one that was removed, or an earlier version of it. */
  skillRestore: (id: string, version?: string) => invoke<void>('skill_restore', { id, version }),
  /** The original changed and the person keeps theirs. */
  skillKeep: (id: string) => invoke<void>('skill_keep', { id }),
  /** How the AI uses a skill, in every project or in one; without a mode the project follows the others again. */
  skillMode: (id: string, mode?: SkillMode, projectId?: string) => invoke<void>('skill_mode', { id, mode, projectId }),
  /** An AI writes or changes a skill: words to read, never saved by itself. Nothing when it was stopped. */
  skillAsk: (ask: { id?: string; name: string; use: string; body: string; request: string; original?: boolean }) => invoke<SkillProposal | null>('skill_ask', ask),
  skillAskStop: () => invoke<void>('skill_ask_stop', {}),
  /** What agents left for the person to read. */
  skillRemoved: () => invoke<RemovedSkill[]>('skill_removed'),
  skillDrafts: () => invoke<SkillDraft[]>('skill_drafts'),
  skillDraftDrop: (id: string) => invoke<void>('skill_draft_drop', { id }),
  /** The catalog tools the conversation's agent has now, each with its job group; read once when the context panel opens. */
  /** Each tool the AI used here (its name, the skill, how often, how many failed, why), then the makers' own tools that are on. */
  toolsUsed: (id: string) => invoke<[[name: string, detail: string, times: number, failed: number, reasons: string[]][], string[]]>('tools_used', { id }),
  toolsInUse: (id: string) => invoke<[string, string, boolean][]>('catalog_activity', { id }),
  toolsRestore: (id: string) => invoke<void>('tools_restore', { id }),
  toolsSetEnabled: (id: string, enabled: boolean) => invoke<void>('tools_set_enabled', { id, enabled }),
  toolsRemove: (id: string) => invoke<void>('tools_remove', { id }),
  mcpServers: (projectId: string) => invoke<McpServerList[]>('mcp_servers', { projectId }),
  setMcpServer: (projectId: string, name: string, enabled: boolean) => invoke<void>('set_mcp_server', { projectId, name, enabled }),
  ownMcpServers: (projectId?: string) => invoke<OwnServer[]>('own_mcp_servers', { projectId }),
  saveOwnMcpServer: (server: OwnServerDraft, edit: boolean) => invoke<void>('save_own_mcp_server', { server, edit }),
  /** What is installed in the AI programs themselves and not in Faber. */
  outsideTools: () => invoke<OutsideTool[]>('outside_tools'),
  /** Brings a copy of one; a server that needs a value only the person has comes back as a form. */
  outsideBring: (id: string) => invoke<OutsideBrought>('outside_bring', { id }),
  localModels: () => invoke<LocalModelsView>('local_models'),
  /** Adds a model file; without a path the person picks one, and picking none answers null. */
  addLocalModel: (path?: string) => invoke<{ model: LocalModel; imported: boolean } | null>('add_local_model', { path }),
  saveLocalModel: (model: LocalModel) => invoke<void>('save_local_model', { model }),
  removeLocalModel: (id: string) => invoke<void>('remove_local_model', { id }),
  /** Picks the engine program, or with `found` goes back to the one found on this PC. */
  chooseLocalEngine: (found: boolean) => invoke<boolean>('choose_local_engine', { found }),
  /** What the loaded model uses of this PC, watched for half a second; null when none is loaded. */
  localUse: () => invoke<LocalUse | null>('local_use'),
  stopLocalModel: () => invoke<void>('stop_local_model'),
  /** Loads the model and measures it here; it takes a few minutes. */
  testLocalModel: (id: string) => invoke<{ model: LocalModel; faster: boolean; smaller: boolean; plain: boolean }>('test_local_model', { id }),
  searchLocalModels: (words: string) => invoke<LocalOffer[]>('search_local_models', { words }),
  localModelVersions: (repo: string) => invoke<LocalVersion[]>('local_model_versions', { repo }),
  downloadLocalModel: (repo: string, version: string) => invoke<void>('download_local_model', { repo, version }),
  installLocalEngine: () => invoke<void>('install_local_engine'),
  localDownload: (id: string, action: 'pause' | 'resume' | 'cancel') => invoke<void>('local_download', { id, action }),
  chooseLocalFolder: () => invoke<boolean>('choose_local_folder'),
  modelInstructions: () => invoke<ModelInstruction[]>('model_instructions'),
  /** Adds it, or changes the one with its id; like the next one, it answers the whole list. */
  saveModelInstruction: (instruction: ModelInstruction) => invoke<ModelInstruction[]>('save_model_instruction', { instruction }),
  removeModelInstruction: (id: string) => invoke<ModelInstruction[]>('remove_model_instruction', { id }),
  /** The text of the file the person picks; picking none answers null. */
  readInstructionFile: () => invoke<InstructionFile | null>('read_instruction_file'),
  removeOwnMcpServer: (name: string) => invoke<void>('remove_own_mcp_server', { name }),
  updateStatus: () => invoke<UpdateStatus>('update_status'),
  /** The first frame is painted: the shell may show the window (it stays hidden until then). */
  screenReady: () => invoke<string | null>('screen_ready'),
  onShowConversation: (listener: (id: string) => void) => listen<string>('faber:show-conversation', (e) => listener(e.payload)),
  updateCheck: () => invoke<UpdateStatus>('update_check'),
  updateRestart: () => invoke<void>('update_restart'),
  /** Whether any field holds something typed or attached and not sent: no unattended update closes the window then. */
  draftDirty: (dirty: boolean) => invoke<void>('draft_dirty', { dirty }),
  /** Whether a game or another full-screen app is in front of the window (always no on a test build and off Windows). */
  gameInFront: () => invoke<boolean>('game_in_front'),
  onUpdate: (listener: (status: UpdateStatus) => void) => listen<UpdateStatus>('faber:update', (e) => listener(e.payload)),
  notesSeen: () => invoke<number | null>('notes_seen').then((id) => id ?? undefined),
  saveNotesSeen: (id: number) => invoke<void>('save_notes_seen', { id }),
  projectStarts: (projectId: string, starts?: Project['starts']) => invoke<void>('project_starts', { projectId, starts: starts ?? null }),
  projectCopies: (projectId: string, on: boolean) => invoke<void>('project_copies', { projectId, on }),
  projectPause: (projectId: string, paused: boolean) => invoke<Project>('project_pause', { projectId, paused }),
  projectLimits: (projectId: string, limits: ProjectLimits | string) =>
    invoke<Project>('project_limits', typeof limits === 'string' ? { projectId, rules: limits } : { projectId, limits }),
  projectProof: (projectId: string) => invoke<ProofView>('project_proof', { projectId }),
  runAppStart: (id: string) => invoke<RunAppView>('run_app_start', { id }),
  runAppConfirm: (id: string, seen: string) => invoke<RunAppView>('run_app_confirm', { id, seen }),
  runAppStatus: (id: string) => invoke<RunAppView>('run_app_status', { id }),
  runAppOutput: (id: string) => invoke<RunAppOutput>('run_app_output', { id }),
  terminalOpen: (id: string, cols: number, rows: number) => invoke<TerminalOpened>('terminal_open', { id, cols, rows }),
  terminalWrite: (id: string, data: string) => invoke<void>('terminal_write', { id, data }),
  terminalResize: (id: string, cols: number, rows: number) => invoke<void>('terminal_resize', { id, cols, rows }),
  terminalDetach: (id: string) => invoke<void>('terminal_detach', { id }),
  terminalClose: (id: string) => invoke<void>('terminal_close', { id }),
  terminalStatus: (id: string) => invoke<boolean>('terminal_status', { id }),
  runAppStop: (id: string) => invoke<RunAppView>('run_app_stop', { id }),
  projectGoals: (projectId: string) => invoke<GoalsView>('project_goals', { projectId }),
  projectGoalsAuto: (projectId: string, on: boolean) => invoke<GoalsView>('project_goals_auto', { projectId, on }),
  projectGoalAdd: (projectId: string, words: string, check: string) => invoke<GoalsView>('project_goal_add', { projectId, words, check }),
  projectGoalAddCrashes: (projectId: string, words: string) => invoke<GoalsView>('project_goal_add_crashes', { projectId, words }),
  projectGoalRemove: (projectId: string, goalId: string) => invoke<GoalsView>('project_goal_remove', { projectId, goalId }),
  projectGoalResume: (projectId: string, goalId: string) => invoke<GoalsView>('project_goal_resume', { projectId, goalId }),
  projectMemory: (projectId: string) => invoke<MemoryList>('project_memory', { projectId }),
  editProjectMemory: (projectId: string, edit: MemoryEdit) => invoke<void>('edit_project_memory', { projectId, edit }),
  projectSkills: (projectId: string) => invoke<ProjectSkillList>('project_skills', { projectId }),
  setProjectSkill: (projectId: string, name: string, on: boolean, revision?: string) =>
    invoke<void>('set_project_skill', { projectId, name, on, revision }),
  removeProjectSkill: (projectId: string, name: string) => invoke<void>('remove_project_skill', { projectId, name }),
  projectSettings: (projectId: string, conversationId?: string) => invoke<ProjectSettingsState>('project_settings', { projectId, conversationId }),
  trustProjectRules: (projectId: string, conversationId: string | undefined, revision: string) => invoke<void>('trust_project_rules', { projectId, conversationId, revision }),
  projectLessons: (projectId: string) => invoke<LessonList>('project_lessons', { projectId }),
  changeLesson: (projectId: string, id: string, change: LessonChange) => invoke<void>('change_lesson', { projectId, id, change }),
  answerLesson: (id: string, lessonId: string, keep: boolean) => invoke<void>('answer_lesson', { id, lessonId, keep }),
  learnFromAnswer: (id: string, messageId: string) => invoke<LessonOutcome>('learn_from_answer', { id, messageId }),
  projectProofConfirm: (projectId: string, commands: string[], setup: string[], declared: string[]) =>
    invoke<ProofView>('project_proof_confirm', { projectId, commands, setup, declared }),
  on: (listener: (event: AppEvent) => void) => listen<AppEvent>('faber:event', (e) => listener(e.payload)),
};

/** The engine reports user-facing errors as translation keys; Tauri wraps them as plain strings. The look engine
 * rejects with a `Failure` instead, so its error can name the field or the pairs. */
export const failureOf = (err: unknown): Failure => {
  if (typeof err === 'object' && err !== null && 'key' in err && typeof err.key === 'string') return err as Failure;
  return { key: typeof err === 'string' ? err : err instanceof Error ? err.message : String(err) };
};
export const errorText = (err: unknown) => failureOf(err).key;
