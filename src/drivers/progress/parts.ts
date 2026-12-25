// The map of a plan: the parts of the work the person can use, merged by id.
import { has, valueText } from '../json.ts';
import { line, longer, trim } from '../text.ts';
import { validId } from './batch.ts';
import { at, isObject, lean, refuse } from './common.ts';
import { MAX_PARTS } from './schema.ts';
import type { PartState, Plan, PlanPart } from './types.ts';

const MAX_AREAS = 8;
export const ID_CHARS = 24;
export const EVIDENCE_CHARS = 200;
export const BAD_ID = 'error.plan.badId';
export const DUPLICATE_ID = 'error.plan.duplicateId';
export const NO_TEXT = 'error.plan.noText';
export const NO_EVIDENCE = 'error.plan.noEvidence';

const FIELDS = ['id', 'area', 'name', 'state', 'example', 'why', 'evidence', 'before', 'removed'] as const;
const STATES: readonly string[] = ['missing', 'now', 'done', 'redo'] satisfies PartState[];
type Change = Partial<Omit<PlanPart, 'state'>> & { id: string; state?: PartState };

const bad = (why: string): never => refuse(`error.plan.badParts: ${why}`);
/** One change as it was sent; a field Faber does not know, or one of another type, refuses the call. */
const readChange = (v: unknown): Change => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v as object)) {
    if (!(FIELDS as readonly string[]).includes(key)) bad(`unknown field \`${key}\`, expected one of ${FIELDS.map((f) => `\`${f}\``).join(', ')}`);
    if (value === null) continue;
    if (key === 'state' && !STATES.includes(value as string)) bad(`unknown state ${valueText(value)}, expected one of ${STATES.map((s) => `\`${s}\``).join(', ')}`);
    const type = key === 'removed' ? 'boolean' : 'string';
    if (typeof value !== type) bad(`invalid type for ${key}: ${valueText(value)}, expected a ${type}`);
    out[key] = value;
  }
  return out as unknown as Change;
};

/** The words sent, cut to exactly `most` characters with the ellipsis counted, or the ones the part had. */
const words = (given: string | undefined, old: string | undefined, most: number): string | undefined => {
  if (given === undefined) return old;
  const cut = line(given, most);
  return (longer(cut, most) ? line(cut, most - 1) : cut) || undefined;
};
const said = (given: string | undefined): boolean => given !== undefined && trim(given) !== '';

const merge = (had: PlanPart | undefined, change: Change, now: number): PlanPart => {
  const { id } = change;
  const area = words(change.area, had?.area, 30) ?? bad(`${id} needs an area`);
  const name = words(change.name, had?.name, 60) ?? refuse(`${NO_TEXT}: part ${id} needs a name`);
  let state = change.state ?? had?.state ?? bad(`${id} needs a state`);
  if (had?.state === 'done' && state === 'now') state = 'redo';
  const why = words(change.why, had?.why, 120);
  const evidence = words(change.evidence, had?.evidence, EVIDENCE_CHARS);
  const removed = change.removed ?? had?.removed ?? false;
  const newlyOut = (removed && !had?.removed) || (state === 'redo' && had?.state !== state);
  if ((newlyOut && !said(change.why)) || ((removed || state === 'redo') && !why)) {
    refuse(`error.plan.noWhy: part ${id} needs a reason for redo or removal`);
  }
  const sameDone = had?.state === 'done' && had.name === name;
  if (state === 'done' && (!evidence || (!sameDone && !said(change.evidence)))) {
    refuse(`${NO_EVIDENCE}: marking part ${id} done needs evidence`);
  }
  const resetTries = state === 'missing' && had !== undefined && had.state !== state;
  return lean(
    {
      ...had,
      id,
      area,
      name,
      state,
      example: words(change.example, had?.example, 120),
      why,
      evidence,
      since: had?.state === state ? had.since : now,
      removed,
      pictures: had?.pictures ?? [],
      before: change.before ?? had?.before,
      tries: resetTries ? 0 : had?.tries,
      tries_passed: resetTries ? false : had?.tries_passed,
      tries_epoch: (had?.tries_epoch ?? 0) + (resetTries ? 1 : 0),
    },
    ['since', 'removed', 'pictures', 'before'],
  );
};

export const mergeParts = (before: Plan | undefined, input: unknown, now: number): PlanPart[] => {
  // `fresh` starts the map over: earlier parts are dropped, not kept as ghosts.
  const parts = at(input, 'fresh') === true ? [] : [...(before?.parts ?? [])];
  if (!has(input, 'parts')) return parts;
  const changes = at(input, 'parts');
  if (!Array.isArray(changes)) return bad('send parts as a list');
  if (changes.length > MAX_PARTS) return refuse(`error.plan.tooManyParts: keep at most ${MAX_PARTS} parts`);
  const seen = new Set<string>();
  for (const sent of changes) {
    const id = at(sent, 'id');
    if (!isObject(sent) || typeof id !== 'string' || !validId(id)) return refuse(`${BAD_ID}: ${line(valueText(id), ID_CHARS)}`);
    const change = readChange(sent);
    if (seen.has(id)) refuse(`${DUPLICATE_ID}: ${id}`);
    seen.add(id);
    const index = parts.findIndex((p) => p.id === id);
    const part = merge(parts[index], change, now);
    if (index < 0) parts.push(part);
    else parts[index] = part;
  }
  // Removed parts are ghosts the person may open; they never count toward the limits, and past as many again the oldest go.
  const live = parts.filter((p) => !p.removed);
  if (live.length > MAX_PARTS) refuse(`error.plan.tooManyParts: keep at most ${MAX_PARTS} parts; remove finished ones or send fresh`);
  if (new Set(live.map((p) => p.area)).size > MAX_AREAS) refuse(`error.plan.tooManyAreas: group parts in at most ${MAX_AREAS} areas, or send fresh`);
  let extra = parts.length - live.length - MAX_PARTS;
  return parts.filter((p) => !(p.removed && extra-- > 0));
};
