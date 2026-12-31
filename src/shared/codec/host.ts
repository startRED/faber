// How the shapes of ../host.ts are read and written, as serde did it. Order matters: it is the order of the file.
import { type Codec, bool, def, f64, i32, json, list, loose, map, nullable, oneOf, opt, orNull, pathSet, req, some, str, struct, u64, word } from './codec.ts';
import type { AgentAsk, AppState, Appearance, AskState, CheckResult, ConversationRead, ConversationRow, CookieSiteKind, DictationKit, DictationModel, DictationPiece, DictationStarted, DictationStatus, Effects, ExtensionManifest, InstallOrigin, Look, LookCheck, Motion, OpenHit, OwnSkillRow, OwnSkillVersion, PageError, PlacePlan, PlaceStatus, PluginPartRow, Plural, PreparedReplacement, ProblemReport, RemovedSkill, SavedSettings, SetupProgressEvent, ShellTexts, SkillDraft, SkillEdit, SkillMode, SkillProposal, SkillReading, StorageChoice, StorageChoiceSaved, StorageMove, StorageMoveProgress, StorageMoveRequest, ThemeFile, ToolKit, ToolRow, ViewConclusion, ViewMessage, ViewStep, ViewWaitingOn } from '../host.ts';
import { area, backgroundList, choice, modelProfile, project, quotaReading, role, runningList, settings, status, summary, toolBreak, vendor, vendorUsage } from './model.ts';
import { chatGroup } from './store.ts';
import { pluginPartKind, replacementPlan, storageMoveOutcome, toolRuntime, toolTier, uncleanExit } from './projects.ts';
import { accountStatus, localChoice, localStatus, modelInfo } from './engine.ts';
import { defaultStopped } from './by-hand.ts';

export const askState: Codec<AskState> = oneOf<AskState>('pending', 'allowed', 'denied', 'expired', 'spent');

export const agentAsk: Codec<AgentAsk> = struct<AgentAsk>({
  id: req(str),
  conversation: req(str),
  label: req(word<'organize' | 'wake' | 'settings' | 'tools' | 'projects' | 'environments' | 'rewind' | 'panel'>()),
  state: req(askState),
});

export const dictationKit: Codec<DictationKit> = struct<DictationKit>({
  installed: req(bool),
  available: req(bool),
  uv: req(bool),
  size: req(u64),
});

export const dictationModel: Codec<DictationModel> = struct<DictationModel>({
  id: req(str),
  installed: req(bool),
  size: req(u64),
  recommended: req(bool),
});

export const dictationStatus: Codec<DictationStatus> = struct<DictationStatus>({
  kit: req(dictationKit),
  models: req(list(dictationModel)),
  chosen: nullable(str),
  loaded: nullable(str),
  cores: req(u64),
  freeMb: req(u64),
  device: nullable(str),
});

export const dictationStarted: Codec<DictationStarted> = struct<DictationStarted>({
  session: req(str),
  model: req(str),
  language: req(str),
  better: req(bool),
});

export const dictationPiece: Codec<DictationPiece> = struct<DictationPiece>({
  seq: req(u64),
  text: req(str),
  heard: req(bool),
  language: nullable(str),
});

export const effects: Codec<Effects> = struct<Effects>({
  ambient: req(bool),
  texture: req(bool),
  glow: req(bool),
});

export const appearance: Codec<Appearance> = struct<Appearance>({
  base: req(str),
  ground: opt(str),
  accent: opt(str),
  textFont: opt(str),
  headingFont: opt(str),
  textSize: opt(f64),
  density: opt(f64),
  corners: opt(f64),
  motion: opt(word<Motion>()),
  effects: opt(effects),
  colors: some((map(str) as Codec<Record<string, string>>)),
});

export const lookCheck: Codec<LookCheck> = struct<LookCheck>({
  a: req(str),
  b: req(str),
  ratio: req(f64),
  min: req(f64),
  pass: req(bool),
});

export const look: Codec<Look> = struct<Look>({
  vars: req((map(str) as Codec<Record<string, string>>)),
  scheme: req(word<'dark' | 'light'>()),
  motion: req(word<Motion>()),
  effects: req(effects),
  checks: req(list(lookCheck)),
  notices: req(list(str)),
  appearance: req((appearance as unknown as Codec<Look['appearance']>)),
});

export const themeFile: Codec<ThemeFile> = struct<ThemeFile>({
  name: req(str),
  base: req(str),
  ground: opt(str),
  accent: opt(str),
  textFont: opt(str),
  headingFont: opt(str),
  textSize: opt(f64),
  density: opt(f64),
  corners: opt(f64),
  motion: opt(word<Motion>()),
  effects: opt(effects),
  colors: some((map(str) as Codec<Record<string, string>>)),
});

export const extensionManifest: Codec<ExtensionManifest> = struct<ExtensionManifest>({
  name: req(str),
  version: req(str),
});

export const cookieSiteKind: Codec<CookieSiteKind> = oneOf<CookieSiteKind>('money', 'email', 'signin');

export const pageError: Codec<PageError> = struct<PageError>({
  text: req(str),
  at: req(str),
  network: req(bool),
});

export const problemReport: Codec<ProblemReport> = struct<ProblemReport>({
  version: req(str),
  environment: req(str),
  url: req(str),
});

export const checkResult: Codec<CheckResult> = struct<CheckResult>({
  vendor: req(vendor),
  installed: req(bool),
  account: req(accountStatus),
  canInstall: req(bool),
  broken: some(list(toolBreak)),
});

export const setupProgressEvent: Codec<SetupProgressEvent> = struct<SetupProgressEvent>({
  type: req(word<'setup'>()),
  vendor: req(vendor),
  step: req(str),
  error: opt(str),
  detail: opt(str),
});

export const storageMoveRequest: Codec<StorageMoveRequest> = struct<StorageMoveRequest>({
  target: req(str),
});

export const storageMove: Codec<StorageMove> = struct<StorageMove>({
  movable: req(u64),
  movableBytes: req(u64),
  pending: req(bool),
  oldBytes: nullable(u64),
  heldBytes: opt(u64),
  last: nullable(storageMoveOutcome),
});

export const placeStatus: Codec<PlaceStatus> = struct<PlaceStatus>({
  folder: req(str),
  custom: req(bool),
  movable: req(bool),
  program: nullable(str),
  old: req(list(struct<PlaceStatus['old'][number]>({ folder: req(str), bytes: req(u64) }))),
  last: nullable(struct<NonNullable<PlaceStatus['last']>>({ at: req(u64), stopped: nullable(str), detail: nullable(str) })),
});

export const placePlan: Codec<PlacePlan> = struct<PlacePlan>({
  folder: req(str),
  files: req(u64),
  bytes: req(u64),
  free: req(u64),
  enough: req(bool),
});

export const storageMoveProgress: Codec<StorageMoveProgress> = struct<StorageMoveProgress>({
  number: req(u64),
  total: req(u64),
  copied: req(u64),
  bytes: req(u64),
  done: req(bool),
});

export const storageChoiceSaved: Codec<StorageChoiceSaved> = struct<StorageChoiceSaved>({
  folder: nullable(str),
  roots: req(pathSet),
});

export const storageChoice: Codec<StorageChoice> = struct<StorageChoice>({
  folder: req(str),
  custom: req(bool),
  locked: req(bool),
  notice: nullable(word<'reason.storage.default' | 'reason.storage.unreadable'>()),
  ask: req(bool),
});

export const appState: Codec<AppState> = struct<AppState>({
  gitReason: opt(word<'reason.git_missing'>()),
  background: loose(req(backgroundList)),
  conversations: req(list(summary)),
  projects: req(list(project)),
  groups: loose(req(list(chatGroup))),
  vendors: req(list(vendor)),
  localModels: some(list(localChoice)),
  localStatus: opt(localStatus),
  settings: req(settings),
  running: req(runningList),
  quotas: req(list(quotaReading)),
  usage: loose(req(list(vendorUsage))),
  uncleanExit: opt(uncleanExit),
  look: req(look),
  models: req(list(modelInfo)),
  antigravityModels: opt(list(modelInfo)),
  profiles: loose(req(list(modelProfile))),
  version: req(str),
  storageChoice: opt(storageChoice),
});

export const savedSettings: Codec<SavedSettings> = struct<SavedSettings>({
  settings: req(settings),
  look: req(look),
});

export const pluginPartRow: Codec<PluginPartRow> = struct<PluginPartRow>({
  id: req(str),
  kind: req(pluginPartKind),
});

export const installOrigin: Codec<InstallOrigin> = struct<InstallOrigin>({
  conv: opt(str),
  fullAccess: req(bool),
});

export const skillMode: Codec<SkillMode> = oneOf<SkillMode>('auto', 'always', 'off');
export const toolRow: Codec<ToolRow> = struct<ToolRow>({
  id: req(str),
  cliName: nullable(str),
  job: req(str),
  tier: loose(req(toolTier)),
  license: req(str),
  repo: req(str),
  home: req(str),
  installed: req(bool),
  hasCopy: loose(req(bool)),
  removedEnabled: opt(bool),
  status: nullable(str),
  older: opt(bool),
  enabled: loose(req(bool)),
  version: loose(req(str)),
  nodeAvailable: loose(req(bool)),
  server: req(bool),
  pluginParts: opt(list(pluginPartRow)),
  claudePluginsAvailable: opt(bool),
  requiresNode: loose(req(bool)),
  runtime: nullable(toolRuntime),
  uvAvailable: loose(req(bool)),
  runtimeAvailable: loose(req(bool)),
  runtimeFits: opt(bool),
  runtimeDownloadSize: loose(req(u64)),
  mode: opt(skillMode),
  modes: opt(map(skillMode)) as never,
  own: opt(struct<OwnSkillRow>({
    name: req(str),
    use: opt(str),
    copy: req(bool),
    original: opt(oneOf<'changed' | 'waiting'>('changed', 'waiting')),
    versions: req(list(struct<OwnSkillVersion>({ digest: req(str), at: req(u64) }))),
  })),
  installedBy: opt(installOrigin),
});
export const skillReading: Codec<SkillReading> = struct<SkillReading>({
  files: req(list(struct<{ path: string; size: number }>({ path: req(str), size: req(u64) }))),
  path: req(str),
  text: opt(str),
  use: opt(str),
  body: opt(str),
});
export const skillEdit: Codec<SkillEdit> = struct<SkillEdit>({
  id: opt(str),
  base: opt(orNull(str)),
  name: req(str),
  use: req(str),
  body: req(str),
  files: opt(map(orNull(str))) as never,
});
export const skillProposal: Codec<SkillProposal> = struct<SkillProposal>({ name: req(str), use: req(str), body: req(str), note: req(str) });
export const skillDraft: Codec<SkillDraft> = struct<SkillDraft>({
  id: req(str),
  skill: opt(str),
  base: opt(str),
  name: req(str),
  use: req(str),
  body: req(str),
  note: req(str),
  at: req(u64),
  conversation: opt(str),
});

export const removedSkill: Codec<RemovedSkill> = struct<RemovedSkill>({ id: req(str), name: req(str), at: req(u64) });
export const toolKit: Codec<ToolKit> = struct<ToolKit>({ id: req(str), items: req(list(str)) });
export const openHit: Codec<OpenHit> = struct<OpenHit>({
  id: req(str),
  source: req(str),
  installs: req(u64),
  server: req(bool),
});

export const preparedReplacement: Codec<PreparedReplacement> = struct<PreparedReplacement>({
  plan: req(replacementPlan),
  from: req(str),
  to: req(str),
  enabled: req(bool),
});

export const plural: Codec<Plural> = struct<Plural>({
  one: req(str),
  other: req(str),
});

export const shellTexts: Codec<ShellTexts> = struct<ShellTexts>({
  open: req(str),
  quit: req(str),
  running: req(plural),
  needsYou: req(plural),
  notify: req(str),
  notifyMany: def(str, () => '{title}: {n} requests need you'),
  stopped: def((map(str) as Codec<Record<string, string>>), () => defaultStopped()),
  quitAsk: def(str, () => 'Work is still running, and it stops if you quit. Quit anyway?'),
  quitKeep: def(str, () => 'Keep working'),
  closedNote: def(str, () => 'Faber keeps working in the tray'),
});

export const viewWaitingOn: Codec<ViewWaitingOn> = struct<ViewWaitingOn>({
  ids: req(list(str)),
  note: req(str),
  since: req(u64),
  until: req(u64),
  problem: opt(str),
});

export const conversationRow: Codec<ConversationRow> = struct<ConversationRow>({
  id: req(str),
  title: req(str),
  area: req(area),
  projectId: opt(str),
  startedBy: opt(str),
  family: req(str),
  state: req(word<'working' | 'waiting' | 'idle' | 'concluded' | 'ended' | 'interrupted' | 'stopped' | 'failed' | 'new'>()),
  waitingOn: opt(viewWaitingOn),
  childChoice: opt(choice),
  childLine: opt(str),
  ended: opt(json),
  archived: req(bool),
  pinned: req(bool),
  keepGoing: req(bool),
  updatedAt: req(u64),
});

export const viewStep: Codec<ViewStep> = struct<ViewStep>({
  name: req(str),
  ok: opt(bool),
  exitCode: opt(i32),
  declined: some(bool),
  interrupted: some(bool),
});

export const viewMessage: Codec<ViewMessage> = struct<ViewMessage>({
  id: req(str),
  role: req(role),
  text: req(str),
  at: req(u64),
  vendor: opt(vendor),
  model: opt(str),
  status: opt(status),
  error: opt(str),
  tools: some(list(viewStep)),
});

export const viewConclusion: Codec<ViewConclusion> = struct<ViewConclusion>({
  messageId: req(str),
  at: req(u64),
  recap: req(str),
  done: req(bool),
  ask: opt(str),
});

export const conversationRead: Codec<ConversationRead> = struct<ConversationRead>({
  id: req(str),
  title: req(str),
  state: req(word<'working' | 'waiting' | 'concluded' | 'ended' | 'interrupted' | 'stopped' | 'failed' | 'new'>()),
  waitingOn: opt(viewWaitingOn),
  projectId: opt(str),
  count: req(u64),
  first: opt(u64),
  messages: req(list(viewMessage)),
  conclusion: opt(viewConclusion),
  interruptedTurn: opt(str),
});
