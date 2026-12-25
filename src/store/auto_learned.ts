// What Auto learns on this PC from what the person redoes and keeps: a bounded nudge, per kind of task, one rung up when a
// kind of answer is often redone and back down once its answers are kept. Plain data with explicit times (Unix seconds); the
// engine keeps one and writes it to `auto-learned.json`, which is never sent anywhere.
//
// Only two things say anything about a pick. A retry of an Auto answer (the same request asked again) says the answer was not
// good enough, and the person taking the step up Faber offered says it twice. A message sent after an answer says the answer
// was kept. Nothing else counts: an edited request is a new request, a stopped answer may only have been slow or off course,
// and a failed check is Faber's own reading that the person has not judged (it is offered as a step up instead).
import { KINDS } from '../core/route.ts';
import type { AutoLearned, AutoLearnedKind, AutoLearnedMark } from '../shared/store.ts';

/** Redo points among a kind's last answers that lift it: three, and at least half of what was marked. */
export const UP_AT = 3;
/** Answers marked per kind; older ones fall out. */
export const WINDOW = 10;
/** Kept answers in a row, with no redo between them, that bring a lifted kind back down. */
export const DOWN_AT = 8;
/** A kind that has not been marked for this long starts again: what it learned is too old to say anything. */
export const FORGET_AFTER = 60 * 86_400;

export type Learned = AutoLearned;
/**
 * What the person did with one Auto answer: asked the same request again (`redo`), asked it again on the step up Faber
 * offered (`stepUp`: a redo that Faber's own checks agreed with, which counts twice), or sent a message after it (`kept`).
 */
export type Signal = 'redo' | 'stepUp' | 'kept';
const MARKS: Record<Signal, readonly AutoLearnedMark[]> = { redo: ['redo'], stepUp: ['redo', 'redo'], kept: ['kept'] };

const known = (kind: string): boolean => (KINDS as readonly string[]).includes(kind);
const stale = (k: AutoLearnedKind, now: number): boolean => now - k.at > FORGET_AFTER;

/**
 * A file that was edited by hand or came from another version keeps only what it can still mean; a stamp in the future (a
 * clock set back, a hand edit) counts as `now`, so the 60 days of forgetting still run out.
 */
export const sanitized = (l: Learned, now: number): Learned => ({
  kinds: Object.fromEntries(
    Object.entries(l.kinds)
      .filter(([name]) => known(name))
      .map(([name, k]) => [name, { ...k, marks: k.marks.slice(-WINDOW), at: Math.min(k.at, now) }]),
  ),
});

export const isEmpty = (l: Learned): boolean => Object.keys(l.kinds).length === 0;

/** Everything forgotten. */
export const forget = (l: Learned): void => {
  l.kinds = {};
};

/** True while this kind of task starts one rung higher than the table alone would start it. */
export const lifted = (l: Learned, kind: string, now: number): boolean => {
  const k = known(kind) ? l.kinds[kind] : undefined;
  return k !== undefined && k.lifted && !stale(k, now);
};

/** Records what the person did with an answer of this kind. An unknown kind says nothing about any of ours. */
export const note = (l: Learned, kind: string, signal: Signal, now: number): void => {
  if (!known(kind)) return;
  let k = l.kinds[kind];
  if (!k || stale(k, now)) k = l.kinds[kind] = { marks: [], lifted: false, at: now };
  k.at = now;
  k.marks = [...k.marks, ...MARKS[signal]].slice(-WINDOW);
  const redos = k.marks.filter((m) => m === 'redo').length;
  const turn = k.lifted ? k.marks.length >= DOWN_AT && k.marks.slice(-DOWN_AT).every((m) => m === 'kept') : redos >= UP_AT && redos * 2 >= k.marks.length;
  if (!turn) return;
  // The evidence from here on is about the new pick.
  k.lifted = !k.lifted;
  k.marks = [];
};

/** The kind an Auto answer was routed as, from its reason key (`reason.route.<kind>.<level>`); undefined for any other. */
export const kindOf = (reason: string): string | undefined => {
  const kind = /^reason\.route\.([^.]*)/.exec(reason)?.[1];
  return kind !== undefined && known(kind) ? kind : undefined;
};
