// Batch admission, combined proof, and running diagnostics derived from existing state.
import type {
  BatchItem, BatchMode, BatchPreflight, BatchProof, BlockerKind, Conversation, PreflightEnv, RunningItem, StallDiagnosis,
  StallDiagnosisKind, StallKind, UnblockedBy,
} from '../shared/model.ts';
import { progressLine, type Live } from './conversation_state.ts';
import { byCodePoint } from '../lib/text.ts';

const KINDS: readonly BlockerKind[] = ['folder', 'tool', 'account', 'dependency'];

export function preflightBatch(items: readonly BatchItem[], env: PreflightEnv): BatchPreflight {
  const blockers = new Map<string, { kind: BlockerKind; prerequisite: string | null; ids: Set<string> }>();
  const block = (kind: BlockerKind, prerequisite: string | null, id: string): void => {
    const key = JSON.stringify([kind, prerequisite]);
    let found = blockers.get(key);
    if (!found) blockers.set(key, (found = { kind, prerequisite, ids: new Set() }));
    found.ids.add(id);
  };
  const tools = new Set(env.availableTools);
  const accounts = new Set(env.availableAccounts);
  let candidates: BatchItem[] = [];
  for (const item of items) {
    const noTool = item.requiredTools.filter((tool) => !tools.has(tool));
    const noAccount = item.requiredAccounts.filter((account) => !accounts.has(account));
    if (env.folderPresent && !noTool.length && !noAccount.length) candidates.push(item);
    if (!env.folderPresent) block('folder', null, item.id);
    for (const tool of noTool) block('tool', tool, item.id);
    for (const account of noAccount) block('account', account, item.id);
  }

  // Starting from the roots leaves unknown dependencies and cycles blocked, even in an unordered batch.
  const ready = new Set<string>();
  const readyItems: BatchItem[] = [];
  for (let remaining = -1; candidates.length !== remaining; ) {
    remaining = candidates.length;
    candidates = candidates.filter((item) => {
      if (!item.dependsOn.every((id) => ready.has(id))) return true;
      ready.add(item.id);
      readyItems.push({ ...item });
      return false;
    });
  }

  const blocked: string[] = [];
  for (const item of items) {
    if (ready.has(item.id)) continue;
    blocked.push(item.id);
    for (const dependency of item.dependsOn) if (!ready.has(dependency)) block('dependency', dependency, item.id);
  }
  const order = [...blockers.values()].sort((a, b) => {
    const kind = KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind);
    if (kind) return kind;
    if (a.prerequisite === null || b.prerequisite === null) return Number(a.prerequisite !== null) - Number(b.prerequisite !== null);
    return byCodePoint(a.prerequisite, b.prerequisite);
  });
  return {
    ready: readyItems,
    blocked,
    sharedBlockers: order.map(({ kind, prerequisite, ids }) => ({ kind, prerequisite, itemIds: [...ids].sort(byCodePoint) })),
  };
}

export function chooseExecutionMode(ready: readonly BatchItem[]): BatchMode {
  if (ready.length <= 1 || ready.some((item) => item.dependsOn.length > 0)) return 'serial';
  const repeated = ready.filter((item) => item.repeatedPattern);
  const pilot = repeated.length >= 3 ? repeated.find((item) => item.failureCostHigh) : undefined;
  if (!pilot) return 'parallel';
  return { pilotFirst: { pilotId: pilot.id, restIds: ready.filter((item) => item.id !== pilot.id).map((item) => item.id) } };
}

export function newBatchProof(pieceIds: Iterable<string>): BatchProof {
  return {
    pieceProofs: Object.fromEntries(Array.from(pieceIds, (id) => [id, false])),
    integratedPassed: false,
    integratedStale: false,
    integratedRan: false,
  };
}

export function recordPieceProof(proof: BatchProof, piece: string, passed: boolean): void {
  if (Object.hasOwn(proof.pieceProofs, piece)) proof.pieceProofs[piece] = passed;
}

export function pieceChanged(proof: BatchProof, piece: string): void {
  if (!Object.hasOwn(proof.pieceProofs, piece)) return;
  proof.pieceProofs[piece] = false;
  proof.integratedStale = proof.integratedRan;
}

export function recordIntegratedProof(proof: BatchProof, passed: boolean): void {
  proof.integratedPassed = passed;
  proof.integratedStale = false;
  proof.integratedRan = true;
}

export function isComplete(proof: BatchProof): boolean {
  return proof.integratedPassed && !proof.integratedStale && Object.values(proof.pieceProofs).every((passed) => passed);
}

const STALLS: Record<StallKind, [StallDiagnosisKind, UnblockedBy, string]> = {
  quiet: ['stuckLoop', 'engine', 'stall.quiet'],
  compacting: ['stuckLoop', 'engine', 'stall.compacting'],
  repeat: ['stuckLoop', 'person', 'stall.repeat'],
  failing: ['stuckLoop', 'person', 'stall.failing'],
};

function diagnosis(c: Conversation, item: RunningItem, projectPaused: boolean): [StallDiagnosisKind, UnblockedBy, string] | null {
  const reply = c.messages.at(-1);
  if (!reply) return null;
  const waitProblem = item.waitingOn?.problem;
  const checks = reply.checks?.state;
  const keepWait = item.keepWait?.why;
  if (projectPaused || waitProblem === 'reason.project.paused') return ['projectPaused', 'person', 'reason.project.paused'];
  if (item.permissions.length) return ['pendingApproval', 'person', 'run.needsYou'];
  if (item.parked?.length || (item.parkedMore ?? 0) > 0) return ['parkedAction', 'person', 'ask.parked'];
  if (checks === 'needsYou') return ['failedChecks', 'person', 'checks.needsYou'];
  if (item.held !== undefined) return ['failedChecks', 'person', 'run.held'];
  if (checks === 'failed' && reply.status !== 'streaming') return ['failedChecks', 'engine', 'checks.failed'];
  if (item.stall) return STALLS[item.stall.kind];
  if (item.stuck?.length) return ['stuckLoop', 'person', 'run.stuck'];
  if (item.waitUntil !== undefined) return ['quotaWait', 'quota', 'run.waiting'];
  if (keepWait === 'account') return ['quotaWait', 'quota', 'run.kg.wait.account'];
  if (keepWait === 'question') return ['pendingApproval', 'person', 'run.kg.wait.question'];
  if (item.waitingOn) {
    return item.waitingOn.ids?.length
      ? ['waitingOnChildren', 'childWork', waitProblem ?? 'run.waitingOn']
      : ['waitingOnChildren', 'engine', waitProblem ?? item.waitingOn.note ?? ''];
  }
  if (keepWait === 'command') return ['backgroundCommand', 'engine', 'run.kg.wait.command'];
  return c.stuck ? ['stuckLoop', 'engine', 'run.stuckNoResult'] : null;
}

export function diagnoseRunning(c: Live, item: RunningItem, projectPaused: boolean): StallDiagnosis | null {
  const found = diagnosis(c, item, projectPaused);
  if (!found) return null;
  const [kind, unblockedBy, reason] = found;
  const lastProgress = (item.keepProgress ? item.keepProgress.last : progressLine(c.messages)) ?? '';
  return { lastProgress, missingOrBlocker: reason, unblockedBy, kind };
}
