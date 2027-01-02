// How the shapes of ../model.ts are read and written, as serde did it. Order matters: it is the order of the file.
import { type Codec, bool, def, external, fixed, f32, f64, i32, i64, json, jsonMap, list, loose, map, nullable, oneOf, opt, orNull, reading, req, set, some, str, struct, tagged, tuple, u32, u64, u8, unread, word } from './codec.ts';
import type { Access, ActChange, ActKind, Actor, ActorRole, AdvertisedCommand, AgentCommand, AppRef, Area, AutoAnswer, Away, BackgroundCommand, BackgroundList, BackgroundState, BackgroundWait, BatchAccess, BatchItem, BatchMode, BatchPreflight, BatchProof, BlockerKind, BranchOf, BrowserExtension, Change, ChangedLine, ChartItem, Checks, ChecksState, ChildWords, Choice, ClarifyDecision, CliSession, ConclusionSummary, ContextFill, ContextPart, Conversation, ConversationResults, CostBase, Delivered, Dictation, Dry, Effort, EndKind, Ended, Estimate, Experience, FaberAct, FailedCheck, FileInfo, FileReceipt, FolderState, Follow, FollowState, FollowUpTask, GuardFact, HelperTeam, Image, KeepGoing, KeepProgress, KeepWait, KitReport, LessonNote, LessonNoteState, LookOffer, MemberState, Message, ModelProfile, NativeFork, NativeGoalIntent, NativePoint, NativeRewind, Nudge, NumberItem, Outcome, OwnServer, OwnServerView, PaceNote, Parked, Part, PartState, Permission, PermissionMode, Pick, PieceData, Plan, PlanBatch, PlanContract, PlanCount, PlanPart, PlanSize, PlanStep, PreflightEnv, Present, ProcessId, Profile, Project, ProjectLimits, ProjectResultsView, ProjectStart, Proof, QuestionState, QueuedTurn, QuotaReading, ReasoningSummary, Recovery, ReplyState, ReplyStyle, Requirement, Results, ResultsCost, ReviewDepth, ReviewFinding, ReviewHistory, ReviewRound, ReviewRow, ReviewVerdict, RewindCoverage, RewindCursor, RewindPoint, Role, RunState, RunStateName, RunningItem, RunningList, RunsOn, SavedValue, SentPart, SentinelChecks, SentinelFailed, SentinelTool, Settings, Setup, SharedBlocker, SiteTab, SiteTabs, Stall, StallDiagnosis, StallDiagnosisKind, StallKind, Status, StepState, StepWorker, Stuck, StuckSign, Summary, TeamKind, TeamMessage, TeamState, TextItem, ThinkingMark, Told, ToolBreak, ToolDetail, ToolFacts, ToolUse, TranscriptPages, UnblockedBy, UsageLearned, UsagePart, UsagePartRow, UsagePartTotals, UsagePoint, UsageReport, UsageRow, UsageSpan, UsageStretch, UsageTotals, UsageWeights, UsageWindow, Vendor, VendorCost, VendorUsage, VerifyChecks, VersionAt, Versions, VisualFile, VisualKind, VisualPiece, WaitPr, WaitRestart, WaitingOn, Wake, WebSearch, WindowUsage, WorkCopy, WorkRisk, WorkSize, WrapUp } from '../model.ts';
import type { Appearance } from '../host.ts';
import type { PieceValue } from '../pieces.ts';
import { keptDecision } from './kept.ts';
import { interruptedChecks, savedWaitingOn, kindOrOther, presentOrNone } from './by-hand.ts';

export const actKind: Codec<ActKind> = oneOf<ActKind>('route', 'kit', 'wake', 'recovery', 'helper', 'commit', 'reach');

export const vendor: Codec<Vendor> = oneOf<Vendor>('claude', 'codex', 'gemini', 'local');

export const actorRole: Codec<ActorRole> = oneOf<ActorRole>('router', 'helper');

export const actor: Codec<Actor> = tagged<Actor, 'who'>('who', {
  faber: {
  },
  ai: {
      vendor: req(vendor),
      model: opt(str),
      role: req(actorRole),
  },
});

export const actChange: Codec<ActChange> = oneOf<ActChange>('composerModel', 'keepGoing', 'toolKit', 'checks', 'settings');

export const faberAct: Codec<FaberAct> = struct<FaberAct>({
  kind: req(actKind),
  actor: req(actor),
  what: req(str),
  why: opt(str),
  params: some((map(str) as Codec<Record<string, string>>)),
  change: opt(actChange),
  sent: opt(str),
});

export const backgroundState: Codec<BackgroundState> = oneOf<BackgroundState>('running', 'done', 'stopped', 'failed');

export const backgroundCommand: Codec<BackgroundCommand> = struct<BackgroundCommand>({
  id: req(str),
  conversationId: req(str),
  vendor: req(vendor),
  command: req(str),
  started: req(u64),
  output: req(str),
  state: req(backgroundState),
  stoppable: req(bool),
});

export const backgroundList: Codec<BackgroundList> = struct<BackgroundList>({
  revision: req(u64),
  items: req(list(backgroundCommand)),
});

export const batchAccess: Codec<BatchAccess> = struct<BatchAccess>({
  requiredTools: some(list(str)),
  requiredAccounts: some(list(str)),
  repeatedPattern: some(bool),
  failureCostHigh: some(bool),
}, { strict: true });

export const planBatch: Codec<PlanBatch> = struct<PlanBatch>({
  integratedCheck: req(str),
  items: req((map(batchAccess) as Codec<Record<string, BatchAccess>>)),
  changedAfter: def((map(u64) as Codec<Record<string, number>>), () => ({})),
});

export const batchItem: Codec<BatchItem> = struct<BatchItem>({
  id: req(str),
  title: req(str),
  requiredTools: req(list(str)),
  requiredAccounts: req(list(str)),
  dependsOn: req(list(str)),
  repeatedPattern: req(bool),
  failureCostHigh: req(bool),
});

export const preflightEnv: Codec<PreflightEnv> = struct<PreflightEnv>({
  folderPresent: req(bool),
  availableTools: req(set(str)),
  availableAccounts: req(set(str)),
});

export const blockerKind: Codec<BlockerKind> = oneOf<BlockerKind>('folder', 'tool', 'account', 'dependency');

export const sharedBlocker: Codec<SharedBlocker> = struct<SharedBlocker>({
  kind: req(blockerKind),
  prerequisite: nullable(str),
  itemIds: req(list(str)),
});

export const batchPreflight: Codec<BatchPreflight> = struct<BatchPreflight>({
  ready: req(list(batchItem)),
  blocked: req(list(str)),
  sharedBlockers: req(list(sharedBlocker)),
});

export const batchMode: Codec<BatchMode> = external<BatchMode>(['serial', 'parallel'], {
  pilotFirst: struct<{
      pilotId: string;
      restIds: string[];
  }>({
      pilotId: req(str),
      restIds: req(list(str)),
  }) as Codec<unknown>,
});

export const batchProof: Codec<BatchProof> = struct<BatchProof>({
  pieceProofs: req((map(bool) as Codec<Record<string, boolean>>)),
  integratedPassed: req(bool),
  integratedStale: req(bool),
  integratedRan: req(bool),
});

export const unblockedBy: Codec<UnblockedBy> = oneOf<UnblockedBy>('person', 'engine', 'quota', 'childWork');

export const stallDiagnosisKind: Codec<StallDiagnosisKind> = oneOf<StallDiagnosisKind>('pendingApproval', 'parkedAction', 'failedChecks', 'stuckLoop', 'quotaWait', 'waitingOnChildren', 'backgroundCommand', 'projectPaused');

export const stallDiagnosis: Codec<StallDiagnosis> = struct<StallDiagnosis>({
  lastProgress: req(str),
  missingOrBlocker: req(str),
  unblockedBy: req(unblockedBy),
  kind: req(stallDiagnosisKind),
});

export const siteTab: Codec<SiteTab> = struct<SiteTab>({
  id: req(str),
  url: def(str, () => ''),
  title: some(str),
});

export const siteTabs: Codec<SiteTabs> = struct<SiteTabs>({
  tabs: req(list(siteTab)),
  front: opt(str),
  agent: opt(str),
  next: some(u64),
  closed: some(list(siteTab)),
});

export const changedLine: Codec<ChangedLine> = struct<ChangedLine>({
  added: req(bool),
  text: req(str),
});

export const change: Codec<Change> = struct<Change>({
  added: req(u64),
  removed: req(u64),
  lines: req(list(changedLine)),
});

export const toolDetail: Codec<ToolDetail> = struct<ToolDetail>({
  pages: req(u64),
  bytes: req(u64),
  hash: req(str),
});

export const part: Codec<Part> = tagged<Part, 'type'>('type', {
  text: {
      text: req(str),
  },
  image: {
      mime: req(str),
      data: opt(str),
      stored: opt(toolDetail),
  },
  resource: {
      uri: req(str),
      mime: opt(str),
      text: opt(str),
  },
  json: {
      value: req(json),
  },
  ui: {
      uri: req(str),
      mime: req(str),
  },
});

export const runStateName: Codec<RunStateName> = oneOf<RunStateName>('working', 'waiting', 'concluded', 'unconcluded', 'stuck', 'failed', 'stopped', 'interrupted');

export const replyState: Codec<ReplyState> = oneOf<ReplyState>('new', 'concluded', 'ended', 'interrupted', 'stopped', 'failed');

export const toolFacts: Codec<ToolFacts> = struct<ToolFacts>({
  edited: some(list(str)),
  checks: def(u32, () => 0),
  failed: def(u32, () => 0),
  unnamed: some(list(str)),
});

export const guardFact: Codec<GuardFact> = tagged<GuardFact, 'kind'>('kind', {
  skipped: {
      file: req(str),
  },
  weakened: {
      file: req(str),
      removed: req(u32),
  },
  deleted: {
      file: req(str),
  },
  stub: {
      file: req(str),
  },
  outside: {
      files: req(list(str)),
      count: req(u32),
  },
});

export const usagePoint: Codec<UsagePoint> = struct<UsagePoint>({
  at: req(f64),
  used: req(f64),
  resets_at: req(f64),
});

export const usageSpan: Codec<UsageSpan> = struct<UsageSpan>({
  start: req(f64),
  end: req(f64),
  model: req(str),
  cost: nullable(f64),
  incomplete: def(bool, () => false),
});

export const usageLearned: Codec<UsageLearned> = struct<UsageLearned>({
  mass: req(list(f64)),
  covered: req(f64),
});

export const usageStretch: Codec<UsageStretch> = struct<UsageStretch>({
  model: req(str),
  ppd: req(f64),
});

export const usageWeights: Codec<UsageWeights> = struct<UsageWeights>({
  raw: def((map(f64) as Codec<Record<string, number>>), () => ({})),
  w: req((map(f64) as Codec<Record<string, number>>)),
  capacity: nullable(f64),
});

export const lookOffer: Codec<LookOffer> = struct<LookOffer>({
  reason: req(str),
  places: some(list(str)),
});

export const cliSession: Codec<CliSession> = struct<CliSession>({
  vendor: req(vendor),
  id: req(str),
  title: req(str),
  model: opt(str),
  updatedAt: req(u64),
});

export const advertisedCommand: Codec<AdvertisedCommand> = struct<AdvertisedCommand>({
  name: req(str),
  skill: req(bool),
  note: nullable(str),
});

export const agentCommand: Codec<AgentCommand> = struct<AgentCommand>({
  vendor: req(vendor),
  name: req(str),
  skill: req(bool),
  note: nullable(str),
});

export const area: Codec<Area> = oneOf<Area>('chat', 'project');

export const role: Codec<Role> = oneOf<Role>('user', 'assistant');

export const status: Codec<Status> = oneOf<Status>('streaming', 'done', 'stopped', 'error');

export const image: Codec<Image> = struct<Image>({
  mediaType: req(str),
  base64: req(str),
});

export const effort: Codec<Effort> = oneOf<Effort>('low', 'medium', 'high', 'xhigh');

export const paceNote: Codec<PaceNote> = struct<PaceNote>({
  kind: req(word<'step' | 'fast' | 'low' | 'learned' | 'limit'>()),
  vendor: req(vendor),
});

export const pick: Codec<Pick> = struct<Pick>({
  vendor: req(vendor),
  model: nullable(str),
  effort: req(word<Effort>()),
  reason: req(str),
  pace: nullable(paceNote),
});

export const recovery: Codec<Recovery> = struct<Recovery>({
  pick: req(pick),
  text: req(str),
  by_hand: req(bool),
  retried: req(bool),
  check: def(str, () => 'glance'),
  scope: def(str, () => ''),
  confidence: def(f64, () => 0.95),
});

export const transcriptPages: Codec<TranscriptPages> = struct<TranscriptPages>({
  pages: req(u64),
  failed: req(bool),
});

export const thinkingMark: Codec<ThinkingMark> = struct<ThinkingMark>({
  from: req(u64),
  at: req(u64),
  steps: req(u64),
});

export const verifyChecks: Codec<VerifyChecks> = struct<VerifyChecks>({
  passed: req(list(str)),
  failed: req(list(str)),
});

export const stuckSign: Codec<StuckSign> = oneOf<StuckSign>('waiting', 'repeat', 'failing', 'silent');

export const told: Codec<Told> = struct<Told>({
  id: req(str),
  text: req(str),
  taken: opt(bool),
});

export const teamState: Codec<TeamState> = oneOf<TeamState>('running', 'waitingLead', 'ended');

export const teamKind: Codec<TeamKind> = oneOf<TeamKind>('ask', 'answer', 'tell', 'noAnswer');

export const questionState: Codec<QuestionState> = oneOf<QuestionState>('waiting', 'answered', 'lapsed');

export const teamMessage: Codec<TeamMessage> = struct<TeamMessage>({
  id: req(str),
  from: req(str),
  to: req(str),
  fromName: req(str),
  toName: req(str),
  kind: req(teamKind),
  text: req(str),
  at: req(u64),
  question: opt(str),
  state: opt(questionState),
});

export const helperTeam: Codec<HelperTeam> = struct<HelperTeam>({
  name: req(str),
  job: req(str),
  title: req(str),
  files: req(list(str)),
  state: req(teamState),
  messages: req(list(teamMessage)),
});

export const runsOn: Codec<RunsOn> = struct<RunsOn>({
  model: req(str),
  effort: opt(str),
});

export const childWords: Codec<ChildWords> = struct<ChildWords>({
  at: req(u64),
  text: req(str),
});

export const appRef: Codec<AppRef> = struct<AppRef>({
  server: req(str),
  tool: req(str),
  uri: req(str),
  result: opt(toolDetail),
  ran: some(list(str)),
  config: opt(str),
});

export const toolUse: Codec<ToolUse> = struct<ToolUse>({
  id: req(str),
  name: req(str),
  input: req(json),
  ok: opt(bool),
  exitCode: opt(i32),
  interrupted: some(bool),
  output: opt(str),
  parts: some(list(part)),
  verify_checks: opt(verifyChecks),
  failure_tail: opt(str),
  declined: some(bool),
  parent: opt(str),
  sign: unread(opt(stuckSign)),
  facts: opt(toolFacts),
  check: some(bool),
  started: opt(u64),
  ended: opt(u64),
  made: opt(u64),
  told: some(list(told)),
  team: opt(helperTeam),
  runsOn: opt(runsOn),
  words: some(list(childWords)),
  wordsCut: some(bool),
  wordsChars: opt(u64),
  transcript: opt(transcriptPages),
  detail: opt(toolDetail),
  at: opt(u64),
  change: opt(change),
  app: opt(appRef),
});

export const parked: Codec<Parked> = struct<Parked>({
  toolUseId: req(str),
  tool: req(str),
  kind: def(reading(word<Parked['kind']>(), kindOrOther), () => 'other'),
  label: def(str, () => ''),
  does: some(word<'delete' | 'history' | 'publish' | 'install' | 'network'>()),
  at: def(u64, () => 0),
});

export const permission: Codec<Permission> = struct<Permission>({
  requestId: req(str),
  tool: req(str),
  input: req(json),
  askedAt: opt(u64),
});

export const fileInfo: Codec<FileInfo> = struct<FileInfo>({
  path: req(str),
  size: req(u64),
});

export const lessonNoteState: Codec<LessonNoteState> = oneOf<LessonNoteState>('learned', 'asking', 'undone');

export const lessonNote: Codec<LessonNote> = struct<LessonNote>({
  id: req(str),
  state: req(lessonNoteState),
  say: req(str),
  example: some(str),
  when: some(str),
  how: some(list(str)),
});

export const visualKind: Codec<VisualKind> = oneOf<VisualKind>('html', 'svg', 'mermaid');

export const visualFile: Codec<VisualFile> = struct<VisualFile>({
  path: req(str),
  kind: req(visualKind),
  source: req(str),
});

export const reviewFinding: Codec<ReviewFinding> = struct<ReviewFinding>({
  line: req(u32),
  file: req(str),
  at: nullable(u32),
  what: req(str),
  should: req(str),
  evidence: some(str),
  severity: opt(word<'P0' | 'P1' | 'P2' | 'P3'>()),
  visible: some(bool),
  reviewers: req(list(str)),
});

export const reviewRound: Codec<ReviewRound> = struct<ReviewRound>({
  call: opt(str),
  lines: req(tuple(u32, u32, u32, u32, u32)),
  total: req(u32),
  reviewers: req(list(str)),
  scores: some(list(tuple(str, tuple(u32, u32, u32, u32, u32)))),
  omitted: some(list(str)),
  jesters: req(list(str)),
  agreed: req(list(reviewFinding)),
  notes: req(list(reviewFinding)),
});

export const reviewHistory: Codec<ReviewHistory> = struct<ReviewHistory>({
  rounds: req(list(reviewRound)),
  stop: opt(str),
});

export const kitReport: Codec<KitReport> = struct<KitReport>({
  ids: req(list(str)),
  jobs: req(list(str)),
  suggested: nullable(str),
  method: req(str),
  error: opt(str),
});

export const sentPart: Codec<SentPart> = struct<SentPart>({
  kind: req(word<'instructions' | 'card' | 'group' | 'projectFile' | 'skills' | 'guide' | 'byFaber' | 'before' | 'after' | 'message' | 'server' | 'faberTools' | 'mode' | 'modelInstructions'>()),
  cut: some(bool),
  name: opt(str),
  text: opt(str),
});

export const rewindCoverage: Codec<RewindCoverage> = struct<RewindCoverage>({
  saved: req(u64),
  skipped: req(u64),
  unavailable: req(bool),
  incomplete: req(bool),
});

export const rewindCursor: Codec<RewindCursor> = struct<RewindCursor>({
  entry: nullable(str),
  turn: nullable(str),
});

export const rewindPoint: Codec<RewindPoint> = struct<RewindPoint>({
  id: req(str),
  messageId: req(str),
  turnId: req(str),
  at: req(u64),
  coverage: req(rewindCoverage),
  sealed: req(bool),
  cursor: req(rewindCursor),
});

export const nativePoint: Codec<NativePoint> = struct<NativePoint>({
  session: req(str),
  cursor: req(rewindCursor),
});

export const nudge: Codec<Nudge> = struct<Nudge>({
  reason: req(str),
  vendor: req(vendor),
  model: req(str),
  effort: req(word<Effort>()),
});

export const followState: Codec<FollowState> = oneOf<FollowState>('pending', 'failing', 'conflict', 'passing', 'merged', 'closed', 'stopped');

export const follow: Codec<Follow> = struct<Follow>({
  repo: req(str),
  number: req(u64),
  url: req(str),
  state: req(followState),
  failed: some(list(str)),
  failing: some(u64),
  head: opt(str),
  woke: opt(str),
  held: some(bool),
  kept: some(bool),
  problem: opt(str),
  since: req(u64),
});

export const waitRestart: Codec<WaitRestart> = external<WaitRestart>(['resumed'], {
  needsSend: struct<{
      after: string;
  }>({
      after: req(str),
  }) as Codec<unknown>,
});

export const wake: Codec<Wake> = struct<Wake>({
  why: req(str),
  pr: opt(u64),
  checks: some(list(str)),
  ids: some(list(str)),
  waitRestart: opt(waitRestart),
});

export const autoAnswer: Codec<AutoAnswer> = struct<AutoAnswer>({
  question: req(str),
  answer: req(str),
  others: some(list(str)),
});

export const away: Codec<Away> = struct<Away>({
  minutes: req(u32),
  turns: req(u32),
  switches: req(u32),
  answered: req(u32),
});

export const checksState: Codec<ChecksState> = oneOf<ChecksState>('running', 'passed', 'failed', 'needsYou');

export const failedCheck: Codec<FailedCheck> = struct<FailedCheck>({
  command: req(str),
  lines: some(list(str)),
});

export const checks: Codec<Checks> = struct<Checks>({
  state: req(checksState),
  passed: def(u32, () => 0),
  failed: some(list(failedCheck)),
});

export const outcome: Codec<Outcome> = oneOf<Outcome>('done', 'blocked', 'needsYou');

export const requirement: Codec<Requirement> = struct<Requirement>({
  asked: req(str),
  proof: some(str),
  confirmed: some(bool),
});

export const conclusionSummary: Codec<ConclusionSummary> = struct<ConclusionSummary>({
  did: req(str),
  result: req(str),
  notDone: some(str),
  verified: some(str),
  requirements: some(list(requirement)),
  assumed: some(str),
  couldNotReach: some(str),
  leftOut: some(str),
});

export const proof: Codec<Proof> = struct<Proof>({
  confirmed: req(u32),
  total: req(u32),
  missing: some(list(str)),
  unchecked: some(bool),
  failed: some(bool),
  facts: some(list(guardFact)),
  noCheck: some(bool),
  labelled: some(bool),
});

export const present: Codec<Present> = oneOf<Present>('comparison', 'media', 'sites', 'summary');

export const wrapUp: Codec<WrapUp> = struct<WrapUp>({
  recap: req(str),
  ask: opt(str),
  actions: some(list(str)),
  done: some(bool),
  answered: opt(str),
  outcome: opt(outcome),
  summary: opt(conclusionSummary),
  proof: opt(proof),
  present: fixed(opt(present), presentOrNone),
});

export const stallKind: Codec<StallKind> = oneOf<StallKind>('quiet', 'compacting', 'repeat', 'failing');

export const stall: Codec<Stall> = struct<Stall>({
  kind: req(stallKind),
  minutes: opt(u32),
});

const plainMessage: Codec<Message> = struct<Message>({
  id: req(str),
  role: req(role),
  text: req(str),
  visualFiles: some(list(visualFile)),
  visualFileCount: unread(opt(u64)),
  textBreaks: opt(list(u64)),
  activityEnd: opt(u64),
  thinkingMarks: some(list(thinkingMark)),
  at: req(u64),
  took: opt(u64),
  images: opt(list(image)),
  attachments: opt(list(str)),
  vendor: opt(vendor),
  model: opt(str),
  askedModel: opt(str),
  effort: opt(word<Effort>()),
  reason: opt(str),
  overloadRetry: opt(u64),
  thinking: opt(str),
  tools: opt(list(toolUse)),
  review: opt(reviewHistory),
  toolKit: opt(kitReport),
  sent: some(list(sentPart)),
  commits: some(list(str)),
  needsYou: some(bool),
  permissions: opt(list(permission)),
  files: opt(list(fileInfo)),
  status: opt(status),
  error: opt(str),
  costUsd: opt(f64),
  inputTokens: opt(u64),
  outputTokens: opt(u64),
  cacheReadTokens: opt(u64),
  cacheWriteTokens: opt(u64),
  cacheWrite1hTokens: opt(u64),
  cacheWarmUntil: opt(u64),
  parked: opt(list(parked)),
  parkedMore: opt(u32),
  parkedSeen: opt(bool),
  incomplete: opt(bool),
  pace: opt(paceNote),
  mode: opt(str),
  note: opt(str),
  rewind: opt(rewindPoint),
  nativePoint: opt(nativePoint),
  waitUntil: opt(f64),
  movedFrom: opt(vendor),
  movedFromModel: opt(str),
  recovery: opt(recovery),
  nudge: opt(nudge),
  selfCheck: some(bool),
  look: opt(lookOffer),
  lesson: opt(lessonNote),
  follow: opt(follow),
  wake: opt(wake),
  acts: some(list(faberAct)),
  closed: some(bool),
  joins: some(bool),
  conclusionRequested: some(bool),
  conclusionError: opt(str),
  proofAsks: some(u8),
  foldKept: some(list(keptDecision)),
  foldLost: some(bool),
  halt: opt(str),
  autoAnswers: opt(list(autoAnswer)),
  away: opt(away),
  checks: opt(checks),
  movedAt: opt(u64),
  finishedAt: opt(u64),
  now: opt(str),
  nowAt: opt(u64),
  openingSession: unread(some(bool)),
  wrapUp: opt(wrapUp),
  replyChecks: unread(some(list(tuple(str, bool)))),
  stall: unread(opt(stall)),
});
export const message: Codec<Message> = reading(plainMessage, interruptedChecks);

export const keepWait: Codec<KeepWait> = struct<KeepWait>({
  why: req(word<'retry' | 'rest' | 'command' | 'busy' | 'start' | 'question' | 'account'>()),
  until: req(f64),
});

export const keepGoing: Codec<KeepGoing> = struct<KeepGoing>({
  turns: req(u32),
  work: def(u32, () => 0),
  failed: req(u32),
  waitUntil: opt(f64),
  idle: def(u32, () => 0),
  lastError: opt(str),
  since: def(u64, () => 0),
  switches: def(u32, () => 0),
  answered: def(u32, () => 0),
  waiting: opt(keepWait),
  failedOn: opt(str),
});

export const keepProgress: Codec<KeepProgress> = struct<KeepProgress>({
  turns: req(u32),
  since: req(u64),
  last: opt(str),
});

export const stepState: Codec<StepState> = oneOf<StepState>('pending', 'active', 'done');

export const memberState: Codec<MemberState> = oneOf<MemberState>('running', 'waiting', 'done', 'failed', 'stopped');

export const stepWorker: Codec<StepWorker> = struct<StepWorker>({
  conversation: req(str),
  branch: some(str),
  base: some(str),
  joining: some(bool),
});

export const planStep: Codec<PlanStep> = struct<PlanStep>({
  id: some(str),
  text: req(str),
  state: req(stepState),
  conversation: opt(str),
  member: opt(memberState),
  evidence: opt(str),
  check: opt(str),
  files: some(list(str)),
  waits: some(list(str)),
  read: some(bool),
  worker: opt(stepWorker),
});

export const partState: Codec<PartState> = oneOf<PartState>('missing', 'now', 'done', 'redo');

export const planPart: Codec<PlanPart> = struct<PlanPart>({
  id: req(str),
  area: req(str),
  name: req(str),
  state: req(partState),
  example: opt(str),
  why: opt(str),
  evidence: opt(str),
  since: req(u64),
  removed: def(bool, () => false),
  pictures: def(list(str), () => []),
  before: opt(str),
  tries: some(u32),
  tries_passed: some(bool),
});

export const planSize: Codec<PlanSize> = oneOf<PlanSize>('small', 'normal', 'risky');

export const planContract: Codec<PlanContract> = struct<PlanContract>({
  size: some(planSize, (v) => v === 'small'),
  extends: opt(str),
  newBecause: opt(str),
  proof: opt(str),
  target: opt(str),
  batch: opt(planBatch),
});

export const estimate: Codec<Estimate> = struct<Estimate>({
  cents: req(u32),
  base: req(u64),
  economy: def(bool, () => false),
});

export const plan: Codec<Plan> = struct<Plan>({
  steps: req(list(planStep)),
  parts: some(list(planPart)),
  size: some(planSize, (v) => v === 'small'),
  raisedBecause: opt(word<'credentials' | 'data' | 'outside' | 'publish' | 'delete' | 'unknown'>()),
  contract: opt(planContract),
  at: req(u64),
  partsAt: some(u64),
  earlier: some(u32),
  estimate: opt(estimate),
});

export const planCount: Codec<PlanCount> = struct<PlanCount>({
  done: req(u32),
  total: req(u32),
});

export const versionAt: Codec<VersionAt> = struct<VersionAt>({
  conversationId: req(str),
  messageId: req(str),
});

export const versions: Codec<Versions> = struct<Versions>({
  messageId: req(str),
  at: req(u64),
  list: req(list(versionAt)),
});

export const branchOf: Codec<BranchOf> = struct<BranchOf>({
  conversationId: req(str),
  messageId: req(str),
});

export const choice: Codec<Choice> = struct<Choice>({
  vendor: req(word<Vendor | 'auto'>()),
  model: opt(str),
  effort: opt(effort),
});

export const queuedTurn: Codec<QueuedTurn> = struct<QueuedTurn>({
  id: req(str),
  text: req(str),
  images: opt(list(image)),
  attachments: opt(list(str)),
  choice: req(choice),
  at: req(u64),
  sending: some(bool),
  held: some(bool),
  after: some(bool),
  wake: opt(wake),
});

export const backgroundWait: Codec<BackgroundWait> = struct<BackgroundWait>({
  commands: req(u32),
  agents: req(u32),
  label: req(str),
  since: req(u64),
});

export const waitPr: Codec<WaitPr> = struct<WaitPr>({
  number: req(u64),
  head: opt(str),
  state: req(followState),
  pushed: some(bool),
});

export const waitingOn: Codec<WaitingOn> = reading(struct<WaitingOn>({
  ids: some(list(str)),
  note: some(str),
  since: loose(req(u64)),
  until: loose(req(u64)),
  problem: opt(str),
  storageBlocked: some(bool),
  pr: opt(waitPr),
}), savedWaitingOn);

export const followUpTask: Codec<FollowUpTask> = struct<FollowUpTask>({
  title: req(str),
  file: req(str),
  revision: loose(req(str)),
  sent: def(bool, () => false),
  message: opt(str),
  ready: def(bool, () => false),
});

export const nativeGoalIntent: Codec<NativeGoalIntent> = struct<NativeGoalIntent>({
  thread: req(str),
  hold: req(bool),
});

export const workCopy: Codec<WorkCopy> = struct<WorkCopy>({
  path: req(str),
  branch: req(str),
  root: loose(req(str)),
  sub: some(str),
  base: opt(str),
});

export const costBase: Codec<CostBase> = struct<CostBase>({
  session: req(str),
  total: req(f64),
});

export const permissionMode: Codec<PermissionMode> = oneOf<PermissionMode>('ask', 'acceptEdits', 'plan', 'auto', 'dontAsk');

export const access: Codec<Access> = struct<Access>({
  level: req(permissionMode),
  epoch: opt(str),
  revision: opt(str),
  beforePlan: opt(permissionMode),
  wasDefault: some(bool),
});

export const endKind: Codec<EndKind> = oneOf<EndKind>('done', 'unconcluded', 'interrupted', 'needsYou', 'failed');

export const ended: Codec<Ended> = struct<Ended>({
  at: req(u64),
  kind: req(endKind),
  workMs: req(u64),
  line: opt(str),
});

export const contextFill: Codec<ContextFill> = struct<ContextFill>({
  used: req(u64),
  window: req(u64),
});

export const stuck: Codec<Stuck> = struct<Stuck>({
  noticedAt: req(u64),
  since: req(u64),
  turns: req(u32),
  wallMs: def(u64, () => 0),
  usd: req(f64),
  askedAt: opt(u64),
  askTurns: def(u32, () => 0),
});

export const savedValue: Codec<SavedValue> = struct<SavedValue>({
  messageId: req(str),
  block: req(u64),
  source: req(str),
  value: req(json),
});

export const nativeRewind: Codec<NativeRewind> = struct<NativeRewind>({
  thread: req(str),
  before_turn: req(str),
});

export const nativeFork: Codec<NativeFork> = struct<NativeFork>({
  vendor: req(vendor),
  point: req(nativePoint),
});

export const conversation: Codec<Conversation> = struct<Conversation>({
  followUps: some(list(followUpTask)),
  id: req(str),
  title: req(str),
  titledByFaber: some(bool),
  temporary: some(bool),
  temporaryAttachments: some(list(str)),
  choice: opt(choice),
  codexPlan: some(bool),
  codexGoalIntent: opt(nativeGoalIntent),
  area: req(area),
  projectId: opt(str),
  workingFolder: opt(str),
  projectStartPending: some(bool),
  copy: opt(workCopy),
  sessions: def(map(str, vendor), () => ({})),
  sessionKits: some(map(tuple(str, list(str), orNull(str)), vendor)),
  sessionStartCards: some(map(tuple(str, str), vendor)),
  sessionResourceDigests: some(map(str, vendor)),
  sessionGuideDigests: some(map(str, vendor)),
  sessionInstructionDigests: some(map(str, vendor)),
  tentative: some(map(str, vendor)),
  commandGate: some(bool),
  costBase: some(map(costBase, vendor)),
  allowAlways: opt(list(str)),
  allowAlwaysEpochs: some((map(str) as Codec<Record<string, string>>)),
  access: opt(access),
  branchOf: opt(branchOf),
  summaryOrigin: opt(branchOf),
  startedBy: opt(str),
  sideOf: opt(str),
  delegatedSkills: some(list(str)),
  pendingParentReport: some(bool),
  emptyEnds: some(list(str)),
  waitingOn: opt(waitingOn),
  goalFix: opt(str),
  spentUsd: some(f64),
  estimate: opt(estimate),
  userName: opt(str),
  personaVersion: opt(u32),
  createdAt: req(u64),
  updatedAt: req(u64),
  queued: some(list(queuedTurn)),
  keepGoing: opt(keepGoing),
  biggerOffered: some(bool),
  archivedAt: opt(u64),
  pinnedAt: opt(u64),
  ended: opt(ended),
  context: opt(contextFill),
  freshAfter: opt(str),
  plan: opt(plan),
  stuck: opt(stuck),
  messages: req(list(message)),
  earlier: some(u64),
  pieceValues: some(list(savedValue)),
  browser: opt(siteTabs),
  rewindNotice: opt(str),
  rewindSummary: opt(str),
  rewindNative: opt(nativeRewind),
  nativeFork: opt(nativeFork),
});

export const contextPart: Codec<ContextPart> = struct<ContextPart>({
  key: req(str),
  tokens: req(u64),
});

export const projectLimits: Codec<ProjectLimits> = struct<ProjectLimits>({
  maxConcurrent: opt(u32),
  proposeBeforeStart: some(bool),
  maxPendingReviews: opt(u32),
  requirePublishApproval: some(bool),
}, { extra: true });

export const projectStart: Codec<ProjectStart> = struct<ProjectStart>({
  choice: req(choice),
  access: req(permissionMode),
});

export const project: Codec<Project> = struct<Omit<Project, 'state' | 'repository'>>({
  id: req(str),
  name: req(str),
  path: req(str),
  separateCopies: loose(def(bool, () => true)),
  disabledMcpServers: some(set(str)),
  paused: some(bool),
  limits: some(projectLimits, (v) => Object.values(v).every((x) => x === undefined || x === null || x === false)),
  starts: opt(projectStart),
}, { extra: true }) as Codec<Project>;

export const delivered: Codec<Delivered> = struct<Delivered>({
  files: req(u32),
  edits: req(u32),
  checksRun: req(u32),
  checksPassed: req(u32),
  checksFailed: req(u32),
  commits: req(u32),
  prs: req(u32),
  artifacts: req(u32),
  answers: req(u32),
  concluded: req(bool),
});

export const vendorCost: Codec<VendorCost> = struct<VendorCost>({
  turns: req(u32),
  workMs: req(u64),
  usd: req(f64),
  outputTokens: req(u64),
});

export const resultsCost: Codec<ResultsCost> = struct<ResultsCost>({
  turns: req(u32),
  workMs: req(u64),
  spanMs: req(u64),
  usd: req(f64),
  inputTokens: req(u64),
  outputTokens: req(u64),
  unpriced: def(u32, () => 0),
  byVendor: req(map(vendorCost, vendor)),
});

export const dry: Codec<Dry> = struct<Dry>({
  turns: req(u32),
  byItself: req(u32),
  since: nullable(u64),
  workMs: req(u64),
  usd: req(f64),
});

export const results: Codec<Results> = struct<Results>({
  delivered: req(delivered),
  cost: req(resultsCost),
  lastDelivery: nullable(u64),
  dry: req(dry),
});

export const summary: Codec<Summary> = struct<Summary>({
  followUps: some(list(followUpTask)),
  id: req(str),
  reason: opt(word<NonNullable<Summary['reason']>>()),
  title: req(str),
  area: req(area),
  projectId: opt(str),
  branch: opt(str),
  updatedAt: req(u64),
  keepGoing: some(bool),
  archived: some(bool),
  pinnedAt: opt(u64),
  startedBy: opt(str),
  sideOf: opt(str),
  waitingOn: opt(waitingOn),
  childState: opt(word<'working' | 'waiting' | 'stopped' | 'done' | 'failed'>()),
  childChoice: opt(choice),
  childLine: opt(str),
  ended: opt(ended),
  state: opt(runStateName),
  replyState: opt(replyState),
  plan: opt(planCount),
  results: opt(results),
  stuck: some(bool),
});

export const runState: Codec<RunState> = oneOf<RunState>('working', 'needsYou');

export const runningItem: Codec<RunningItem> = struct<RunningItem>({
  conversationId: req(str),
  turnId: req(str),
  title: req(str),
  area: req(area),
  projectId: opt(str),
  vendor: opt(vendor),
  model: opt(str),
  state: req(runState),
  since: req(u64),
  permissions: req(list(permission)),
  parked: some(list(parked)),
  parkedMore: some(u32),
  stuck: some(list(str)),
  stall: opt(stall),
  stallDiagnosis: opt(stallDiagnosis),
  waitUntil: opt(f64),
  held: opt(tuple(u64, str)),
  keepGoing: some(bool),
  keepWait: opt(keepWait),
  waitingOn: opt(waitingOn),
  background: opt(backgroundWait),
  keepProgress: opt(keepProgress),
  settled: some(bool),
  plan: opt(planCount),
  now: opt(str),
});

export const runningList: Codec<RunningList> = struct<RunningList>({
  revision: req(u64),
  items: req(list(runningItem)),
});

export const quotaReading: Codec<QuotaReading> = struct<QuotaReading>({
  vendor: req(vendor),
  window: req(str),
  used: req(f64),
  resetsAt: req(f64),
});

export const webSearch: Codec<WebSearch> = oneOf<WebSearch>('off', 'cached', 'live');

export const reasoningSummary: Codec<ReasoningSummary> = oneOf<ReasoningSummary>('default', 'auto', 'concise', 'detailed', 'none');

export const replyStyle: Codec<ReplyStyle> = oneOf<ReplyStyle>('default', 'short', 'explained', 'own');

export const setup: Codec<Setup> = oneOf<Setup>('done', 'skipped');

export const experience: Codec<Experience> = oneOf<Experience>('beginner', 'experienced');

export const dictation: Codec<Dictation> = struct<Dictation>({
  language: opt(str),
  model: opt(str),
  device: opt(str),
  words: some(list(str)),
}, { strict: true });

export const browserExtension: Codec<BrowserExtension> = struct<BrowserExtension>({
  folder: req(str),
  enabled: req(bool),
});

export const profile: Codec<Profile> = oneOf<Profile>('chat', 'browser', 'tools');

export const settings: Codec<Settings> = struct<Settings>({
  defaultModel: opt(choice),
  blockedHosts: opt(list(str)),
  appearance: opt((jsonMap as unknown as Codec<Appearance>)),
  userHooks: opt(bool),
  permissions: opt(permissionMode),
  webSearch: opt(webSearch),
  reasoningSummary: opt(reasoningSummary),
  replyStyle: opt(replyStyle),
  replyStyleText: opt(str),
  notifications: opt(bool),
  notificationSound: opt(bool),
  language: opt(str),
  setup: opt(setup),
  experience: opt(experience),
  tutorialDone: opt(bool),
  userName: opt(str),
  keepAwake: opt(bool),
  resumeInterrupted: opt(bool),
  autostart: opt(bool),
  strongerWhenStuck: opt(bool),
  automationsOff: opt(list(str)),
  grantsEpoch: opt(str),
  permissionsRevision: opt(str),
  beforePlan: opt(permissionMode),
  previews: opt(bool),
  faberTrust: opt(bool),
  seeOtherWindows: opt(bool),
  programsOutOfReach: opt(list(str)),
  showAssumptions: opt(bool),
  mcpApps: opt(bool),
  dictation: opt(dictation),
  terminalShell: opt(str),
  terminalFontSize: opt(u8),
  terminalScrollback: opt(u32),
  extensionDevMode: opt(bool),
  extensionReload: opt(bool),
  browserExtensions: opt(list(browserExtension)),
  profile: opt(profile),
}, { extra: true });

export const processId: Codec<ProcessId> = struct<ProcessId>({
  pid: req(u32),
  startedAt: req(u64),
});

export const folderState: Codec<FolderState> = oneOf<FolderState>('present', 'missing', 'disconnected');

export const ownServer: Codec<OwnServer> = struct<OwnServer>({
  name: req(str),
  revision: def(str, () => ''),
  command: some(str),
  args: some(list(str)),
  env: some((map(str) as Codec<Record<string, string>>)),
  url: some(str),
  headers: some((map(str) as Codec<Record<string, string>>)),
  use: some(str),
}, { extra: true });

const ownMode = oneOf<'auto' | 'always' | 'off'>('auto', 'always', 'off');
export const ownServerView: Codec<OwnServerView> = struct<OwnServerView>({
  name: req(str),
  command: req(str),
  args: req(list(str)),
  url: req(str),
  env: req(list(str)),
  headers: req(list(str)),
  off: req(bool),
  use: some(str),
  mode: some(ownMode),
  modes: some(map(ownMode) as Codec<Record<string, 'auto' | 'always' | 'off'>>),
});

export const numberItem: Codec<NumberItem> = struct<NumberItem>({
  label: req(str),
  value: req(str),
}, { strict: true });

export const chartItem: Codec<ChartItem> = struct<ChartItem>({
  label: req(str),
  value: req(f64),
}, { strict: true });

export const textItem: Codec<TextItem> = struct<TextItem>({
  label: req(str),
  text: req(str),
}, { strict: true });

export const pieceData: Codec<PieceData> = tagged<PieceData, 'type'>('type', {
  number: {
      title: req(str),
      items: req(list(numberItem)),
  },
  table: {
      title: req(str),
      columns: req(list(str)),
      rows: req(list(list(str))),
  },
  chart: {
      title: req(str),
      items: req(list(chartItem)),
  },
  calculation: {
      title: req(str),
      label: req(str),
      min: req(f64),
      max: req(f64),
      step: req(f64),
      value: req(f64),
      expression: req(str),
  },
  checklist: {
      title: req(str),
      items: req(list(str)),
  },
  tabs: {
      title: req(str),
      items: req(list(textItem)),
  },
  steps: {
      title: req(str),
      items: req(list(str)),
  },
  form: {
      title: req(str),
      options: req(list(str)),
  },
  notice: {
      title: req(str),
      text: req(str),
  },
  timeline: {
      title: req(str),
      items: req(list(textItem)),
  },
}, { strict: true });

export const visualPiece: Codec<VisualPiece> = struct<VisualPiece>({
  messageId: req(str),
  block: req(u64),
  start: req(u64),
  end: req(u64),
  data: req(pieceData),
  value: req((json as Codec<PieceValue>)),
});

export const fileReceipt: Codec<FileReceipt> = struct<FileReceipt>({
  toolId: req(str),
  started: req(u64),
  ended: req(u64),
  kind: req(word<'check' | 'inspection'>()),
});

export const conversationResults: Codec<ConversationResults> = struct<ConversationResults>({
  id: req(str),
  title: req(str),
  results: req(results),
});

export const projectResultsView: Codec<ProjectResultsView> = struct<ProjectResultsView>({
  total: req(results),
  conversations: req(list(conversationResults)),
});

export const reviewDepth: Codec<ReviewDepth> = oneOf<ReviewDepth>('none', 'single', 'crossMaker');

export const reviewRow: Codec<ReviewRow> = struct<ReviewRow>({
  line: req(u32),
  file: req(str),
  at: nullable(u32),
  what: req(str),
  should: req(str),
  evidence: some(str),
  severity: opt(word<'P0' | 'P1' | 'P2' | 'P3'>()),
  visible: some(bool),
});

export const reviewVerdict: Codec<ReviewVerdict> = struct<ReviewVerdict>({
  lines: req(tuple(u32, u32, u32, u32, u32)),
  rows: req(list(reviewRow)),
});

export const modelProfile: Codec<ModelProfile> = struct<ModelProfile>({
  vendor: req(vendor),
  model: req(str),
  effort: req(word<Effort>()),
  iq: req(u8),
  agent: req(u8),
  secs: req(f32),
  cost: req(f32),
});

export const workSize: Codec<WorkSize> = oneOf<WorkSize>('small', 'medium', 'large');

export const workRisk: Codec<WorkRisk> = oneOf<WorkRisk>('low', 'medium', 'high');

export const clarifyDecision: Codec<ClarifyDecision> = external<ClarifyDecision>(['clear', 'directions'], {
  ask: str as Codec<unknown>,
});

export const sentinelFailed: Codec<SentinelFailed> = struct<SentinelFailed>({
  version: def(str, () => ''),
  saw: def(str, () => ''),
});

export const sentinelTool: Codec<SentinelTool> = struct<SentinelTool>({
  version: def(str, () => ''),
  pass: def(list(str), () => []),
  fail: def((map(sentinelFailed) as Codec<Record<string, SentinelFailed>>), () => ({})),
  models: def(list(str), () => []),
});

export const toolBreak: Codec<ToolBreak> = struct<ToolBreak>({
  vendor: req(vendor),
  kind: req(word<'guide' | 'tools' | 'skills' | 'models'>()),
  version: req(str),
  saw: req(str),
});

export const sentinelChecks: Codec<SentinelChecks> = struct<SentinelChecks>({
  tools: def(map(sentinelTool, vendor), () => ({})),
});

export const windowUsage: Codec<WindowUsage> = struct<WindowUsage>({
  name: req(str),
  used: req(f64),
  elapsed: req(f64),
  expected: req(f64),
  resetsAt: req(f64),
  readAt: req(f64),
  uncounted: nullable(f64),
});

export const vendorUsage: Codec<VendorUsage> = struct<VendorUsage>({
  vendor: req(vendor),
  plan: nullable(str),
  state: req(word<'ok' | 'spare' | 'fast' | 'low' | 'out' | 'unknown'>()),
  learning: req(bool),
  relearning: req(bool),
  outsideShare: nullable(f64),
  foreignUse: req(bool),
  overageOn: req(bool),
  billedPerUse: req(bool),
  billingUnknown: req(bool),
  askForPlan: req(bool),
  paidPossible: req(bool),
  ownSpendUsd: req(f64),
  spendDays: loose(req(list(tuple(i64, f64, u32)))),
  unmetered: req(u32),
  counting: req(bool),
  windows: req(list(windowUsage)),
});

export const usagePart: Codec<UsagePart> = oneOf<UsagePart>('main', 'router', 'clarify', 'title', 'plan', 'compact', 'review', 'helper', 'secondOpinion', 'aside', 'creativeJudge', 'recovery', 'lesson', 'watcher');

export const usagePartTotals: Codec<UsagePartTotals> = struct<UsagePartTotals>({
  calls: def(u64, () => 0),
  apiValueUsd: def(f64, () => 0),
  unmetered: def(u32, () => 0),
});

export const usageWindow: Codec<UsageWindow> = oneOf<UsageWindow>('24h', '7d', '30d', '90d');

export const usageTotals: Codec<UsageTotals> = struct<UsageTotals>({
  replies: req(u64),
  inputTokens: req(u64),
  outputTokens: req(u64),
  cacheReadTokens: req(u64),
  cacheWriteTokens: req(u64),
  apiValueUsd: req(f64),
  unpricedReplies: req(u64),
  partialReplies: req(u64),
  mixedReplies: req(u64),
  cacheHitShare: nullable(f64),
});

export const usageRow: Codec<UsageRow> = struct<UsageRow>({
  vendor: nullable(vendor),
  projectId: nullable(str),
  usage: req(usageTotals),
});

export const usagePartRow: Codec<UsagePartRow> = struct<UsagePartRow>({
  part: req(usagePart),
  calls: req(u64),
  apiValueUsd: req(f64),
  unmetered: req(u32),
  overhead: req(bool),
});

export const usageReport: Codec<UsageReport> = struct<UsageReport>({
  start: req(u64),
  end: req(u64),
  total: req(usageTotals),
  rows: req(list(usageRow)),
  unreadableConversations: req(u64),
  parts: some(list(usagePartRow)),
  overheadUsd: req(f64),
});
