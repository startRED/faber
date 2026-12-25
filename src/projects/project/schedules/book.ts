// Saved definitions and receipts, on the project's record. The engine persists each successful transition before dispatching work.
import { isDeepStrictEqual } from 'node:util';
import { field } from '../../../lib/json.ts';
import { byteLength, isBlank } from '../../../lib/text.ts';
import { DecodeError } from '../../../shared/codec/codec.ts';
import { fromWire, toWire } from '../../../shared/codec/json.ts';
import { scheduleBook } from '../../../shared/codec/projects.ts';
import { Fail } from '../../../shared/failure.ts';
import type { Project } from '../../../shared/model.ts';
import type { Schedule, ScheduleBook, ScheduleEntry, ScheduleRun, ScheduleState } from '../../../shared/projects.ts';
import { type Due, due, next, valid as validRule } from './calendar.ts';

const KEY = 'schedules';
const VERSION = 1;
const MAX_SCHEDULES = 40;
const MAX_HISTORY = 50;
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

const said = (text: string, most: number): boolean => !isBlank(text) && byteLength(text) <= most;
const valid = ({ id, title, prompt, graceMs, recurrence }: Schedule): boolean =>
  id !== '' && byteLength(id) <= 64 && said(title, 240) && said(prompt, 32_000) && graceMs >= 0 && graceMs <= MONTH_MS && validRule(recurrence);

// ----- One schedule -----

export const active = (state: ScheduleState): boolean => state === 'claimed' || state === 'running';
export const busy = (entry: ScheduleEntry): boolean => entry.runs.some((run) => active(run.state));
const ready = (entry: ScheduleEntry): boolean => entry.schedule.enabledByPerson && !entry.schedule.paused && !busy(entry);
/** Its next occurrence, while it may run by itself. */
export const nextOf = (entry: ScheduleEntry): number | undefined => (ready(entry) ? next(entry.schedule.recurrence, entry.cursor) : undefined);
export const dueOf = (entry: ScheduleEntry, now: number): Due | undefined =>
  ready(entry) ? due(entry.schedule.recurrence, entry.cursor, now, entry.schedule.graceMs) : undefined;

/** Writes the receipt of a run: null when it may not run. Without an occurrence the person started it, and the calendar stays. */
export function record(entry: ScheduleEntry, id: string, occurrence: Due | undefined, now: number, conversation: string): ScheduleRun | null {
  if (busy(entry) || entry.runs.some((run) => run.id === id)) return null;
  if (occurrence) {
    if (!ready(entry) || occurrence.at < entry.cursor || occurrence.at > now) return null;
    entry.cursor = occurrence.at + 1;
  }
  const missed = occurrence?.missed ?? false;
  const run: ScheduleRun = {
    id, due: occurrence?.at ?? null, started: now, conversation: missed ? null : conversation,
    state: missed ? 'skipped' : 'claimed', reason: missed ? 'reason.schedule.missed' : null,
  };
  entry.runs.push(run);
  if (entry.runs.length > MAX_HISTORY) entry.runs.shift();
  return run;
}
/** Moves a run that is not over. False when there is none by that name, or the state is one only a new run has. */
export function update(entry: ScheduleEntry, id: string, state: ScheduleState, reason: string | null): boolean {
  const run = entry.runs.find((r) => r.id === id && active(r.state));
  if (!run || state === 'claimed' || state === 'skipped') return false;
  Object.assign(run, { state, reason });
  return true;
}

// ----- The project's book -----

export const newBook = (): ScheduleBook => ({ version: VERSION, entries: [] });
/** Throws `error.store.corrupt`: a book this version cannot read is never replaced by an empty one. */
export function readBook(project: Project): ScheduleBook {
  const saved = field(project, KEY);
  if (saved === undefined) return newBook();
  let book: ScheduleBook;
  try {
    book = fromWire(scheduleBook, saved);
  } catch (e) {
    if (e instanceof DecodeError || e instanceof TypeError) throw new Fail('error.store.corrupt');
    throw e;
  }
  if (book.version !== VERSION || book.entries.length > MAX_SCHEDULES || book.entries.some((e) => !valid(e.schedule) || e.runs.length > MAX_HISTORY)) throw new Fail('error.store.corrupt');
  return book;
}
export const withBook = (project: Project, book: ScheduleBook): Project => ({ ...project, [KEY]: toWire(scheduleBook, book) }) as Project;

/** Adds the schedule, or changes the one with its id: an edit never brings back an occurrence that was decided. */
export function save(book: ScheduleBook, schedule: Schedule, now: number): void {
  if (!valid(schedule)) throw new Fail('error.schedule.invalid');
  const entry = book.entries.find((e) => e.schedule.id === schedule.id);
  if (entry) {
    if (!isDeepStrictEqual(entry.schedule.recurrence, schedule.recurrence)) entry.cursor = Math.max(entry.cursor, now);
    entry.schedule = schedule;
    return;
  }
  if (book.entries.length >= MAX_SCHEDULES) throw new Fail('error.schedule.full');
  book.entries.push({ schedule, cursor: now, runs: [] });
}
