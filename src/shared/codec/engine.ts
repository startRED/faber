// How the shapes of ../engine.ts are read and written, as serde did it. Order matters: it is the order of the file.
import { type Codec, bool, def, f32, f64, int, json, list, map, nothing, nullable, oneOf, opt, req, some, str, struct, tagged, tuple, uint, word } from './codec.ts';
import type { AccountStatus, AnswerPage, Aside, BranchRequest, ChangedBy, Delivery, DownloadAction, DownloadState, EngineEvent, EngineState, HookCommand, HookGroup, HookPreview, HookSettings, LessonChange, LessonList, LessonOutcome, LessonResult, LocalAbout, LocalAdded, LocalCardUse, LocalChoice, LocalDownload, LocalModelsView, LocalState, LocalStatus, LocalTested, LocalUse, McpAppCall, McpAppView, ModelInfo, OwnEngine, PicturePair, Room, RoomPicture, RunAppOutput, RunAppView, SendRequest, SitePicture, TerminalOpened, UsageHistory, WaitCheck, WarmRequest } from '../engine.ts';
import { area, backgroundCommand, backgroundList, choice, contextFill, contextPart, fileReceipt, image, message, permissionMode, plan, project, queuedTurn, quotaReading, runningItem, runningList, settings, summary, usagePartRow, usageRow, usageTotals, vendor, vendorUsage } from './model.ts';
import { attachment, chatGroup, lesson, lessonState, localModel } from './store.ts';
import { uncleanExit } from './projects.ts';

export const accountStatus: Codec<AccountStatus> = oneOf<AccountStatus>('signedIn', 'signedOut', 'unknown');

export const hookPreview: Codec<HookPreview> = struct<HookPreview>({
  file: req(str),
  event: req(str),
  command: req(str),
  length: req(uint),
  unreadable: req(bool),
});

export const hookCommand: Codec<HookCommand> = struct<HookCommand>({
  type: req(str),
  command: opt(str),
});

export const hookGroup: Codec<HookGroup> = struct<HookGroup>({
  hooks: def(list(hookCommand), () => []),
});

export const hookSettings: Codec<HookSettings> = struct<HookSettings>({
  hooks: def((map(list(hookGroup)) as Codec<Record<string, HookGroup[]>>), () => ({})),
});

export const modelInfo: Codec<ModelInfo> = struct<ModelInfo>({
  id: req(str),
  label: req(str),
  description: opt(str),
  isDefault: req(bool),
});

export const mcpAppView: Codec<McpAppView> = struct<McpAppView>({
  html: req(str),
  connect: req(list(str)),
  resource: req(list(str)),
  arguments: req(json),
  result: nullable(json),
  tool: req(json),
  source: req(word<'own' | 'catalog' | 'project' | 'user'>()),
  network: req(bool),
  tools: req(bool),
});

export const mcpAppCall: Codec<McpAppCall> = struct<McpAppCall>({
  ask: req(bool),
  result: req(json),
});

export const aside: Codec<Aside> = struct<Aside>({
  id: req(str),
  question: req(str),
  answer: req(str),
  vendor: req(vendor),
  model: nullable(str),
  state: req(word<'running' | 'done' | 'stopped' | 'failed'>()),
  error: nullable(str),
});

export const sitePicture: Codec<SitePicture> = struct<SitePicture>({
  call: req(str),
  at: req(uint),
});

export const delivery: Codec<Delivery> = struct<Delivery>({
  path: req(str),
  messageId: req(str),
  state: req(word<'current' | 'changed' | 'unavailable' | 'superseded'>()),
  newerMessageId: nullable(str),
  newerAt: nullable(uint),
  proof: nullable(fileReceipt),
});

export const lessonResult: Codec<LessonResult> = oneOf<LessonResult>('learned', 'asking', 'nothing', 'known', 'refused', 'failed');

export const lessonOutcome: Codec<LessonOutcome> = struct<LessonOutcome>({
  result: req(lessonResult),
  reason: opt(str),
});

export const lessonList: Codec<LessonList> = struct<LessonList>({
  lessons: req(list(lesson)),
  offered: opt(str),
  cap: req(uint),
  blocked: some((map(str) as Codec<Record<string, string>>)),
});

export const lessonChange: Codec<LessonChange> = struct<LessonChange>({
  state: opt(lessonState),
  when: opt(str),
  how: opt(list(str)),
  say: opt(str),
});

export const downloadState: Codec<DownloadState> = oneOf<DownloadState>('waiting', 'running', 'checking', 'installing', 'paused', 'done', 'gone');

export const localDownload: Codec<LocalDownload> = struct<LocalDownload>({
  id: req(str),
  name: req(str),
  engine: req(bool),
  state: req(downloadState),
  size: req(uint),
  done: req(uint),
  speed: req(uint),
  error: opt(str),
});

export const downloadAction: Codec<DownloadAction> = oneOf<DownloadAction>('pause', 'resume', 'cancel');

export const localTested: Codec<LocalTested> = struct<LocalTested>({
  model: req(localModel),
  faster: req(bool),
  smaller: req(bool),
  plain: req(bool),
});

export const localCardUse: Codec<LocalCardUse> = struct<LocalCardUse>({
  percent: req(f32),
  memory: req(uint),
  memoryTotal: req(uint),
});

export const localUse: Codec<LocalUse> = struct<LocalUse>({
  id: req(str),
  processor: req(f32),
  memory: req(uint),
  memoryTotal: req(uint),
  card: opt(localCardUse),
});

export const localState: Codec<LocalState> = oneOf<LocalState>('loading', 'ready', 'reading', 'writing', 'off', 'failed');

export const localStatus: Codec<LocalStatus> = struct<LocalStatus>({
  id: req(str),
  state: req(localState),
  progress: opt(f32),
  read: opt(f32),
  write: opt(f32),
  detail: opt(str),
});

export const localAbout: Codec<LocalAbout> = struct<LocalAbout>({
  size: req(uint),
  context: nullable(uint),
  experts: req(bool),
});

export const ownEngine: Codec<OwnEngine> = struct<OwnEngine>({
  size: req(uint),
  here: req(bool),
  old: req(bool),
  used: req(bool),
});

export const localModelsView: Codec<LocalModelsView> = struct<LocalModelsView>({
  models: req(list(localModel)),
  about: req((map(localAbout) as Codec<Record<string, LocalAbout>>)),
  found: req(list(str)),
  chosen: nullable(str),
  engine: nullable(str),
  ownEngine: nullable(ownEngine),
  driver: req(bool),
  status: nullable(localStatus),
  testing: nullable(str),
  folder: req(str),
  downloads: req(list(localDownload)),
});

export const localChoice: Codec<LocalChoice> = struct<LocalChoice>({
  id: req(str),
  name: req(str),
});

export const localAdded: Codec<LocalAdded> = struct<LocalAdded>({
  model: req(localModel),
  imported: req(bool),
});

export const picturePair: Codec<PicturePair> = struct<PicturePair>({
  page: nullable(str),
  before: nullable(str),
  after: nullable(str),
});

export const answerPage: Codec<AnswerPage> = struct<AnswerPage>({
  page: req(uint),
  before: nullable(str),
  after: nullable(str),
});

export const changedBy: Codec<ChangedBy> = struct<ChangedBy>({
  message: req(str),
  answer: req(str),
  index: req(uint),
});

export const roomPicture: Codec<RoomPicture> = struct<RoomPicture>({
  answer: req(str),
  page: req(answerPage),
});

export const room: Codec<Room> = struct<Room>({
  name: req(str),
  kind: req(word<'screen' | 'part'>()),
  at: req(str),
  recent: req(list(str)),
  changedBy: opt(changedBy),
  picture: opt(roomPicture),
  touched: req(bool),
});

export const runAppView: Codec<RunAppView> = tagged<RunAppView, 'phase'>('phase', {
  idle: {
  },
  confirm: {
      command: req(str),
      scripts: req(list(tuple(str, str))),
      seen: req(str),
  },
  starting: {
  },
  running: {
      url: req(str),
  },
  stopping: {
  },
  notice: {
      reason: req(str),
      output: req(str),
  },
  stopFailed: {
      output: req(str),
  },
});

export const runAppOutput: Codec<RunAppOutput> = struct<RunAppOutput>({
  text: req(str),
  since: req(uint),
  command: req(str),
});

export const terminalOpened: Codec<TerminalOpened> = struct<TerminalOpened>({
  shell: req(str),
  cwd: req(str),
  replay: req(str),
  fresh: req(bool),
});

export const usageHistory: Codec<UsageHistory> = struct<UsageHistory>({
  start: req(uint),
  end: req(uint),
  total: req(usageTotals),
  rows: req(list(usageRow)),
  unreadableConversations: req(uint),
  parts: some(list(usagePartRow)),
  overheadUsd: req(f64),
  limits: req(list(vendorUsage)),
});

export const waitCheck: Codec<WaitCheck> = tagged<WaitCheck, 'state'>('state', {
  obsolete: {
  },
  closing: {
  },
  tooSoon: {
      until: req(uint),
  },
  deferred: {
      until: req(uint),
  },
  decisionPending: {
  },
  alreadyHandled: {
  },
  admitted: {
  },
  blocked: {
      reason: req(str),
  },
});

export const engineEvent: Codec<EngineEvent> = tagged<EngineEvent, 'type'>('type', {
  terminal: {
      conversationId: req(str),
      data: req(str),
  },
  terminalExit: {
      conversationId: req(str),
      code: nullable(int),
  },
  background: {
      revision: req(uint),
      items: req(list(backgroundCommand)),
  },
  commands: {
      conversationId: req(str),
      vendor: req(vendor),
  },
  message: {
      conversationId: req(str),
      message: req(message),
  },
  queue: {
      conversationId: req(str),
      queued: req(list(queuedTurn)),
  },
  quota: {
      vendor: req(vendor),
      window: req(str),
      used: req(f64),
      resetsAt: req(f64),
  },
  usage: {
      vendors: req(list(vendorUsage)),
  },
  running: {
      revision: req(uint),
      items: req(list(runningItem)),
  },
  list: {
  },
  catalog: {
  },
  plan: {
      conversationId: req(str),
      plan: nullable(plan),
  },
  sitePictures: {
      conversationId: req(str),
  },
  access: {
      conversationId: req(str),
      level: req(permissionMode),
      own: req(bool),
      always: req(list(str)),
  },
  localModel: {
      status: req(localStatus),
  },
  localDownload: {
      download: req(localDownload),
  },
  settings: {
      settings: req(settings),
  },
  context: {
      conversationId: req(str),
      context: nullable(contextFill),
  },
  contextParts: {
      conversationId: req(str),
      parts: req(list(contextPart)),
  },
  halted: {
      conversationId: req(str),
      title: req(str),
      why: req(str),
      vendor: nullable(vendor),
  },
  asides: {
      conversationId: req(str),
      asides: req(list(aside)),
  },
  saveFailed: {
      key: req(str),
  },
});

export const sendRequest: Codec<SendRequest> = struct<SendRequest>({
  conversationId: opt(str),
  area: req(area),
  projectId: opt(str),
  text: req(str),
  images: def(list(image), () => []),
  files: def(list(attachment), () => []),
  choice: req(choice),
});

export const branchRequest: Codec<BranchRequest> = struct<BranchRequest>({
  conversationId: req(str),
  messageId: req(str),
  text: req(str),
  choice: req(choice),
});

export const warmRequest: Codec<WarmRequest> = struct<WarmRequest>({
  conversationId: opt(str),
  area: req(area),
  projectId: opt(str),
  choice: req(choice),
});

export const engineState: Codec<EngineState> = struct<EngineState>({
  gitReason: opt(word<'reason.git_missing'>()),
  background: req(backgroundList),
  conversations: req(list(summary)),
  projects: req(list(project)),
  groups: req(list(chatGroup)),
  vendors: req(list(vendor)),
  localModels: some(list(localChoice)),
  localStatus: opt(localStatus),
  settings: req(settings),
  running: req(runningList),
  quotas: req(list(quotaReading)),
  usage: req(list(vendorUsage)),
  uncleanExit: opt(uncleanExit),
});
