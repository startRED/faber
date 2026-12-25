// How the shapes of ../projects.ts are read and written, as serde did it. Order matters: it is the order of the file.
import { type Codec, bool, def, f64, int, list, loose, map, nullable, oneOf, opt, req, set, some, str, struct, tagged, tuple, uint, word } from './codec.ts';
import type { AnswerChangePatch, AnswerChanges, ChangeList, ChangePatch, CommitSaved, CrashWatch, FileChange, FileView, Goal, GoalFailure, GoalRow, GoalState, Goals, GoalsAwayNote, GoalsDay, GoalsView, Handled, KitSelection, KitSnapshotState, McpServerList, McpServerRow, Mention, NpmPackage, PluginDefinition, PluginDeliveryConfig, PluginPart, PluginPartKind, PrBlocked, PrCheck, PrComment, PrView, ProjectSettingsState, ProjectSkill, ProjectSkillList, ProjectSkillState, ProofView, RecoveryFileState, RecoverySnapshot, Recurrence, ReplacementJournal, ReplacementPlan, RewindFile, RewindFileOperation, RewindImage, RewindJournal, RewindMode, RewindPreview, RewindRedoInfo, RewindRedoRequest, RewindRequest, RewindResult, RewindRunning, RewindSavedConversation, RewindSavedPoint, RewindSnapshot, RewindTemporaryFile, RuntimeInterpreterPins, Schedule, ScheduleBook, ScheduleEntry, ScheduleRun, ScheduleState, StorageLeftover, StorageMoveJournal, StorageMoveLeft, StorageMoveOutcome, StorageMoving, ToolInventoryIssue, ToolInventoryList, ToolInventoryRow, ToolItem, ToolRemoved, ToolRuntime, ToolRuntimeKind, ToolServer, ToolTier, UncleanExit, VerifyCheck, VerifyJournalEntry, VerifyLevel, VerifyOutcome, VerifyVerdict, VisualAnswer, VisualVersion, Workflow, WorkflowAttempt, WorkflowBook, WorkflowReceipt, WorkflowRun, WorkflowStatus, WorkflowStep } from '../projects.ts';
import { choice, contextFill, message, nativeRewind, plan, queuedTurn, rewindCoverage, rewindPoint, savedValue, vendor, visualKind } from './model.ts';

export const commitSaved: Codec<CommitSaved> = struct<CommitSaved>({
  commit: req(str),
  files: req(uint),
});

export const recoveryFileState: Codec<RecoveryFileState> = oneOf<RecoveryFileState>('clean', 'changed', 'unknown');

export const recoverySnapshot: Codec<RecoverySnapshot> = struct<RecoverySnapshot>({
  state: req(recoveryFileState),
  mergeInProgress: nullable(bool),
  rebaseInProgress: nullable(bool),
  mailApplyInProgress: nullable(bool),
  cherryPickHead: nullable(bool),
  revertHead: nullable(bool),
  conflicts: req(list(str)),
  conflictsIncomplete: req(bool),
  scope: req(str),
});

export const fileChange: Codec<FileChange> = struct<FileChange>({
  path: req(str),
  added: req(uint),
  removed: req(uint),
  binary: req(bool),
  countsKnown: loose(req(bool)),
  tooLarge: loose(req(bool)),
  status: req(word<'modified' | 'added' | 'deleted'>()),
});

export const changeList: Codec<ChangeList> = struct<ChangeList>({
  files: req(list(fileChange)),
  incomplete: req(bool),
  next: nullable(str),
});

export const changePatch: Codec<ChangePatch> = struct<ChangePatch>({
  text: req(str),
  tooLarge: req(bool),
  binary: req(bool),
  error: nullable(str),
});

export const uncleanExit: Codec<UncleanExit> = struct<UncleanExit>({
  at: req(uint),
  started: opt(uint),
  panic: req(bool),
  panicOnly: loose(def(bool, () => false)),
});

export const fileView: Codec<FileView> = struct<FileView>({
  path: req(str),
  line: opt(uint),
  end: opt(uint),
  first: req(uint),
  text: req(str),
  total: req(uint),
  tooLarge: req(bool),
  binary: req(bool),
  error: opt(str),
});

export const mcpServerRow: Codec<McpServerRow> = struct<McpServerRow>({
  name: req(str),
  source: req(word<'catalog' | 'project' | 'user' | 'own'>()),
  status: opt(str),
  enabled: opt(bool),
});

export const mcpServerList: Codec<McpServerList> = struct<McpServerList>({
  vendor: req(vendor),
  readAt: opt(f64),
  rows: req(list(mcpServerRow)),
});

export const mention: Codec<Mention> = struct<Mention>({
  path: req(str),
  dir: req(bool),
});

export const proofView: Codec<ProofView> = struct<ProofView>({
  commands: req(list(str)),
  declared: req(list(str)),
  source: req(word<'agents' | 'claude' | 'detected' | 'none'>()),
  confirmed: req(bool),
  changed: req(bool),
  setup: loose(def(list(str), () => [])),
  autoFound: loose(def(bool, () => false)),
});

export const goalState: Codec<GoalState> = oneOf<GoalState>('holding', 'broke', 'needsYou', 'paused');

export const goalFailure: Codec<GoalFailure> = struct<GoalFailure>({
  sig: req(str),
  at: req(f64),
});

export const handled: Codec<Handled> = struct<Handled>({
  sig: req(str),
  version: req(str),
  commit: req(str),
});

export const crashWatch: Codec<CrashWatch> = struct<CrashWatch>({
  since: req(uint),
  fixed: some(list(handled)),
});

export const goal: Codec<Goal> = struct<Goal>({
  id: req(str),
  words: req(str),
  check: req(str),
  crashes: opt(crashWatch),
  state: def(goalState, () => 'holding'),
  lastRun: opt(f64),
  failed: opt(goalFailure),
  woke: opt(str),
  conversation: opt(str),
  reason: opt(str),
}, { extra: true });

export const goalsDay: Codec<GoalsDay> = struct<GoalsDay>({
  n: req(int),
  usd: def(f64, () => 0),
  started: def(uint, () => 0),
  passed: def(uint, () => 0),
  fixed: def(uint, () => 0),
  reviewed: def(uint, () => 0),
});

export const goalsAwayNote: Codec<GoalsAwayNote> = struct<GoalsAwayNote>({
  key: req(str),
  n: req(uint),
});

export const goals: Codec<Goals> = struct<Goals>({
  auto: def(bool, () => false),
  capSeen: def(bool, () => false),
  items: def(list(goal), () => []),
  day: def(goalsDay, () => ({ n: 0, usd: 0, started: 0, passed: 0, fixed: 0, reviewed: 0 })),
}, { extra: true });

export const goalRow: Codec<GoalRow> = struct<GoalRow>({
  id: req(str),
  words: req(str),
  check: req(str),
  crashes: some(bool),
  state: req(word<'holding' | 'checking' | 'fixing' | 'needsYou' | 'paused'>()),
  reason: opt(str),
  lastRun: opt(f64),
  conversation: opt(str),
});

export const goalsView: Codec<GoalsView> = struct<GoalsView>({
  auto: req(bool),
  capSeen: req(bool),
  capUsd: req(f64),
  spentUsd: req(f64),
  checks: req(list(str)),
  canWatchCrashes: req(bool),
  goals: req(list(goalRow)),
  awaySummary: opt(goalsAwayNote),
});

export const prCheck: Codec<PrCheck> = struct<PrCheck>({
  name: req(str),
  state: req(word<'passing' | 'failing' | 'pending'>()),
  seconds: opt(uint),
  said: opt(str),
  link: opt(str),
});

export const prComment: Codec<PrComment> = struct<PrComment>({
  author: req(str),
  at: opt(int),
  body: req(str),
  review: req(bool),
});

export const prBlocked: Codec<PrBlocked> = tagged<PrBlocked, 'why'>('why', {
  ended: {
  },
  draft: {
  },
  failing: {
      checks: req(list(str)),
  },
  pending: {
  },
  noChecks: {
  },
  conflict: {
  },
  behind: {
  },
  held: {
  },
  unknown: {
  },
  noMethod: {
  },
  methodUnread: {
  },
});

export const prView: Codec<PrView> = struct<PrView>({
  number: req(uint),
  title: req(str),
  state: req(word<'open' | 'merged' | 'closed'>()),
  draft: req(bool),
  head: req(str),
  headOid: req(str),
  base: req(str),
  commits: req(uint),
  files: req(uint),
  additions: req(uint),
  deletions: req(uint),
  checks: req(list(prCheck)),
  failing: req(uint),
  comments: req(list(prComment)),
  body: req(str),
  blocked: opt(prBlocked),
  method: opt(word<'merge' | 'squash' | 'rebase'>()),
});

export const recurrence: Codec<Recurrence> = tagged<Recurrence, 'kind'>('kind', {
  once: {
      at: req(int),
  },
  every: {
      from: req(int),
      minutes: req(uint),
  },
  localTime: {
      hour: req(uint),
      minute: req(uint),
      weekdays: req(uint),
  },
});

export const schedule: Codec<Schedule> = struct<Schedule>({
  id: req(str),
  title: req(str),
  prompt: req(str),
  recurrence: req(recurrence),
  target: nullable(str),
  graceMs: req(int),
  paused: req(bool),
  enabledByPerson: def(bool, () => false),
});

export const scheduleState: Codec<ScheduleState> = oneOf<ScheduleState>('claimed', 'running', 'done', 'stopped', 'interrupted', 'unconcluded', 'failed', 'skipped');

export const scheduleRun: Codec<ScheduleRun> = struct<ScheduleRun>({
  id: req(str),
  due: nullable(int),
  started: req(int),
  conversation: nullable(str),
  state: req(scheduleState),
  reason: nullable(str),
});

export const scheduleEntry: Codec<ScheduleEntry> = struct<ScheduleEntry>({
  schedule: req(schedule),
  cursor: req(int),
  runs: req(list(scheduleRun)),
});

export const scheduleBook: Codec<ScheduleBook> = struct<ScheduleBook>({
  version: req(uint),
  entries: req(list(scheduleEntry)),
});

export const workflowStep: Codec<WorkflowStep> = tagged<WorkflowStep, 'kind'>('kind', {
  agent: {
      title: req(str),
      prompt: req(str),
  },
  check: {
      title: req(str),
      confirmed: req(str),
  },
  approval: {
      title: req(str),
      question: req(str),
  },
  review: {
      title: req(str),
  },
});

export const workflow: Codec<Workflow> = struct<Workflow>({
  id: req(str),
  title: req(str),
  revision: req(uint),
  steps: req(list(workflowStep)),
});

export const workflowStatus: Codec<WorkflowStatus> = oneOf<WorkflowStatus>('ready', 'running', 'waiting', 'interrupted', 'failed', 'done', 'stopped');

export const workflowAttempt: Codec<WorkflowAttempt> = struct<WorkflowAttempt>({
  id: req(str),
  conversation: nullable(str),
});

export const workflowReceipt: Codec<WorkflowReceipt> = struct<WorkflowReceipt>({
  attempt: req(str),
  detail: req(str),
  evidence: req(list(str)),
});

export const workflowRun: Codec<WorkflowRun> = struct<WorkflowRun>({
  id: req(str),
  workflow: req(workflow),
  status: req(workflowStatus),
  attempt: nullable(workflowAttempt),
  finished: req(list(workflowReceipt)),
});

export const workflowBook: Codec<WorkflowBook> = struct<WorkflowBook>({
  version: req(uint),
  workflows: req(list(workflow)),
  runs: req(list(workflowRun)),
});

export const projectSettingsState: Codec<ProjectSettingsState> = struct<ProjectSettingsState>({
  files: req(list(str)),
  trusted: req(bool),
  revision: nullable(str),
});

export const projectSkillState: Codec<ProjectSkillState> = oneOf<ProjectSkillState>('inUse', 'off', 'changed', 'refused');

export const projectSkill: Codec<ProjectSkill> = struct<ProjectSkill>({
  name: req(str),
  description: req(str),
  state: req(projectSkillState),
  revision: opt(str),
});

export const projectSkillList: Codec<ProjectSkillList> = struct<ProjectSkillList>({
  skills: req(list(projectSkill)),
  cost: req(uint),
  target: req(uint),
  limited: req(bool),
});

export const answerChanges: Codec<AnswerChanges> = struct<AnswerChanges>({
  files: req(list(fileChange)),
  total: req(uint),
  coverage: req(rewindCoverage),
  sealed: req(bool),
  shared: req(bool),
});

export const answerChangePatch: Codec<AnswerChangePatch> = struct<AnswerChangePatch>({
  lines: req(list(str)),
  total: req(uint),
  binary: req(bool),
  tooLarge: req(bool),
  notice: opt(word<'answerChanges.properties' | 'answerChanges.emptyAdded' | 'answerChanges.emptyDeleted'>()),
});

export const rewindMode: Codec<RewindMode> = oneOf<RewindMode>('files', 'conversation', 'both');

export const rewindRequest: Codec<RewindRequest> = struct<RewindRequest>({
  conversationId: req(str),
  messageId: req(str),
  mode: req(rewindMode),
  savedVersions: def(list(str), () => []),
});

export const rewindRedoRequest: Codec<RewindRedoRequest> = struct<RewindRedoRequest>({
  conversationId: req(str),
  id: req(str),
  savedVersions: def(list(str), () => []),
});

export const rewindRedoInfo: Codec<RewindRedoInfo> = struct<RewindRedoInfo>({
  id: req(str),
  messageId: req(str),
  mode: req(rewindMode),
  expiresAt: req(uint),
  recovery: loose(req(bool)),
});

export const rewindRunning: Codec<RewindRunning> = struct<RewindRunning>({
  conversationId: req(str),
  writers: req(list(str)),
  unknown: req(bool),
});

export const rewindFile: Codec<RewindFile> = struct<RewindFile>({
  path: req(str),
  action: req(word<'replace' | 'recreate' | 'remove'>()),
  conflict: req(bool),
  unavailable: req(bool),
});

export const rewindPreview: Codec<RewindPreview> = struct<RewindPreview>({
  files: req(list(rewindFile)),
  replacements: req(uint),
  recreations: req(uint),
  removals: req(uint),
  conflicts: req(uint),
  messages: req(uint),
  coverage: req(rewindCoverage),
  running: req(list(rewindRunning)),
  recovery: req(bool),
  redoExpiresAt: nullable(uint),
  notice: req(str),
});

export const rewindResult: Codec<RewindResult> = struct<RewindResult>({
  id: req(str),
  restored: req(list(str)),
  kept: req(list(str)),
  failed: req(list(str)),
  partial: req(bool),
  recovery: req(bool),
  notice: nullable(str),
});

export const rewindImage: Codec<RewindImage> = struct<RewindImage>({
  oid: req(str),
  bytes: req(uint),
  protection: req(list(uint)),
  identity: req(list(uint)),
  pack: opt(str),
  offset: some(uint),
});

export const rewindSnapshot: Codec<RewindSnapshot> = struct<RewindSnapshot>({
  files: req((map(rewindImage) as Codec<Record<string, RewindImage>>)),
  absent: req(set(str)),
  skipped: req(set(str)),
  complete: req(bool),
  excluded: def(set(str), () => []),
});

export const rewindSavedConversation: Codec<RewindSavedConversation> = struct<RewindSavedConversation>({
  messages: req(list(message)),
  piece_values: def(list(savedValue), () => []),
  sessions: req(map(str, vendor)),
  tentative: req(map(str, vendor)),
  choice: nullable(choice),
  plan: nullable(plan),
  context: nullable(contextFill),
  summary: nullable(str),
  queued: req(list(queuedTurn)),
  native: opt(nativeRewind),
});

export const rewindSavedPoint: Codec<RewindSavedPoint> = struct<RewindSavedPoint>({
  info: req(rewindPoint),
  folder: req(str),
  root: req(str),
  root_identity: req(list(uint)),
  conversation: req(str),
  parent: nullable(str),
  sequence: req(uint),
  before: req(rewindSnapshot),
  after: nullable(rewindSnapshot),
  saved: req(rewindSavedConversation),
  writers: req(list(str)),
  unknown_author: req(bool),
  review_shared: opt(bool),
});

export const rewindTemporaryFile: Codec<RewindTemporaryFile> = struct<RewindTemporaryFile>({
  path: req(str),
  identity: nullable(list(uint)),
});

export const rewindFileOperation: Codec<RewindFileOperation> = struct<RewindFileOperation>({
  path: req(str),
  before: nullable(rewindImage),
  after: nullable(rewindImage),
  applied: req(bool),
  after_identity: nullable(list(uint)),
  temporary: nullable(rewindTemporaryFile),
  displaced: nullable(rewindTemporaryFile),
  installing: def(bool, () => false),
});

export const rewindJournal: Codec<RewindJournal> = struct<RewindJournal>({
  id: req(str),
  conversation: req(str),
  point: nullable(str),
  message_id: nullable(str),
  mode: nullable(rewindMode),
  folder: req(str),
  root: req(str),
  root_identity: req(list(uint)),
  at: req(uint),
  expires: req(uint),
  operations: req(list(rewindFileOperation)),
  before: req(rewindSavedConversation),
  after: req(rewindSavedConversation),
  files_done: req(bool),
  conversation_done: req(bool),
  redo: req(bool),
  retained: req(list(tuple(str, rewindImage))),
  partial: req(bool),
});

export const kitSelection: Codec<KitSelection> = struct<KitSelection>({
  disabled: def(set(str), () => []),
  always: def(set(str), () => []),
}, { strict: true });

export const toolTier: Codec<ToolTier> = oneOf<ToolTier>('recommended', 'more');

export const npmPackage: Codec<NpmPackage> = struct<NpmPackage>({
  path: req(str),
  package: req(str),
  version: req(str),
  integrity: req(str),
  url: req(str),
}, { strict: true });

export const toolServer: Codec<ToolServer> = struct<ToolServer>({
  tree: some(list(npmPackage)),
  package: req(str),
  version: req(str),
  entry: req(str),
  args: req(list(str)),
  env: req((map(str) as Codec<Record<string, string>>)),
});

export const toolRuntimeKind: Codec<ToolRuntimeKind> = oneOf<ToolRuntimeKind>('python', 'file');

export const toolRuntime: Codec<ToolRuntime> = struct<ToolRuntime>({
  kind: req(toolRuntimeKind),
  source: req(str),
  sha256: req(str),
  size: req(uint),
  weights_license: def(str, () => ''),
  capability: req(str),
  python: opt(str),
  min_vram_mb: opt(uint),
  command: req(str),
}, { strict: true });

export const toolItem: Codec<ToolItem> = struct<ToolItem>({
  id: req(str),
  cliName: opt(str),
  job: req(str),
  tier: def(toolTier, () => 'more'),
  license: req(str),
  repo: req(str),
  commit: req(str),
  path: req(str),
  digest: req(str),
  server: opt(toolServer),
  chatSafe: def(bool, () => false),
  runtime: opt(toolRuntime),
});

export const pluginPartKind: Codec<PluginPartKind> = oneOf<PluginPartKind>('skill', 'command', 'agent', 'server');

export const pluginPart: Codec<PluginPart> = struct<PluginPart>({
  id: req(str),
  kind: req(pluginPartKind),
  cliName: opt(str),
  path: req(str),
  digest: req(str),
  server: opt(toolItem),
}, { strict: true });

export const pluginDefinition: Codec<PluginDefinition> = struct<PluginDefinition>({
  id: req(str),
  cliName: opt(str),
  job: req(str),
  tier: def(toolTier, () => 'more'),
  license: req(str),
  repo: req(str),
  commit: req(str),
  path: req(str),
  digest: req(str),
  server: opt(toolServer),
  chatSafe: def(bool, () => false),
  runtime: opt(toolRuntime),
  parts: req(list(pluginPart)),
});

export const kitSnapshotState: Codec<KitSnapshotState> = struct<KitSnapshotState>({
  items: req(list(toolItem)),
  plugins: some(list(pluginDefinition)),
});

export const storageMoveLeft: Codec<StorageMoveLeft> = struct<StorageMoveLeft>({
  id: req(str),
  reason: req(word<'reason.storage.moveChanged' | 'reason.storage.moveInUse' | 'reason.storage.moveFailed'>()),
});

export const storageMoveOutcome: Codec<StorageMoveOutcome> = struct<StorageMoveOutcome>({
  moved: req(list(str)),
  bytes: req(uint),
  left: req(list(storageMoveLeft)),
  stopped: nullable(str),
});

export const storageMoving: Codec<StorageMoving> = struct<StorageMoving>({
  id: req(str),
  folder: req(str),
  published: def(bool, () => false),
});

export const storageMoveJournal: Codec<StorageMoveJournal> = struct<StorageMoveJournal>({
  attempt: req(str),
  target: req(str),
  items: req(list(storageMoving)),
});

export const storageLeftover: Codec<StorageLeftover> = struct<StorageLeftover>({
  id: req(str),
  target: req(str),
  folder: req(str),
});

export const pluginDeliveryConfig: Codec<PluginDeliveryConfig> = struct<PluginDeliveryConfig>({
  developer_instructions: req(str),
});

export const replacementPlan: Codec<ReplacementPlan> = struct<ReplacementPlan>({
  item: req(toolItem),
  plugin: nullable(pluginDefinition),
  old_commit: req(str),
  enabled: req(bool),
  disabled_location: req(bool),
  old_digest: req(str),
  selection: nullable(list(uint)),
  previous_receipt: nullable(str),
}, { strict: true });

export const replacementJournal: Codec<ReplacementJournal> = struct<ReplacementJournal>({
  plan: req(replacementPlan),
  finished: req(bool),
  rolled_back: req(bool),
}, { strict: true });

export const runtimeInterpreterPins: Codec<RuntimeInterpreterPins> = struct<RuntimeInterpreterPins>({
  id: req(str),
  commit: req(str),
  source: req(str),
  files: req((map(str) as Codec<Record<string, string>>)),
}, { strict: true });

export const toolRemoved: Codec<ToolRemoved> = struct<ToolRemoved>({
  agent: def(bool, () => false),
  commit: req(str),
  enabled: req(bool),
  restoring: def(bool, () => false),
  restored: def(bool, () => false),
});

export const toolInventoryRow: Codec<ToolInventoryRow> = struct<ToolInventoryRow>({
  name: req(str),
  kind: req(word<'skill' | 'plugin' | 'server'>()),
  source: req(word<'catalog' | 'user' | 'project'>()),
  location: req(str),
  enabled: opt(bool),
  catalogId: opt(str),
  linked: opt(bool),
  status: opt(str),
});

export const toolInventoryIssue: Codec<ToolInventoryIssue> = struct<ToolInventoryIssue>({
  source: req(word<'user' | 'project'>()),
  kind: req(word<'skill' | 'plugin'>()),
  reason: req(word<'unavailable' | 'unreadable' | 'limited' | 'unsupported'>()),
});

export const toolInventoryList: Codec<ToolInventoryList> = struct<ToolInventoryList>({
  vendor: req(vendor),
  rows: req(list(toolInventoryRow)),
  issues: req(list(toolInventoryIssue)),
});

export const verifyJournalEntry: Codec<VerifyJournalEntry> = struct<VerifyJournalEntry>({
  project: req(str),
  command: req(str),
  key: opt(str),
  ok: req(bool),
  millis: req(uint),
  at: req(uint),
  peak: opt(uint),
});

export const verifyLevel: Codec<VerifyLevel> = oneOf<VerifyLevel>('fast', 'full');

export const verifyVerdict: Codec<VerifyVerdict> = oneOf<VerifyVerdict>('passed', 'failed', 'notFinished', 'unchanged', 'leftOut');

export const verifyCheck: Codec<VerifyCheck> = struct<VerifyCheck>({
  command: req(str),
  verdict: req(verifyVerdict),
  millis: def(uint, () => 0),
  failures: some(list(str)),
  summary: some(str),
});

export const verifyOutcome: Codec<VerifyOutcome> = struct<VerifyOutcome>({
  level: req(verifyLevel),
  checks: req(list(verifyCheck)),
  millis: def(uint, () => 0),
  log: opt(str),
  reason: opt(str),
});

export const visualVersion: Codec<VisualVersion> = struct<VisualVersion>({
  messageId: req(str),
  block: req(uint),
  start: req(uint),
  end: req(uint),
  kind: req(visualKind),
  source: req(str),
  file: opt(str),
});

export const visualAnswer: Codec<VisualAnswer> = struct<VisualAnswer>({
  id: req(str),
  name: opt(str),
  kind: req(visualKind),
  versions: req(list(visualVersion)),
});
