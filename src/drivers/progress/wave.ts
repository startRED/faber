// Which steps of a plan may start now, beside the ones a conversation already works on.
import { refuse } from './common.ts';
import { pathOf } from './plan.ts';
import type { Plan, PlanStep } from './types.ts';

export const RUNNING = 'error.plan.running';

const waitsDone = (plan: Plan, step: PlanStep): boolean => (step.waits ?? []).every((id) => plan.steps.some((s) => s.state === 'done' && s.id === id));
const taken = (step: PlanStep): boolean => step.worker !== undefined || step.conversation !== undefined;

/** The steps that can start now: pending, with every step they wait on done. A plan stored before waits existed has none. */
export const ready = (plan: Plan): PlanStep[] => plan.steps.filter((s) => s.state === 'pending' && waitsDone(plan, s));

/** Whether two lists share a file: the same path, or one inside a folder the other names. Each name is written one way again
 *  first, since a plan saved before `pathOf` did that may still hold `src/./db//x`. */
export const overlap = (a: readonly string[], b: readonly string[]): boolean => {
  const oneWay = (x: string): string => (pathOf(x) ?? x).toLowerCase();
  const others = b.map(oneWay);
  return a.map(oneWay).some((x) => others.some((y) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)));
};

/** The steps with a conversation at work or waiting to be joined. */
const running = (plan: Plan): PlanStep[] => plan.steps.filter((s) => taken(s) && s.state !== 'done');

/** The running step that keeps this one waiting: one that shares a file with it, or any when either names none. A step that
 *  only reads changes nothing, so it keeps nobody waiting. */
const inTheWay = (step: PlanStep, busy: readonly PlanStep[]): PlanStep | undefined =>
  step.read ? undefined : busy.find((r) => !r.read && !(step.files?.length && r.files?.length && !overlap(step.files, r.files)));
const clear = (step: PlanStep, busy: readonly PlanStep[]): boolean => inTheWay(step, busy) === undefined;

/** Why the running step `other` keeps `step` waiting, and what the agent can do. */
const conflict = (step: PlanStep, other: PlanStep): string => {
  const name = other.id ?? other.text;
  if (!step.files?.length) return `that step names no files, so it may change what the running step ${name} changes: add its files to the plan, or start it once ${name} is done`;
  if (!other.files?.length) return `the running step ${name} names no files, so it may change what this one changes: start this once ${name} is done, or send the plan with read: true on ${name} if it only reads`;
  const shared = step.files.filter((file) => overlap([file], other.files ?? []));
  return `the running step ${name} may change ${shared.join(', ')} too: start this once ${name} is done`;
};

/** Linked steps reserve their files too, including when a plan first names an existing conversation. */
export const checkLinked = (plan: Plan): void => {
  const busy = running(plan);
  for (const step of busy.filter((s) => s.conversation !== undefined)) {
    const other = inTheWay(step, busy.filter((s) => s.id !== step.id));
    if (other) refuse(`${RUNNING}: ${step.id ?? ''} was not linked: ${conflict(step, other)}`);
  }
};

/**
 * A wave: the steps that can start together now, beside the running ones, in plan order, with the one `advance` made current
 * when nobody is at work on it. Steps that only read go to a helper. How many start at once is the engine's to check.
 */
export const waveWhere = (plan: Plan, canStart: (step: PlanStep) => boolean): PlanStep[] => {
  const busy = running(plan);
  const wave: PlanStep[] = [];
  for (const step of plan.steps) {
    if (taken(step) || step.state === 'done' || step.read || !waitsDone(plan, step)) continue;
    if (clear(step, busy) && canStart(step)) {
      busy.push(step);
      wave.push(step);
    }
  }
  return wave;
};
export const wave = (plan: Plan): PlanStep[] => waveWhere(plan, () => true);

/** Why step `id` may not start now (the agent reads it), or undefined when it may. */
export const canStart = (plan: Plan, id: string): string | undefined => {
  const step = plan.steps.find((s) => (s.id ?? '') === id);
  if (!step) return 'no step of the plan has that id';
  if (step.read) return 'that step only reads: give it to a helper';
  if (taken(step)) return 'a conversation already works on that step';
  if (step.state === 'done') return 'that step is already done';
  if (!waitsDone(plan, step)) return 'that step waits for a step that is not done';
  const other = inTheWay(step, running(plan));
  if (!other) return undefined;
  return conflict(step, other);
};

/** The record of who works on `old` goes on to `step`. */
const inherit = (step: PlanStep, old: PlanStep): void => {
  delete step.worker;
  delete step.conversation;
  if (old.worker) step.worker = old.worker;
  if (old.conversation !== undefined) step.conversation = old.conversation;
};

/**
 * A plan sent again, against the one before it: a step with a conversation at work (or waiting to be joined) is the same step
 * in the new list, with the same files, or the list is refused; dropping or changing it would free its files for a step that
 * overlaps them. A step marked done frees its files and may be any list's; its record goes on only to the same finished step,
 * never to a new step that reuses its id. Changes `after` in place.
 */
export const keepWorkers = (before: Plan, after: Plan | undefined): void => {
  for (const old of before.steps.filter(taken)) {
    const same = old.id ? after?.steps.find((s) => s.id === old.id) : undefined;
    if (old.state === 'done') {
      if (same?.state === 'done' && same.text === old.text) inherit(same, old);
      continue;
    }
    const sameFiles = JSON.stringify(same?.files ?? []) === JSON.stringify(old.files ?? []);
    const link = same?.conversation;
    const sameLink = link === undefined || link === old.conversation || link === old.worker?.conversation;
    if (same && (same.state === 'done' || (sameFiles && sameLink))) {
      inherit(same, old);
      if (same.state !== 'done') same.state = 'active';
    } else {
      refuse(`${RUNNING}: ${old.id ?? ''} has a conversation at work or to join; keep it in the list with the same files, or mark it done`);
    }
  }
};
