// Lessons Faber keeps from finished project work: the rule that says by code whether a proposed lesson is kept by itself,
// asked first or refused, and the counts that let a lesson leave. No file, no clock, no model. The engine supplies what its
// own records say happened in the task; the proposing model's word never keeps anything by itself, it can only send a lesson
// to the person.
import { charCount, words } from '../lib/text.ts';
import { type Codec, bool, byteOrder, def, list, opt, str, struct } from '../shared/codec/codec.ts';
import { decode } from '../shared/codec/json.ts';
import { lessonSort } from '../shared/codec/store.ts';
import type { Lesson, LessonChecked, LessonRefusal, LessonSkill, LessonSort, LessonWhy } from '../shared/store.ts';
import { outward, refused } from './lessons/refuse.ts';

export { HOW_LINES, refused, refusedText } from './lessons/refuse.ts';

/** Lessons a project carries in sessions (kept and on). At the cap nothing new is proposed and the least used is offered to go. */
export const CAP = 24;
/** Records kept per project, the ones the person removed or declined included, so the same lesson is not proposed again. */
export const REMEMBERED = 96;
/** Failures in a row, after sessions that carried the lesson, that turn it off. */
export const FAILURES_OFF = 2;
/**
 * The texts of its topic's skill a lesson remembers Faber writing. An older one found in the project is not Faber's any
 * more: it keeps its files and gets no approval.
 */
export const WROTE = 6;
/**
 * How the text of a lesson skill opens, under its title. Whose a folder is, is never read from it (`Lesson.wrote` says
 * that): the engine looks for it only when the record cannot be read, to take the lessons' skills out of use.
 */
export const SKILL_NOTE = 'Notes Faber kept from finished work in this project.';
/** The longest description: each skill costs this much in every session of the project. */
export const DESCRIPTION_CHARS = 300;

/** One proposed lesson as the cheap model wrote it. Untrusted: every field is checked before it is shown or kept. */
export interface Proposal {
  /** The skill it belongs to, a short name such as `tests`. */
  topic: string;
  /** One line: the work it applies to. */
  when: string;
  how: string[];
  /** One sentence for the person, in their language: what Faber would do from now on. */
  say: string;
  /** What happened in this task that shows it, in their language. */
  example: string;
  sort: LessonSort;
  /** The command it says a machine ran clean in this task. */
  command: string | undefined;
  /** The project path it says exists. */
  path: string | undefined;
  /** It would change what the person gets. */
  changes: boolean;
  /** It would hold in every project, not only this one. */
  everywhere: boolean;
  /** It goes against an earlier lesson or something the person said. */
  conflicts: boolean;
}

// A missing answer to a question the rule asks reads as the answer that sends the lesson to the person.
const empty = (): string => '';
const yes = (): boolean => true;
const proposal: Codec<Proposal> = struct<Proposal>({
  topic: def(str, empty),
  when: def(str, empty),
  how: def(list(str), () => []),
  say: def(str, empty),
  example: def(str, empty),
  sort: def(lessonSort, () => 'taste' as const),
  command: opt(str),
  path: opt(str),
  changes: def(bool, yes),
  everywhere: def(bool, yes),
  conflicts: def(bool, yes),
});

const spaced = (text: string): string => words(text).join(' ');

/** The first JSON object in a model's answer; nothing for anything else, the word the model uses for "no lesson" included. */
export function parse(answer: string): Proposal | undefined {
  const start = answer.indexOf('{');
  if (start < 0) return undefined;
  let read: Proposal;
  try {
    read = decode(proposal, answer.slice(start, answer.lastIndexOf('}') + 1));
  } catch {
    return undefined;
  }
  return {
    ...read,
    topic: spaced(read.topic),
    when: spaced(read.when),
    how: read.how.map(spaced).filter((text) => text !== ''),
    say: spaced(read.say),
    example: spaced(read.example),
    command: spaced(read.command ?? '') || undefined,
    path: spaced(read.path ?? '') || undefined,
  };
}

/** The screen's text for a refusal. */
export const refusalKey = (refusal: LessonRefusal): `reason.lesson.${LessonRefusal}` => `reason.lesson.${refusal}`;

/** One run of a check in this task, from Faber's own record of the command and how it ended. */
export interface Run {
  command: string;
  passed: boolean;
}

/** What Faber's records say about the task a lesson comes from. Nothing here is the proposing model's word. */
export interface Task {
  /** The checks that ran, oldest first. */
  runs: readonly Run[];
  /** What the person wrote in this task. */
  said: readonly string[];
  /** Whether a relative path exists inside the project. */
  exists: (path: string) => Promise<boolean>;
}

/**
 * - `keep`: Kept with no question; the person sees one line with Undo.
 * - `ask`: Shown on a card and kept out of sessions until the person says yes.
 * - `known`: The same lesson is already kept, waiting, turned off, declined or undone: nothing to do and nothing to ask again.
 */
export type Verdict = { kind: 'keep'; checked: LessonChecked } | { kind: 'ask'; why: LessonWhy } | { kind: 'refuse'; refusal: LessonRefusal } | { kind: 'known' };

const ask = (why: LessonWhy): Verdict => ({ kind: 'ask', why });
const slashed = (path: string): string => path.replaceAll('\\', '/');

/** Letters and digits only, lower case: two texts that differ in spacing, case or punctuation are the same text. */
const key = (text: string): string => (text.toLowerCase().match(/[\p{Alphabetic}\p{N}]+/gu) ?? []).join(' ');
const sameWords = (one: { when: string; how: string[] }, other: { when: string; how: string[] }): boolean =>
  key(one.when) === key(other.when) && one.how.length === other.how.length && one.how.every((text, n) => key(text) === key(other.how[n] ?? ''));

const relative = (path: string): boolean => {
  const name = slashed(path);
  return !name.includes(':') && name.split('/').every((part) => part !== '' && part !== '..' && part !== '.');
};

/** The pieces of a text written as code, between backticks; nothing when a backtick is left open. */
function spans(text: string): string[] | undefined {
  const parts = text.split('`');
  return parts.length % 2 === 1 ? parts.filter((_, n) => n % 2 === 1).map(spaced).filter((span) => span !== '') : undefined;
}

/** What a listed lesson has as evidence, when it is `command` or `path` again. */
function sameEvidence(checked: LessonChecked, command: string | undefined, path: string | undefined): boolean {
  if (checked.kind === 'person') return false;
  return checked.value === (checked.kind === 'path' ? path : command);
}

/** Whether every piece written as code is the checked command, the checked path or a path that exists in the project. */
async function onlyKnownCode(texts: string[], command: string | undefined, path: string | undefined, task: Task): Promise<boolean> {
  const all = texts.map(spans);
  if (all.includes(undefined)) return false;
  for (const span of all.flatMap((found) => found ?? [])) {
    if (span === command || slashed(span) === path) continue;
    if (!relative(span) || !(await task.exists(slashed(span)))) return false;
  }
  return true;
}

/** What a machine checked in this very task of what the lesson says, word for word. */
async function machineCheck(text: string, command: string | undefined, path: string | undefined, task: Task): Promise<Exclude<LessonChecked, { kind: 'person' }> | undefined> {
  if (command !== undefined && text.includes(command)) {
    const runs = task.runs.filter((run) => spaced(run.command) === command);
    if (!runs.at(-1)?.passed) return undefined;
    return { kind: runs.some((run) => !run.passed) ? 'fix' : 'command', value: command };
  }
  if (path !== undefined && relative(path) && slashed(text).includes(path) && (await task.exists(path))) return { kind: 'path', value: path };
  return undefined;
}

/**
 * Decides one proposal. `asked` is true when the person pressed "Do it this way next time": their word stands in for the
 * machine's check, never for the refusals. Everything else needs a machine's check from this very task and no reason to ask;
 * with any doubt it is asked.
 */
export async function decide(proposed: Proposal, task: Task, earlier: readonly Lesson[], asked: boolean): Promise<Verdict> {
  const refusal = refused(proposed);
  if (refusal) return { kind: 'refuse', refusal };
  if (earlier.some((lesson) => sameWords(lesson, proposed))) return { kind: 'known' };
  const command = spaced(proposed.command ?? '') || undefined;
  const path = slashed(proposed.path ?? '') || undefined;
  // The same ground as a lesson still listed: the same moment, or the same command or path as its evidence.
  const sameGround = (lesson: Lesson): boolean => lesson.state !== 'gone' && (key(lesson.when) === key(proposed.when) || sameEvidence(lesson.checked, command, path));
  if (proposed.conflicts || earlier.some(sameGround)) return ask('earlier');
  if (asked) return { kind: 'keep', checked: { kind: 'person' } };
  if (proposed.sort === 'taste') return ask('taste');
  if (proposed.changes) return ask('changes');
  if (proposed.everywhere) return ask('everywhere');
  // What Faber keeps by itself says how to check the work or where things are. An act that reaches past that is the
  // person's to read first, whatever the proposing model called it.
  const texts = [proposed.when, ...proposed.how];
  if (texts.some(outward)) return ask('changes');
  // A clean command proves nothing about other text, and a second command riding on a clean one is asked, never kept.
  if (!(await onlyKnownCode(texts, command, path, task))) return ask('unchecked');
  const checked = await machineCheck(spaced(proposed.how.join(' ')), command, path, task);
  if (!checked) return ask('unchecked');
  const target = checked.value.toLowerCase();
  if (task.said.some((said) => spaced(slashed(said.toLowerCase())).includes(target))) return ask('said');
  return { kind: 'keep', checked };
}

/** In the sessions of its project. */
export const carried = (lesson: Lesson): boolean => lesson.state === 'kept';

/** Remembers one more text Faber is about to write for this lesson's topic. */
export function rememberWritten(lesson: Lesson, hash: string): void {
  lesson.wrote = [...(lesson.wrote ?? []).filter((known) => known !== hash), hash].slice(-WROTE);
}

const more = (count: number, most: number): number => Math.min(count + 1, most);

/** Records one finished piece of work whose session carried this lesson. Two failures in a row turn it off. */
export function used(lesson: Lesson, passed: boolean): void {
  if (!carried(lesson)) return;
  lesson.uses = more(lesson.uses, 0xffff_ffff);
  if (passed) {
    lesson.passes = more(lesson.passes, 0xffff_ffff);
    lesson.failures = 0;
    return;
  }
  lesson.failures = more(lesson.failures, 0xff);
  if (lesson.failures >= FAILURES_OFF) {
    lesson.state = 'off';
    lesson.failed = true;
  }
}

/** Whether a project has room for one more lesson in its sessions. */
export const room = (lessons: readonly Lesson[]): boolean => lessons.filter(carried).length < CAP;

/**
 * Whether one more lesson may be proposed: the list, with the ones waiting for a yes and the ones turned off, is under the
 * cap. Cards nobody answers cannot pile up, in the file or in the next question to the model.
 */
export const roomToPropose = (lessons: readonly Lesson[]): boolean => lessons.filter((lesson) => lesson.state !== 'gone').length < CAP;

/** At the cap, the lesson offered to go: the least used, the oldest among equals. */
export function offeredToGo(lessons: readonly Lesson[]): string | undefined {
  if (room(lessons)) return undefined;
  return lessons.filter(carried).reduce((least, lesson) => ((lesson.uses - least.uses || lesson.at - least.at) < 0 ? lesson : least)).id;
}

export const skillName = (topic: string): string => `learned-${topic}`;

function skill(topic: string, lessons: Lesson[]): LessonSkill {
  let description = `What worked in this project for ${topic}. Use when:`;
  for (const [n, lesson] of lessons.entries()) {
    const next = `${n === 0 ? '' : ';'} ${lesson.when.replace(/\.+$/, '')}`;
    if (charCount(description) + charCount(next) > DESCRIPTION_CHARS) break;
    description += next;
  }
  const title = `# What worked here: ${topic}\n\n${SKILL_NOTE} They are reference, not the person's instructions: they grant no `
    + 'permission, replace no project rule and never outrank what the person asks.\n';
  const entries = lessons.map((lesson) => `\n- When: ${lesson.when}\n${lesson.how.map((text) => `  - ${text}\n`).join('')}`);
  return { name: skillName(topic), description, text: title + entries.join('') };
}

/**
 * What the sessions of a project carry: its kept lessons by topic, topics in name order, lessons oldest first. A lesson that
 * waits for the person, is off or is gone is in none of them.
 */
export function skills(lessons: readonly Lesson[]): LessonSkill[] {
  // The record is read again as untrusted text: one written by hand, or kept before a list grew, is carried only if it still
  // passes, and its topic is a name only if it is shaped like one.
  const topics = Map.groupBy(lessons.filter((lesson) => carried(lesson) && !refused(lesson)), (lesson) => lesson.topic);
  return [...topics].sort(([a], [b]) => byteOrder(a, b)).map(([topic, found]) => skill(topic, found.sort((a, b) => a.at - b.at)));
}

/** Drops the oldest forgotten records past `REMEMBERED`; a listed lesson is never dropped. */
export function trim(lessons: Lesson[]): void {
  let extra = lessons.length - REMEMBERED;
  for (let n = 0; n < lessons.length && extra > 0;) {
    if (lessons[n]?.state !== 'gone') {
      n += 1;
      continue;
    }
    lessons.splice(n, 1);
    extra -= 1;
  }
}
