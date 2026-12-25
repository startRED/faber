// Engine-enforced project guardrails (R615): durable whole-project pause, real concurrency caps, propose-before-start
// gates, and human-review queue limits. Pure logic: no disk, no clock, no processes.
import type { ProjectLimits } from '../shared/model.ts';
import { lines, trim } from '../lib/text.ts';

/** Maximum configurable concurrent workers per project. */
export const MAX_CONCURRENT_CEILING = 16;
/** Maximum configurable pending human reviews before holding new parallel workers. */
export const MAX_PENDING_REVIEWS_CEILING = 20;

export const isDefault = (limits: ProjectLimits): boolean =>
  limits.maxConcurrent === undefined &&
  !limits.proposeBeforeStart &&
  limits.maxPendingReviews === undefined &&
  !limits.requirePublishApproval;

const clamp = (n: number, most: number): number => Math.min(Math.max(n, 1), most);

/** Clamp numeric limits into safe non-zero bounds. */
export function normalized(limits: ProjectLimits): ProjectLimits {
  const { maxConcurrent, proposeBeforeStart, maxPendingReviews, requirePublishApproval } = limits;
  return {
    ...(maxConcurrent === undefined ? {} : { maxConcurrent: clamp(maxConcurrent, MAX_CONCURRENT_CEILING) }),
    ...(proposeBeforeStart ? { proposeBeforeStart } : {}),
    ...(maxPendingReviews === undefined ? {} : { maxPendingReviews: clamp(maxPendingReviews, MAX_PENDING_REVIEWS_CEILING) }),
    ...(requirePublishApproval ? { requirePublishApproval } : {}),
  };
}

/** Partial update extracted from a plain-language restriction request. */
export type ProjectLimitsPatch = ProjectLimits;

/** Apply an extracted plain-language restriction patch. */
export const applyPatch = (limits: ProjectLimits, patch: ProjectLimitsPatch): ProjectLimits => normalized({ ...limits, ...patch });

/**
 * Kind of work seeking admission: `helper` (non-review), `reviewHelper` (blocked only when the project is paused),
 * `childConversation` (spawned or resumed by an agent), `approvedChildConversation` (one child action the person approved
 * for this invocation), `schedule`, `standingGoal` and `autonomousWake` (PR auto-fix, carry-on, keep-going, expiring quota).
 */
export type WorkerKind =
  | 'helper' | 'reviewHelper' | 'childConversation' | 'approvedChildConversation' | 'schedule' | 'standingGoal' | 'autonomousWake';

/** Why the engine refused or deferred a project worker launch. */
export type GuardRefusal =
  | { kind: 'projectPaused' }
  | { kind: 'proposeBeforeStart' }
  | { kind: 'concurrencyCap'; active: number; limit: number }
  | { kind: 'reviewQueueFull'; pending: number; limit: number };

export const reasonKey = (refusal: GuardRefusal): string =>
  `reason.project.${refusal.kind === 'projectPaused' ? 'paused' : refusal.kind}`;

const MESSAGES: Record<GuardRefusal['kind'], string> = {
  projectPaused: 'the project is paused; resume it before starting new work',
  proposeBeforeStart: 'this project requires proposing new threads for approval before starting them',
  concurrencyCap: 'the project reached its limit of simultaneous workers; wait for one to finish',
  reviewQueueFull: 'too many finished deliveries are awaiting review; review or integrate existing work before starting more',
};

export const message = (refusal: GuardRefusal): string => MESSAGES[refusal.kind];

const CAPPED: readonly WorkerKind[] = ['helper', 'childConversation', 'approvedChildConversation', 'schedule', 'standingGoal'];
const REVIEWED: readonly WorkerKind[] = ['childConversation', 'approvedChildConversation', 'schedule'];

/**
 * Single deterministic admission decision shared across helpers, child conversations, schedules, standing goals and
 * autonomous wakes. Null admits the work.
 */
export function admitWorker(
  paused: boolean,
  limits: ProjectLimits,
  activeWorkers: number,
  pendingReviews: number,
  kind: WorkerKind,
): GuardRefusal | null {
  if (paused) return { kind: 'projectPaused' };
  if (kind === 'reviewHelper') return null;
  if (limits.proposeBeforeStart && kind === 'childConversation') return { kind: 'proposeBeforeStart' };
  const cap = limits.maxConcurrent;
  if (CAPPED.includes(kind) && cap !== undefined && activeWorkers >= cap) {
    return { kind: 'concurrencyCap', active: activeWorkers, limit: cap };
  }
  const queue = limits.maxPendingReviews;
  if (REVIEWED.includes(kind) && queue !== undefined && pendingReviews >= queue) {
    return { kind: 'reviewQueueFull', pending: pendingReviews, limit: queue };
  }
  return null;
}

const CAP_MARKERS = [
  'at most ', 'max ', 'maximum ', 'no máximo ', 'no maximo ', 'máximo ', 'maximo ', 'como máximo ', 'como maximo ', 'au plus ',
  'höchstens ', 'maximal ',
];
const WORKER_WORDS = [
  'at a time', 'concurrent', 'parallel', 'thread', 'worker', 'agent', 'por vez', 'ao mesmo tempo', 'paralel', 'fio', 'a la vez',
  'à la fois', 'gleichzeitig',
];
const PROPOSE_ON = [
  'propose before starting', 'propose threads before', 'ask before starting', 'wait for my go-ahead', 'proponha antes',
  'pergunte antes de iniciar', 'pergunte antes de começar', 'pergunte antes de comecar', 'propón antes', 'propose avant',
  'frag vorher',
];
const PUBLISH_GATE = [
  "don't open a pull request", 'do not open a pull request', 'ask before publishing', 'não publique sem', 'nao publique sem',
  'não abra pr sem', 'nao abra pr sem', 'no publiques sin', 'ne publie pas sans', 'nicht veröffentlichen ohne',
];

const within = (n: number, most: number): boolean => n >= 1 && n <= most;

/**
 * Parse plain-language restriction directives (EN/PT/ES/FR/DE) into structured engine limits.
 * Only recognizes explicit narrowing directives; never widens permissions or grants authority.
 */
export function parsePlainLimits(text: string): ProjectLimitsPatch | null {
  const lower = text.toLowerCase();
  const patch: ProjectLimitsPatch = {};

  // Concurrency cap: "at most 2 at a time", "no máximo 2 por vez", "max 3 threads", "máximo 2", "höchstens 2", "au plus 2".
  for (const marker of CAP_MARKERS) {
    const at = lower.indexOf(marker);
    if (at < 0) continue;
    const after = lower.slice(at + marker.length);
    const digits = /^[0-9]*/.exec(after)?.[0] ?? '';
    if (digits === '' || !within(Number(digits), MAX_CONCURRENT_CEILING)) continue;
    const rest = after.slice(digits.length);
    const before = lower.slice(0, at);
    if (WORKER_WORDS.some((w) => rest.includes(w) || before.includes(w))) {
      patch.maxConcurrent = Number(digits);
      break;
    }
  }
  if (PROPOSE_ON.some((p) => lower.includes(p))) patch.proposeBeforeStart = true;
  if (PUBLISH_GATE.some((p) => lower.includes(p))) patch.requirePublishApproval = true;
  return Object.keys(patch).length ? patch : null;
}

const REVIEW_LINES: readonly (readonly [string, string])[] = [
  ['hold at ', ' pending reviews'], ['segure com ', ' revisões pendentes'], ['pausa con ', ' revisiones pendientes'],
  ['attends à ', ' validations en attente'], ['warte bei ', ' offenen prüfungen'],
];
const RUN_LINES: readonly (readonly [string, string])[] = [
  ['run at most ', ' threads at a time'], ['rode no máximo ', ' fios por vez'], ['ejecuta como máximo ', ' hilos a la vez'],
  ['lance au plus ', ' fils à la fois'], ['starte höchstens ', ' stränge gleichzeitig'],
];
const PROPOSE_LINES = [
  'propose before starting', 'proponha antes de começar', 'propón antes de empezar', 'propose avant de commencer', 'frag vorher',
];
const PUBLISH_LINES = [
  'ask before publishing', 'não publique sem aprovação', 'no publiques sin aprobación', 'ne publie pas sans accord',
  'nicht veröffentlichen ohne zustimmung',
];

const between = (line: string, [prefix, suffix]: readonly [string, string]): string | null =>
  line.startsWith(prefix) && line.endsWith(suffix) && line.length >= prefix.length + suffix.length
    ? line.slice(prefix.length, -suffix.length)
    : null;

/** Text entered in the project rules editor. Accept whole directive lines only. */
export function parseProjectRules(text: string): ProjectLimitsPatch | null {
  const result: ProjectLimitsPatch = {};
  for (const raw of lines(text).map(trim)) {
    if (raw === '') continue;
    const line = raw.toLowerCase().replace(/(?<!\.)\.+$/, '');
    if (PROPOSE_LINES.includes(line)) {
      const found = parsePlainLimits(line);
      if (!found) return null;
      if (found.proposeBeforeStart !== undefined) result.proposeBeforeStart = found.proposeBeforeStart;
      continue;
    }
    if (PUBLISH_LINES.includes(line)) {
      const found = parsePlainLimits(line);
      if (!found) return null;
      if (found.requirePublishApproval !== undefined) result.requirePublishApproval = found.requirePublishApproval;
      continue;
    }
    const review = REVIEW_LINES.map((pair) => between(line, pair)).find((v) => v !== null);
    if (review != null) {
      if (!/^\+?[0-9]+$/.test(review) || !within(Number(review), MAX_PENDING_REVIEWS_CEILING)) return null;
      result.maxPendingReviews = Number(review);
      continue;
    }
    const run = RUN_LINES.map((pair) => between(line, pair)).find((v) => v !== null);
    if (run == null || !/^[0-9]+$/.test(run)) return null;
    const cap = parsePlainLimits(line);
    if (!cap) return null;
    if (cap.maxConcurrent === undefined) delete result.maxConcurrent;
    else result.maxConcurrent = cap.maxConcurrent;
  }
  return Object.keys(result).length ? result : null;
}
