// How the shapes of ../store.ts are read and written, as serde did it. Order matters: it is the order of the file.
import { type Codec, bool, def, f32, f64, list, loose, map, nullable, numberMap, oneOf, opt, orNull, req, some, str, struct, tagged, tuple, u32, u64, u8, word } from './codec.ts';
import type { UsagePartTotals, UsagePoint } from '../model.ts';
import type { AdoptedFile, AdoptedKind, AgentSummary, Attachment, AutoLearned, AutoLearnedKind, AutoLearnedMark, ChatGroup, ChildOnStart, Cli, ConversationHeader, ConversationHeaders, EnvironmentView, ExportWords, FolderView, GlobalMemory, GlobalMemoryCategory, GlobalMemoryView, GlobalPreference, GlobalPromotionCandidate, GroupFile, GroupMove, IndexedSummary, LearningKind, Ledger, LedgerDailySample, LedgerFolded, LedgerReading, LedgerWork, Lesson, LessonChecked, LessonRefusal, LessonSkill, LessonSort, LessonState, LessonWhy, ListFile, ListRow, LocalFit, LocalMeasured, LocalModel, LocalModels, ModelInstruction, LocalOffer, LocalPassed, LocalPc, LocalVersion, MemoryEdit, MemoryEntry, MemoryFile, MemoryList, MessageHeader, MessageHighlight, MessageHit, MessageSearch, ProjectBudget, Recents, RecentsView, RecordEarlier, RecordPart, RelocationRecord, RemoteFile, ReplyIndex, RulesRecord, SavedDownload, SavedEnvironment, StorageKinds, StorageUsage, TranscriptCallRecord, TranscriptEntry, TranscriptKind, TranscriptPage, UnixChatRecord, VendorLedger } from '../store.ts';
import { area, role, runStateName, status, summary, toolUse, usageLearned, usagePartTotals, usagePoint, usageSpan, usageStretch, usageWeights, vendor } from './model.ts';

/** One zero per hour of the week. */
const noMass = (): number[] => new Array<number>(168).fill(0);

export const autoLearnedMark: Codec<AutoLearnedMark> = oneOf<AutoLearnedMark>('redo', 'kept');

export const autoLearnedKind: Codec<AutoLearnedKind> = struct<AutoLearnedKind>({
  marks: def(list(autoLearnedMark), () => []),
  lifted: def(bool, () => false),
  at: def(u64, () => 0),
});

export const autoLearned: Codec<AutoLearned> = struct<AutoLearned>({
  kinds: def((map(autoLearnedKind) as Codec<Record<string, AutoLearnedKind>>), () => ({})),
});

export const cli: Codec<Cli> = struct<Cli>({
  command: req(str),
  prefix: req(list(str)),
});

export const exportWords: Codec<ExportWords> = struct<ExportWords>({
  you: req(str),
  auto: req(str),
  attachments: req(str),
  files: req(str),
  view: req(str),
});

export const globalMemoryCategory: Codec<GlobalMemoryCategory> = oneOf<GlobalMemoryCategory>('language', 'taste', 'stack', 'lesson');

export const globalPreference: Codec<GlobalPreference> = struct<GlobalPreference>({
  id: req(str),
  category: req(globalMemoryCategory),
  text: req(str),
  addedAt: def(u64, () => 0),
  sourceProjects: some(list(str)),
});

export const globalPromotionCandidate: Codec<GlobalPromotionCandidate> = struct<GlobalPromotionCandidate>({
  id: req(str),
  category: req(globalMemoryCategory),
  text: req(str),
  projects: def(list(str), () => []),
  firstSeen: def(u64, () => 0),
});

export const globalMemory: Codec<GlobalMemory> = struct<GlobalMemory>({
  version: def(u32, () => 1),
  items: def(list(globalPreference), () => []),
  candidates: def(list(globalPromotionCandidate), () => []),
});

export const globalMemoryView: Codec<GlobalMemoryView> = struct<GlobalMemoryView>({
  items: req(list(globalPreference)),
  readyPromotions: req(list(globalPromotionCandidate)),
});

export const replyIndex: Codec<ReplyIndex> = struct<ReplyIndex>({
  position: req(u64),
  count: req(u64),
  id: req(str),
});

export const conversationHeader: Codec<ConversationHeader> = struct<ConversationHeader>({
  number: req(u64),
  id: req(str),
  role: req(role),
  at: req(u64),
  status: opt(status),
});

export const conversationHeaders: Codec<ConversationHeaders> = struct<ConversationHeaders>({
  id: req(str),
  total: req(u64),
  matching: req(u64),
  headers: req(list(conversationHeader)),
});

export const messageHeader: Codec<MessageHeader> = struct<MessageHeader>({
  id: req(str),
  role: req(role),
  at: req(u64),
  status: opt(status),
});

export const ledgerReading: Codec<LedgerReading> = struct<LedgerReading>({
  used: req(f64),
  resets_at: req(f64),
  read_at: req(f64),
});

export const ledgerDailySample: Codec<LedgerDailySample> = struct<LedgerDailySample>({
  reading: req(usagePoint),
  own_spend: req(numberMap(f64)),
  unmetered: def(numberMap(u32), () => ({})),
}, { extra: true });

export const ledgerWork: Codec<LedgerWork> = struct<LedgerWork>({
  start: req(f64),
  finished: req(f64),
  model: req(str),
  cost: nullable(f64),
  incomplete: req(bool),
});

export const ledgerFolded: Codec<LedgerFolded> = struct<LedgerFolded>({
  start: req(f64),
  finished: req(f64),
  points: req(f64),
  unknown: req(bool),
});

export const vendorLedger: Codec<VendorLedger> = struct<VendorLedger>({
  readings: def((map(ledgerReading) as Codec<Record<string, LedgerReading>>), () => ({})),
  history: def((map(list(usagePoint)) as Codec<Record<string, UsagePoint[]>>), () => ({})),
  day_baselines: def((map(ledgerDailySample) as Codec<Record<string, LedgerDailySample>>), () => ({})),
  daily_samples: def((map(ledgerDailySample) as Codec<Record<string, LedgerDailySample>>), () => ({})),
  zero_turn_readings: def((map(ledgerReading) as Codec<Record<string, LedgerReading>>), () => ({})),
  spans: def(list(usageSpan), () => []),
  work: def(list(ledgerWork), () => []),
  folded: nullable(ledgerFolded),
  own_spend: def(numberMap(f64), () => ({})),
  unmetered: def(numberMap(u32), () => ({})),
  part_spend: def(numberMap((map(usagePartTotals) as Codec<Record<string, UsagePartTotals>>)), () => ({})),
  learned: def(usageLearned, () => ({ mass: noMass(), covered: 0 })),
  weights: def(usageWeights, () => ({ raw: {}, w: {}, capacity: null })),
  stretches: def(list(usageStretch), () => []),
  plan: nullable(str),
  typed_plan: nullable(str),
  since: def(f64, () => 0),
  outside_since: def(f64, () => 0),
  relearn_until: def(f64, () => 0),
  stretches_since: def(u64, () => 0),
  paid_fallback: nullable(bool),
  paid_fallback_at: nullable(f64),
}, { extra: true });

export const ledger: Codec<Ledger> = struct<Ledger>({
  claude: def(vendorLedger, () => ({ readings: {}, history: {}, day_baselines: {}, daily_samples: {}, zero_turn_readings: {}, spans: [], work: [], folded: null, own_spend: {}, unmetered: {}, part_spend: {}, learned: { mass: noMass(), covered: 0 }, weights: { raw: {}, w: {}, capacity: null }, stretches: [], plan: null, typed_plan: null, since: 0, outside_since: 0, relearn_until: 0, stretches_since: 0, paid_fallback: null, paid_fallback_at: null })),
  codex: def(vendorLedger, () => ({ readings: {}, history: {}, day_baselines: {}, daily_samples: {}, zero_turn_readings: {}, spans: [], work: [], folded: null, own_spend: {}, unmetered: {}, part_spend: {}, learned: { mass: noMass(), covered: 0 }, weights: { raw: {}, w: {}, capacity: null }, stretches: [], plan: null, typed_plan: null, since: 0, outside_since: 0, relearn_until: 0, stretches_since: 0, paid_fallback: null, paid_fallback_at: null })),
  gemini: def(vendorLedger, () => ({ readings: {}, history: {}, day_baselines: {}, daily_samples: {}, zero_turn_readings: {}, spans: [], work: [], folded: null, own_spend: {}, unmetered: {}, part_spend: {}, learned: { mass: noMass(), covered: 0 }, weights: { raw: {}, w: {}, capacity: null }, stretches: [], plan: null, typed_plan: null, since: 0, outside_since: 0, relearn_until: 0, stretches_since: 0, paid_fallback: null, paid_fallback_at: null })),
}, { extra: true });

export const lessonSort: Codec<LessonSort> = oneOf<LessonSort>('fact', 'way', 'taste');

export const lessonRefusal: Codec<LessonRefusal> = oneOf<LessonRefusal>('shape', 'link', 'secret', 'credential', 'permission', 'skipsCheck', 'outside');

export const lessonChecked: Codec<LessonChecked> = tagged<LessonChecked, 'kind'>('kind', {
  command: {
      value: req(str),
  },
  fix: {
      value: req(str),
  },
  path: {
      value: req(str),
  },
  person: {
  },
});

export const lessonWhy: Codec<LessonWhy> = oneOf<LessonWhy>('taste', 'changes', 'everywhere', 'earlier', 'said', 'unchecked');

export const lessonState: Codec<LessonState> = oneOf<LessonState>('asked', 'kept', 'off', 'gone');

export const lesson: Codec<Lesson> = struct<Lesson>({
  id: req(str),
  topic: req(str),
  when: req(str),
  how: req(list(str)),
  say: req(str),
  example: some(str),
  state: req(lessonState),
  checked: req(lessonChecked),
  why: opt(lessonWhy),
  conversation: req(str),
  at: req(u64),
  uses: def(u32, () => 0),
  passes: def(u32, () => 0),
  failures: def(u8, () => 0),
  failed: some(bool),
  wrote: some(list(str)),
});

export const lessonSkill: Codec<LessonSkill> = struct<LessonSkill>({
  name: req(str),
  description: req(str),
  text: req(str),
});

export const remoteFile: Codec<RemoteFile> = struct<RemoteFile>({
  path: req(str),
  url: req(str),
  size: req(u64),
  sha256: req(str),
});

export const localOffer: Codec<LocalOffer> = struct<LocalOffer>({
  repo: req(str),
  downloads: req(u64),
  likes: req(u64),
});

export const localFit: Codec<LocalFit> = oneOf<LocalFit>('no', 'tight', 'good');

export const localVersion: Codec<LocalVersion> = struct<LocalVersion>({
  name: req(str),
  size: req(u64),
  fit: req(localFit),
  best: req(bool),
});

export const localPc: Codec<LocalPc> = struct<LocalPc>({
  memory: req(u64),
  graphics: req(u64),
  cuda: req(bool),
});

export const localMeasured: Codec<LocalMeasured> = struct<LocalMeasured>({
  read: req(f32),
  write: req(f32),
  tools: req(bool),
});

export const localModel: Codec<LocalModel> = struct<LocalModel>({
  id: def(str, () => ''),
  name: def(str, () => ''),
  file: def(str, () => ''),
  context: def(u32, () => 65_536),
  parallel: def(u32, () => 1),
  thinking: nullable(u32),
  effort: opt(str),
  efforts: some(list(str)),
  idleMinutes: def(u32, () => 10),
  gpuLayers: nullable(u32),
  cpuExperts: nullable(u32),
  expertCache: loose(def(bool, () => false)),
  threads: nullable(u32),
  batch: nullable(u32),
  cacheK: nullable(str),
  cacheV: nullable(str),
  checkpoints: nullable(u32),
  draft: nullable(u32),
  temperature: nullable(f32),
  topP: nullable(f32),
  topK: nullable(u32),
  minP: nullable(f32),
  repeatPenalty: nullable(f32),
  extra: def(str, () => ''),
  briefOnly: some(bool),
  measured: opt(localMeasured),
}, { extra: true });

export const modelInstruction: Codec<ModelInstruction> = struct<ModelInstruction>({
  id: req(str),
  name: req(str),
  text: def(str, () => ''),
  rules: def(str, () => ''),
  models: def(list(str), () => []),
  on: def(bool, () => true),
}, { extra: true });

export const savedDownload: Codec<SavedDownload> = struct<SavedDownload>({
  id: req(str),
  name: req(str),
  engine: req(bool),
  folder: req(str),
  files: req(list(remoteFile)),
}, { extra: true });

export const localModels: Codec<LocalModels> = struct<LocalModels>({
  engine: opt(str),
  basalt: opt(str),
  models: def(list(localModel), () => []),
  hidden: some(list(str)),
  hiddenIds: opt(map(str) as Codec<Record<string, string>>),
  folder: opt(str),
  downloads: some(list(savedDownload)),
  passed: some(list(struct<LocalPassed>({ file: req(str), size: req(f64), at: req(f64) }))),
}, { extra: true });

export const projectBudget: Codec<ProjectBudget> = struct<ProjectBudget>({
  schema: req(u32),
  unbounded: req(map(u64, vendor)),
  unboundedAt: def(map(f64, vendor), () => ({})),
  lastAt: req(f64),
}, { extra: true });

export const adoptedKind: Codec<AdoptedKind> = oneOf<AdoptedKind>('decisions', 'taste', 'tasks');

export const learningKind: Codec<LearningKind> = oneOf<LearningKind>('taste', 'lessons');

/** The approved lines of a project's two learned notes. */
export const learningRecords: Codec<Partial<Record<LearningKind, string[]>>> = map(list(str), learningKind);

export const memoryEntry: Codec<MemoryEntry> = struct<MemoryEntry>({
  start: req(u64),
  end: req(u64),
  line: req(u64),
  text: req(str),
  body: opt(str),
  author: opt(word<'ai' | 'person'>()),
  reviewed: some(bool),
  stale: some(bool),
});

export const memoryFile: Codec<MemoryFile> = struct<MemoryFile>({
  path: req(str),
  source: req(word<'claude' | 'codex' | 'faber'>()),
  revision: req(str),
  tooLarge: req(bool),
  overLimit: nullable(tuple(u64, u64)),
  entries: req(list(memoryEntry)),
});

export const memoryList: Codec<MemoryList> = struct<MemoryList>({
  files: req(list(memoryFile)),
  incomplete: req(bool),
});

export const memoryEdit: Codec<MemoryEdit> = struct<MemoryEdit>({
  path: req(str),
  revision: req(str),
  start: req(u64),
  end: req(u64),
  text: opt(str),
  keep: loose(def(bool, () => false)),
  overTarget: loose(def(bool, () => false)),
});

export const rulesRecord: Codec<RulesRecord> = struct<RulesRecord>({
  version: req(u32),
  sources: req((map(str) as Codec<Record<string, string>>)),
  hash: req(str),
});

export const savedEnvironment: Codec<SavedEnvironment> = struct<SavedEnvironment>({
  id: req(str),
  name: req(str),
  folders: req(list(str)),
}, { extra: true });

export const recents: Codec<Recents> = struct<Recents>({
  folders: def(list(str), () => []),
  environments: def(list(savedEnvironment), () => []),
}, { extra: true });

export const folderView: Codec<FolderView> = struct<FolderView>({
  path: req(str),
  name: req(str),
  parent: req(str),
  reason: nullable(str),
});

export const environmentView: Codec<EnvironmentView> = struct<EnvironmentView>({
  id: req(str),
  name: req(str),
  folders: req(list(folderView)),
});

export const recentsView: Codec<RecentsView> = struct<RecentsView>({
  folders: req(list(folderView)),
  environments: req(list(environmentView)),
});

export const recordPart: Codec<RecordPart> = struct<RecordPart>({
  file: req(str),
  count: req(u64),
  bytes: req(u64),
});

export const recordEarlier: Codec<RecordEarlier> = struct<RecordEarlier>({
  newest: req(u64),
  parts: req(list(recordPart)),
});

export const messageHighlight: Codec<MessageHighlight> = struct<MessageHighlight>({
  start: req(u64),
  end: req(u64),
});

export const messageHit: Codec<MessageHit> = struct<MessageHit>({
  conversationId: req(str),
  area: req(area),
  title: req(str),
  messageIndex: req(u64),
  snippet: req(str),
  highlights: req(list(messageHighlight)),
});

export const messageSearch: Codec<MessageSearch> = struct<MessageSearch>({
  ready: req(bool),
  hits: req(list(messageHit)),
});

export const storageKinds: Codec<StorageKinds> = struct<StorageKinds>({
  copies: nullable(u64),
  reports: nullable(u64),
  tools: nullable(u64),
  rewind: nullable(u64),
  helperTranscripts: nullable(u64),
  conversations: nullable(u64),
  rest: nullable(u64),
});

export const storageUsage: Codec<StorageUsage> = struct<StorageUsage>({
  totalBytes: nullable(u64),
  freeBytes: nullable(u64),
  byKind: req(storageKinds),
  copiesByProject: req((map(orNull(u64)) as Codec<Record<string, (number | null)>>)),
  unassignedCopyBytes: nullable(u64),
  partial: req(bool),
});

export const agentSummary: Codec<AgentSummary> = struct<AgentSummary>({
  state: req(runStateName),
  copy_path: nullable(str),
  pages: opt((map(u64) as Codec<Record<string, number>>)),
  latest_reply: opt(replyIndex),
});

export const childOnStart: Codec<ChildOnStart> = oneOf<ChildOnStart>('quiet', 'active', 'owesReport');

export const indexedSummary: Codec<IndexedSummary> = struct<IndexedSummary>({
  row: req(summary),
  agent: nullable(agentSummary),
  child_on_start: opt(childOnStart),
  message_count: opt(u64),
  follows_pr: opt(bool),
});

export const listRow: Codec<ListRow> = struct<ListRow>({
  file: req(str),
  len: req(u64),
  modified: nullable(tuple(u64, u32)),
  temporary: req(bool),
  index: req(indexedSummary),
});

export const listFile: Codec<ListFile> = struct<ListFile>({
  build: req(str),
  rows: req(list(listRow)),
});

export const groupFile: Codec<GroupFile> = struct<GroupFile>({
  id: req(str),
  name: req(str),
  size: req(u64),
  mime: loose(req(str)),
}, { extra: true });

export const chatGroup: Codec<ChatGroup> = struct<ChatGroup>({
  id: req(str),
  name: req(str),
  instructions: req(str),
  files: req(list(groupFile)),
  conversationIds: req(list(str)),
}, { extra: true });

export const groupMove: Codec<GroupMove> = struct<GroupMove>({
  conversationId: req(str),
  groups: req(list(chatGroup)),
});

export const adoptedFile: Codec<AdoptedFile> = struct<AdoptedFile>({
  version: req(u8),
  root: req(str),
  target: req(str),
}, { strict: true });

/** `adoptions.json`: the notes a person approved, by project. */
export const adoptions: Codec<Partial<Record<string, Partial<Record<AdoptedKind, AdoptedFile>>>>> = map(map(adoptedFile, adoptedKind));

export const transcriptKind: Codec<TranscriptKind> = oneOf<TranscriptKind>('text', 'tool', 'result');

export const transcriptEntry: Codec<TranscriptEntry> = struct<TranscriptEntry>({
  at: req(u64),
  kind: req(transcriptKind),
  tool: opt(str),
  text: req(str),
}, { strict: true });

export const transcriptPage: Codec<TranscriptPage> = struct<TranscriptPage>({
  version: req(u8),
  entries: req(list(transcriptEntry)),
}, { strict: true });

export const transcriptCallRecord: Codec<TranscriptCallRecord> = struct<TranscriptCallRecord>({
  message: req(str),
  tool: req(toolUse),
});

export const relocationRecord: Codec<RelocationRecord> = struct<RelocationRecord>({
  version: req(u32),
  data_parent: req(str),
  workspace_parent: req(str),
  workspace_leaf: req(str),
  root: req(str),
}, { strict: true });

export const unixChatRecord: Codec<UnixChatRecord> = struct<UnixChatRecord>({
  root: req(tuple(u64, u64)),
}, { strict: true });

export const attachment: Codec<Attachment> = struct<Attachment>({
  name: req(str),
  base64: req(str),
});
