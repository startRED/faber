// A `plan` call: a new step list replaces the checklist, `advance` moves it one step on, and changed parts merge by id.
import { has, valueText } from '../json.ts';
import { line, longer, trim } from '../text.ts';
import { planBatch, validId } from './batch.ts';
import { at, isObject, lean, refuse, Refused, textOf } from './common.ts';
import { BAD_ID, DUPLICATE_ID, EVIDENCE_CHARS, ID_CHARS, mergeParts, NO_EVIDENCE, NO_TEXT } from './parts.ts';
import { MAX_FILES, MAX_STEPS } from './schema.ts';
import type { Estimate, Plan, PlanContract, PlanPart, PlanSize, PlanStep, StepState } from './types.ts';
import { PART_CHARS } from './wrap_up.ts';

/** The longest a step is, in characters; longer ones are cut, never refused. */
const STEP_CHARS = 80;
const FILE_CHARS = 200;
/** The longest conversation id a step may name; Faber's ids are far shorter. */
const CONVERSATION_ID_CHARS = 64;
/** The most an estimate may say, in US dollars: above it the number is a mistake, not a job. */
const MAX_ESTIMATE_USD = 10_000;
// The agent reads these keys in the error of a refused `plan` call; they never reach the screen, so the locales have no line
// for them.
export const BAD_FILE = 'error.plan.badFile';
export const TOO_MANY_FILES = 'error.plan.tooManyFiles';
export const UNKNOWN_WAIT = 'error.plan.unknownWait';
export const SELF_WAIT = 'error.plan.selfWait';
export const CYCLE = 'error.plan.cycle';
export const BAD_BEFORE = 'error.plan.badBefore';

/** What the model reads while economy mode is on (rule 7), added to the answer of every `plan` call. */
export const ECONOMY_LINE =
  'The job has cost half as much again as your estimate: keep to the plan, use cheap helpers for support work, and drop extras.';

/** Whether a job has spent more than half again its estimate: `spent` is the conversation's spend now, in cents. */
export const passed = (e: Estimate, spent: number): boolean => Math.max(0, spent - e.base) * 2 > e.cents * 3;

/**
 * The job's estimate after a `plan` call, from the one the conversation has. The first number starts the count from `spent`
 * cents; a different one later only changes what the job is measured against, and the count stays from the first, so
 * re-estimating cannot dodge the warning. Once economy mode is on, a number changes nothing.
 */
export const estimate = (had: Estimate | undefined, input: unknown, spent: number): Estimate | undefined => {
  const usd = at(input, 'estimate');
  if (usd === null) return had;
  if (typeof usd !== 'number' || !(usd > 0 && usd <= MAX_ESTIMATE_USD)) {
    return refuse(`Send estimate as a number of US dollars above 0 and at most ${MAX_ESTIMATE_USD}.`);
  }
  if (had?.economy) return had;
  return { cents: Math.max(1, Math.round(usd * 100)), base: had?.base ?? spent, economy: false };
};

const noEvidence = (step: { id?: string; text: string } | undefined): never => {
  const name = step?.id ? `${step.id} (${step.text})` : (step?.text ?? 'advance');
  return refuse(`${NO_EVIDENCE}: ${name}. Marking a step done needs evidence: what you ran or looked at that shows it is done.`);
};

/** The strings of an optional list; anything that is not a string becomes '' (so the checks after refuse it). */
const names = (v: unknown, key: string): string[] => {
  if (v === null) return [];
  return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : refuse(key);
};

/**
 * A file or folder as the plan keeps it: relative to the project, written with `/` one way only (no `.` part, no repeated or
 * trailing `/`), so two names of the same place compare equal. Undefined when it is empty, too long, absolute (a root, a drive
 * or a UNC share) or leaves the project with `..`.
 */
export const pathOf = (raw: string): string | undefined => {
  const slashed = trim(raw).replaceAll('\\', '/');
  const parts = slashed.split('/').filter((part) => part !== '' && part !== '.');
  const path = parts.join('/');
  const outside = path === '' || slashed.startsWith('/') || /^[\0-\x7f]:/.test(path) || path.includes('\0') || parts.includes('..') || longer(path, FILE_CHARS);
  return outside ? undefined : path;
};

const readStep = (s: unknown, text: string, state: StepState, position: number, before: Plan | undefined): PlanStep => {
  const given = at(s, 'id');
  // No id sent: `s<position>`, so a rewrite of the same list keeps every id and waits on the position stay valid.
  const id = given === null ? `s${position}` : typeof given === 'string' && validId(given) ? given : refuse(`${BAD_ID}: ${line(valueText(given), ID_CHARS)}`);
  const prior = before?.steps.find((old) => old.id === id && old.text === text);
  let evidence: string | undefined;
  if (state === 'done') {
    const sent = textOf(at(s, 'evidence'), EVIDENCE_CHARS - 1);
    const wasDone = before?.steps.find((old) => old.id === id && old.text === text && old.state === 'done');
    evidence = wasDone ? (wasDone.evidence ?? sent) : (sent ?? noEvidence({ id, text }));
  }
  const files = names(at(s, 'files'), BAD_FILE);
  if (files.length > MAX_FILES) refuse(`${TOO_MANY_FILES}: ${id} has ${files.length}, at most ${MAX_FILES}`);
  return lean(
    {
      id,
      text,
      state,
      conversation: textOf(at(s, 'conversation'), CONVERSATION_ID_CHARS),
      evidence,
      check: textOf(at(s, 'check'), EVIDENCE_CHARS - 1) ?? prior?.check,
      files: files.map((f) => pathOf(f) ?? refuse(`${BAD_FILE}: ${line(f, FILE_CHARS)}`)),
      waits: [...new Set(names(at(s, 'waits'), UNKNOWN_WAIT))],
      read: at(s, 'read') === true,
    },
    ['text'],
  );
};

/** Refuses ids used twice, a step waiting on itself or on an id the plan does not have, and waits that go round in a circle. */
const checkWaits = (steps: readonly PlanStep[]): void => {
  const ids = new Set<string>();
  for (const { id = '' } of steps) {
    if (ids.has(id)) refuse(`${DUPLICATE_ID}: ${id}`);
    ids.add(id);
  }
  for (const { id = '', waits = [] } of steps) {
    for (const wait of waits) {
      if (wait === id) refuse(`${SELF_WAIT}: ${id}`);
      if (!ids.has(wait)) refuse(`${UNKNOWN_WAIT}: ${id} waits on ${wait}`);
    }
  }
  // Start with the steps that wait on nothing and keep adding the ones whose waits are all in: what is left never starts.
  const started = new Set<string>();
  let left = steps;
  for (;;) {
    const go = left.filter((s) => (s.waits ?? []).every((w) => started.has(w)));
    if (go.length === 0) break;
    for (const s of go) started.add(s.id ?? '');
    left = left.filter((s) => !go.includes(s));
  }
  if (left.length) refuse(`${CYCLE}: ${left.map((s) => s.id).join(', ')}`);
};

const readSteps = (sent: readonly unknown[], before: Plan | undefined, notes: string[]): PlanStep[] => {
  const steps: PlanStep[] = [];
  const demoted: string[] = [];
  let active = false;
  let cut = 0;
  for (const s of sent) {
    const text = textOf(at(s, 'text'), STEP_CHARS);
    if (!text) {
      // A blank step is skipped, but one carrying other fields would drop them unseen.
      if (['id', 'files', 'waits', 'conversation', 'check'].some((key) => at(s, key) !== null)) {
        refuse(`${NO_TEXT}: a step with an id, files, waits, check or conversation needs its text`);
      }
      continue;
    }
    if (steps.length === MAX_STEPS) {
      cut++;
      continue;
    }
    const said = at(s, 'state');
    if (said === 'in_progress' && active) demoted.push(text);
    const state: StepState = said === 'done' ? 'done' : said === 'in_progress' && !active ? 'active' : 'pending';
    active ||= state === 'active';
    steps.push(readStep(s, text, state, steps.length + 1, before));
  }
  checkWaits(steps);
  if (cut) notes.push(`Only the first ${MAX_STEPS} steps were kept; ${cut} more were dropped: group steps so the list fits.`);
  if (demoted.length) notes.push(`Only one step can be in_progress; these became pending: ${demoted.join('; ')}.`);
  return steps;
};

/** Finishes the current step and starts the next pending one. */
const advance = (steps: PlanStep[], input: unknown): void => {
  const current = steps.find((s) => s.state === 'active');
  const evidence = textOf(at(input, 'evidence'), EVIDENCE_CHARS - 1) ?? noEvidence(current);
  if (current) Object.assign(current, { state: 'done', evidence });
  const next = steps.find((s) => s.state === 'pending');
  if (next) next.state = 'active';
};

const readContract = (input: unknown, size: PlanSize): PlanContract | undefined => {
  const v = at(input, 'contract');
  if (!isObject(v)) return undefined;
  const words = (key: string): string | undefined => textOf(at(v, key), PART_CHARS - 1);
  return lean({ size: stored(size), extends: words('extends'), newBecause: words('new_because'), proof: words('proof'), target: words('target') });
};

const SIZES: readonly PlanSize[] = ['small', 'normal', 'risky'];
/** `small` is never written. */
const stored = (size: PlanSize): PlanSize | undefined => (size === 'small' ? undefined : size);
const readSize = (input: unknown, before: Plan | undefined): PlanSize => {
  const sent = has(input, 'size') ? SIZES.indexOf(at(input, 'size') as PlanSize) : 0;
  if (sent < 0) refuse('Send size as small, normal or risky.');
  return SIZES[Math.max(sent, SIZES.indexOf(before?.size ?? 'small'))] as PlanSize;
};

/** The map after this call. Refused parts no longer refuse the steps sent with them: the agent is told and the map stays. */
const readParts = (before: Plan | undefined, input: unknown, now: number, notes: string[]): { parts: PlanPart[]; sent: boolean } => {
  try {
    return { parts: mergeParts(before, input, now), sent: has(input, 'parts') || at(input, 'fresh') === true };
  } catch (e) {
    if (!Array.isArray(at(input, 'steps')) || !(e instanceof Refused)) throw e;
    notes.push(`The map was not changed (${e.message}); the steps were.`);
    return { parts: [...(before?.parts ?? [])], sent: false };
  }
};

export interface Noted {
  /** None when an empty list cleared it. */
  readonly plan: Plan | undefined;
  /** What the call changed that the agent must read: steps cut or demoted, and refused parts. */
  readonly notes: string[];
}

/** `plan`, with what the agent must read about it. A malformed update is refused whole (`Refused`), leaving `before` as it was. */
export const planNoted = (before: Plan | undefined, input: unknown, now: number): Noted => {
  const notes: string[] = [];
  const size = readSize(input, before);
  const { parts, sent: partsSent } = readParts(before, input, now, notes);
  const working = (before?.parts ?? []).filter((p) => !p.removed && p.state === 'done').length;
  const earlier = (before?.earlier ?? 0) + (partsSent && at(input, 'fresh') === true ? working : 0);

  const list = at(input, 'steps');
  let steps: PlanStep[];
  if (Array.isArray(list)) steps = readSteps(list, before, notes);
  else if (before) steps = structuredClone(before.steps);
  else steps = has(input, 'parts') ? [] : refuse('There is no plan yet: send steps or parts first.');

  if (steps.length === 0 && parts.length === 0 && size === 'small') {
    if (has(at(input, 'contract'), 'batch') || before?.contract?.batch) refuse('A declared batch must keep its planned pieces for this request.');
    return { plan: undefined, notes };
  }
  if (at(input, 'advance') === true) advance(steps, input);

  let contract = has(input, 'contract') || Array.isArray(list) ? readContract(input, size) : before?.contract;
  const batch = planBatch(before, steps, input, now);
  if (batch) contract = { ...(contract ?? lean({ size: stored(size) })), batch };
  const plan: Plan = lean(
    {
      steps,
      parts,
      size: stored(size),
      raisedBecause: before?.raisedBecause,
      contract,
      at: now,
      partsAt: partsSent ? now : before?.partsAt,
      earlier,
    },
    ['steps', 'at'],
  );
  return { plan, notes };
};

/** `now` is the engine's clock for the plan and its part state changes. */
export const plan = (before: Plan | undefined, input: unknown, now: number): Plan | undefined => planNoted(before, input, now).plan;

/** How long the map or the status may trail the steps before the agent is told (one sentence in the tool's answer). */
export const BEHIND_MS = 10 * 60_000;
// contract-request: `Plan::parts_changed` of the model.
/** When the map last changed: `partsAt`, or on a plan saved before it the newest part state change. */
export const partsChanged = (plan: Plan): number => Math.max(plan.partsAt ?? 0, ...(plan.parts ?? []).map((p) => p.since));

/**
 * One sentence when the map no longer shows the work, for the answer of a `plan` call during a reply: parts exist but none is
 * under way while a step is, or this call moved the steps and the parts were last sent more than `BEHIND_MS` before it.
 */
export const mapBehind = (plan: Plan, stepsMoved: boolean): string | undefined => {
  const live = (plan.parts ?? []).filter((p) => !p.removed);
  const stepOpen = plan.steps.some((s) => s.state === 'active');
  const noneNow = !live.some((p) => p.state === 'now' || p.state === 'redo');
  const old = stepsMoved && plan.at - partsChanged(plan) > BEHIND_MS;
  if (live.length === 0 || !((noneNow && stepOpen) || old)) return undefined;
  return "The map is behind the work: mark the part you are on now, add new parts, or send fresh with this phase's parts.";
};

