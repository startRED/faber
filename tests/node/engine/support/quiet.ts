// Ports that hold nothing and do nothing, whole, so that a test writes only the part it is about: `{ ...quietGoals, outOfMoney: () => true }`.
import type { BackgroundCommands, Changes, ContextPlans, Copies, Goals, Helpers, Plans, Projects, QueuedReads, Sessions, Siblings, Waits } from '../../../../src/contract/ports.ts';

export const quietGoals: Goals = {
  outOfMoney: () => false,
  spent: () => {},
  watched: () => null,
  reviewed: () => {},
  goalRunning: () => false,
  startAt: () => undefined,
  capped: () => {},
};
export const quietCopies: Copies = {
  ready: async () => null,
  prepare: async () => {},
  take: () => undefined,
  guarded: () => null,
  folder: async () => null,
  storage: () => null,
  release: async () => ({ stands: () => true, drop: () => {} }),
  branched: async (_source, _branch, create) => create(null),
  sweep: () => {},
  sweeping: () => false,
  due: () => false,
  name: () => undefined,
};
export const quietHelpers: Helpers = {
  running: () => [],
  stop: () => {},
  settle: () => {},
  stopLooser: () => {},
  start: () => {},
  close: () => {},
  leave: () => {},
  released: () => false,
  asking: () => false,
  workers: () => 0,
  serverGone: () => {},
  neverTouch: async () => {},
};
export const quietPlans: Plans = {
  shown: () => null,
  economy: () => false,
  spend: () => {},
  moved: () => {},
  holds: () => false,
  followUps: () => [],
  pictures: () => {},
  whyNotConcluded: () => null,
  closed: () => {},
  conclude: () => {},
  refusedDone: () => null,
  partUnderWay: () => null,
  tried: () => {},
  followUp: async () => {},
};
export const quietSiblings: Siblings = {
  report: () => {},
  start: async () => '',
  stop: async () => {},
  working: () => [],
  archive: async () => '',
  quietTeams: () => new Map(),
  stalled: () => {},
  looked: () => {},
};
export const quietWaits: Waits = {
  read: () => null,
  goOn: () => {},
  halt: () => {},
  off: () => {},
  waitForCommand: () => {},
  waitingCommand: () => null,
  carryOn: () => false,
  goBack: async () => {},
  resumeQueued: async () => null,
  whyNoRoom: () => null,
  roomRefusal: async () => null,
  wait: async () => ({ until: 0, stopped: false }),
  commandsMoved: () => {},
  commandsLost: () => {},
  ceiled: () => false,
  workToLose: () => false,
  keepOn: async () => {},
  anotherMove: () => false,
  switched: () => {},
  resumeLeaders: () => {},
  resumeCut: async () => {},
  withLost: (_conversation, text) => text,
};
export const quietReads: QueuedReads = { sent: () => {}, newSubject: () => false, apart: () => [], drop: () => {}, tidy: () => {} };
/** What a projects port has besides the projects themselves. */
export const quietDrive: Pick<Projects, 'seeds' | 'storage'> = {
  seeds: { begin: () => {}, seeding: () => false, sweepLeftovers: async () => {} },
  storage: () => ({ fresh: null, roots: [] }),
};

export const quietCommands: BackgroundCommands = {
  list: () => ({ revision: 0, items: [] }),
  results: () => [],
  running: () => [],
  turnOver: () => {},
  helper: { heard: () => false, running: () => false, turnOver: () => {}, exited: () => {} },
};
const notHere = { ok: false, text: 'Nothing is compacted here.' };
export const quietContext: ContextPlans = {
  size: () => notHere,
  plan: () => notHere,
  planClear: () => notHere,
  planned: () => false,
  due: () => false,
  drop: () => {},
  pinned: (_conversation, text) => text,
  handed: () => {},
  returned: () => {},
};
/** A changes port without the reads of what an answer changed: no history, nobody writes. */
export const quietChanges: Omit<Changes, 'answerChanges' | 'answerChangePatch'> = {
  capture: async () => {},
  seal: () => {},
  blocked: () => false,
  writers: () => {},
  writing: () => false,
  notice: () => null,
  cursor: () => {},
  steer: async () => null,
  steered: () => undefined,
  forgetSteer: () => {},
  ready: () => {},
  sealingIn: () => false,
  mayRemove: async () => {},
};
/** What a sessions port has besides the sessions themselves. */
export const quietSessions: Omit<Sessions, 'live' | 'start' | 'retire'> = {
  died: () => {},
  forget: () => {},
  forgetAll: () => {},
  compact: async () => {},
  compactAtBoundary: () => false,
  ask: async () => null,
  room: async () => {},
  background: () => null,
  first: (_conversation, text, images) => ({ ahead: '', body: text, images }),
  stopReplaced: () => {},
  holdGoal: () => {},
  rearmGoal: () => {},
  commands: quietCommands,
  advertised: new Map(),
  takeDraft: () => undefined,
  returnDraft: () => false,
  dropDraft: () => {},
  workWaits: () => false,
  owns: () => () => {},
  wider: () => {},
  serverGone: () => {},
  neverTouch: (_project, change) => change(),
  context: quietContext,
};
