// What Faber keeps from finished project work (R607). After a project request ends done with its checks passed, and when the
// person presses "Do it this way next time", one optional question goes to the cheapest model: is there one lesson here. The
// model only proposes. `decide` says by code, from Faber's own record of the task, whether the lesson is kept by itself,
// shown to the person first or refused. Lessons live in Faber's trust records, outside the project and out of an agent's
// reach; the kept ones reach the sessions as the project's own skills (lessons/skills.ts).
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../contract/ports.ts';
import { onThisPc } from '../core/model.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { words } from '../lib/text.ts';
import type { LessonChange, LessonList, LessonOutcome } from '../shared/engine.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, EndKind, LessonNote, LessonNoteState } from '../shared/model.ts';
import type { Lesson, LessonState } from '../shared/store.ts';
import { CAP, type Proposal, type Verdict, carried, decide, offeredToGo, parse, refusalKey, refused, room, roomToPropose, skillName, used } from '../store/lessons.ts';
import { existsInside } from '../store/project_memory.ts';
import { answerTo, questionFor } from './lessons/question.ts';
import { type Place, lessonSkills } from './lessons/skills.ts';
import { type Source, endedWell, sourceOf } from './lessons/source.ts';
import { projectOf, reasonOf, trusted } from './memory/trusted.ts';

/**
 * What a conversation's turn ends left: the reply last looked at, and whether its request had its question. A request gets
 * one question, however many replies its wakes and repairs add.
 */
interface Seen {
  request: string;
  reply: string;
  asked: boolean;
}

export interface Lessons {
  list(project: string): Promise<LessonList>;
  /** Person-only, never an agent tool: an agent that could approve a lesson could write its own standing instructions. */
  change(project: string, id: string, change: LessonChange): Promise<void>;
  /** The card's two buttons and the line's Undo: yes keeps a waiting lesson, no declines it or undoes a kept one. */
  answer(conversation: string, id: string, keep: boolean): Promise<void>;
  /** "Do it this way next time" on a finished answer. */
  learn(conversation: string, message: string): Promise<LessonOutcome>;
  /** A finished answer: the lessons its session carried are counted, and work that ended well may teach one more. */
  afterWork(conversation: string, end: EndKind | null): Promise<void>;
  /**
   * The person asked the same thing again: what Faber kept by itself from the answer they redid goes, and a card still
   * waiting on it is withdrawn. A lesson they said yes to is theirs and stays.
   */
  retried(conversation: string, reply: string): Promise<void>;
  /** The turn of whoever writes or removes a lesson's skill folder. */
  skillTurn<T>(project: string, work: () => Promise<T>): Promise<T>;
  /**
   * The person turned a skill off, or removed it, under Skills: its topic's lessons go off, so nothing writes it again until
   * they turn a lesson back on. Before the approval goes: when the lessons cannot be saved, nothing has changed.
   */
  offWithSkill(project: string, name: string): Promise<void>;
  /**
   * Whether Turn on under Skills is refused: Faber writes a lesson's skill from its record, so nobody approves one from the
   * bytes in the folder, and none while the record cannot be read. A card still waiting has no skill, and refuses nothing.
   */
  skillStaysOff(project: string, name: string, revision?: string): Promise<boolean>;
  forget(conversation: string): void;
  /** Everything on its way to a folder is written. */
  settled(): Promise<void>;
  /** Ends the questions under way. */
  stop(): Promise<void>;
}

const tidy = (text: string): string => words(text).join(' ');
const failedWith = (reason: string): LessonOutcome => ({ result: 'failed', reason });
const isLessonSkill = (lesson: Lesson, name: string): boolean => skillName(lesson.topic) === name;

/** What the person is shown under the reply: the sentence, the example, and what the AI reads. */
const noteOf = ({ id, say, example, when, how }: Lesson, state: LessonNoteState): LessonNote => ({ id, state, say, ...(example ? { example } : {}), when, how });

/** The lesson with the person's new words. What a machine checked was the old text, so the evidence is theirs now. */
function reworded(lesson: Lesson, { when, how, say }: LessonChange): Lesson {
  if (typeof when !== 'string' && !how && typeof say !== 'string') return lesson;
  const { failed: _, ...rest } = lesson;
  return {
    ...rest,
    when: typeof when === 'string' ? tidy(when) : lesson.when,
    how: how ? how.map(tidy).filter((text) => text !== '') : lesson.how,
    say: typeof say === 'string' ? tidy(say) : lesson.say,
    checked: { kind: 'person' },
    failures: 0,
  };
}

function inState(lesson: Lesson, state: LessonState | null | undefined): Lesson {
  if (!state) return lesson;
  if (state === 'gone') return { ...lesson, state };
  if (state === 'off' && lesson.state === 'kept') return { ...lesson, state };
  if (state !== 'kept') throw new Fail('error.lesson.refused');
  const { failed: _, ...rest } = lesson;
  return { ...rest, state, failures: 0, ...(lesson.state === 'kept' ? {} : { checked: { kind: 'person' as const } }) };
}

/** The lesson after the person's change; throws the key of why it may not be so. */
function changed(lesson: Lesson, change: LessonChange, others: readonly Lesson[]): Lesson {
  const next = inState(reworded(lesson, change), change.state);
  // The refusals hold for the person's own words and for a yes on a card: nothing that reads as a grant is carried. Turning
  // a lesson off or removing it is never refused, so one a stricter list no longer passes can still go.
  const saysAnew = next.when !== lesson.when || next.how !== lesson.how || next.say !== lesson.say;
  const refusal = next.state === 'kept' || (saysAnew && next.state !== 'gone') ? refused(next) : undefined;
  if (refusal) throw new Fail(refusalKey(refusal));
  if (next.state === 'kept' && lesson.state !== 'kept' && !room(others)) throw new Fail('error.lesson.full');
  return next;
}

/** What stands under the answer after a change: a no takes the card away, an undo leaves one quiet line saying so. */
function noteAfter(lesson: Lesson, was: LessonState): LessonNote | undefined {
  if (lesson.state === 'gone') return was === 'asked' ? undefined : noteOf(lesson, 'undone');
  return noteOf(lesson, lesson.state === 'asked' ? 'asking' : 'learned');
}

/** The new lesson, unless the rule keeps nothing of it: then what that came to. */
function lessonFrom(verdict: Verdict, { topic, when, how, say, example }: Proposal, more: Pick<Lesson, 'id' | 'conversation' | 'at'>): Lesson | LessonOutcome {
  if (verdict.kind === 'refuse') return { result: 'refused', reason: refusalKey(verdict.refusal) };
  if (verdict.kind === 'known') return { result: 'known' };
  const asks = verdict.kind === 'ask';
  return {
    ...more, topic, when, how, say, ...(example === '' ? {} : { example }), state: asks ? 'asked' : 'kept',
    checked: asks ? { kind: 'person' } : verdict.checked, ...(asks ? { why: verdict.why } : {}), uses: 0, passes: 0, failures: 0,
  };
}

/** Whether a tool of the request was given this skill's folder: the whole name, so `learned-tests` is not `learned-test`. */
const opened = (inputs: readonly string[], name: string): boolean => inputs.some((input) => input.split(name).slice(1).some((after) => !/^[A-Za-z0-9-]/.test(after)));

const made = new WeakMap<Services, Lessons>();
/** The engine's one set of lessons: Memory, the Skills list and the retry of a request work on the same, one at a time. */
export function lessonsOf(s: Services): Lessons {
  const known = made.get(s) ?? createLessons(s);
  made.set(s, known);
  return known;
}

function createLessons(s: Services): Lessons {
  const store = trusted(s);
  const skills = lessonSkills(s);
  /** One change of a project's record at a time, from its reading to its saving. */
  const records = keyedMutex();
  const writing = keyedMutex();
  /** The questions under way, by conversation: one at a time for each. */
  const pending = new Map<string, AbortController>();
  const seen = new Map<string, Seen>();
  const reconciled = new Set<string>();
  const later = new Set<Promise<void>>();

  // ---- The record and the skills ----

  const read = (project: string): Promise<readonly Lesson[]> => store.lessons.checked(project);
  const save = async (project: string, lessons: readonly Lesson[]): Promise<void> => {
    await store.lessons.change(project, () => lessons);
  };

  /** Makes the project's folders say what the record says now. It never throws: `list` tells which lessons reach no AI. */
  const sync = async (project: string): Promise<void> => {
    const place: Place | undefined = s.projects.get(project);
    if (!place) return;
    const wanted = () =>
      records.run(project, async () => {
        try {
          const plan = skills.plan(await read(project));
          if (plan.changed) await save(project, plan.lessons);
          return plan.topics;
        } catch {
          return undefined;
        }
      });
    await writing.run(project, () => skills.write(place, wanted)).catch((e: unknown) => s.log(`the lessons' skills were not written: ${reasonOf(e)}`));
  };
  const syncLater = (project: string): void => {
    const work = sync(project).finally(() => later.delete(work));
    later.add(work);
  };

  // ---- The line under the answer ----

  const setNote = (conversation: string, reply: string, note: LessonNote | undefined): void => {
    const message = s.conversations.get(conversation)?.messages.find((m) => m.id === reply);
    if (!message || isDeepStrictEqual(message.lesson, note)) return;
    s.conversations.message(conversation, reply, (m) => {
      if (note) m.lesson = note;
      else delete m.lesson;
    });
    s.turns.show(conversation, reply, true);
  };

  const changeRecord = (project: string, id: string, change: LessonChange, still: (lesson: Lesson) => boolean = () => true): Promise<void> =>
    records.run(project, async () => {
      const lessons = await read(project);
      const lesson = lessons.find((found) => found.id === id && found.state !== 'gone');
      if (!lesson) throw new Fail('error.lesson.gone');
      if (!still(lesson)) return;
      const next = changed(lesson, change, lessons);
      // What the topic's skill says is about to change: the text in use loses its approval before the record says so.
      if (carried(lesson) || carried(next)) await skills.revoke(project, lessons, lesson.topic);
      // One that goes is the newest forgotten record: the oldest are dropped first, so its topic is still there for the folder.
      await save(project, next.state === 'gone' ? [...lessons.filter((l) => l !== lesson), next] : lessons.map((l) => (l === lesson ? next : l)));
      const c = await s.conversations.open(lesson.conversation).catch(() => undefined);
      const reply = c?.messages.find((m) => m.lesson?.id === id)?.id;
      if (reply !== undefined) setNote(lesson.conversation, reply, noteAfter(next, lesson.state));
    });
  /** The skills follow before this answers, also after a change that failed: a damaged record takes its skills out of use. */
  const change: Lessons['change'] = async (project, id, asked) => {
    try {
      await changeRecord(project, id, asked);
    } finally {
      await sync(project);
    }
  };

  // ---- The question ----

  /** The answer is still the last one and nothing runs: what the rule weighs is what is there now. */
  const stillThere = async (conversation: string, reply: string): Promise<Source | undefined> => {
    const source = s.turns.current(conversation) ? undefined : await sourceOf(s, conversation);
    return source?.reply === reply && !s.turns.current(conversation) ? source : undefined;
  };

  const keep = async (conversation: string, proposal: Proposal, asked: Source, byPerson: boolean): Promise<LessonOutcome> => {
    const source = await stillThere(conversation, asked.reply);
    if (!source) return { result: 'nothing' };
    const { project, folder, runs, said } = source;
    const lessons = await read(project).catch(() => undefined);
    if (!lessons) return failedWith('error.memory.read');
    const verdict = await decide(proposal, { runs, said, exists: (path) => existsInside(folder, path) }, lessons, byPerson);
    const lesson = lessonFrom(verdict, proposal, { id: s.newId(), conversation, at: Math.floor(s.clock.now() / 1000) });
    if ('result' in lesson) return lesson;
    if (!roomToPropose(lessons) || (carried(lesson) && !room(lessons))) return failedWith('error.lesson.full');
    if (!(await stillThere(conversation, asked.reply))) return { result: 'nothing' };
    try {
      await save(project, [...lessons, lesson]);
    } catch {
      return failedWith('error.memory.write');
    }
    setNote(conversation, source.reply, noteOf(lesson, carried(lesson) ? 'learned' : 'asking'));
    if (carried(lesson)) syncLater(project);
    return { result: carried(lesson) ? 'learned' : 'asking' };
  };

  /** Asks for one lesson and settles the answer. Throws, before anything is asked, the key of why it cannot be. */
  const propose = async (conversation: string, source: Source, byPerson: boolean): Promise<LessonOutcome> => {
    const stop = new AbortController();
    pending.set(conversation, stop);
    const release = s.conversations.hold(conversation);
    try {
      const earlier = await read(source.project);
      if (!room(earlier) || !roomToPropose(earlier)) throw new Fail('error.lesson.full');
      const answer = await answerTo(s, questionFor(s, conversation, source, earlier, stop.signal));
      // No answer in time is not "nothing new": the person is told the question could not be asked.
      if (answer === null || stop.signal.aborted) return failedWith('error.lesson.unavailable');
      const proposal = parse(answer);
      return proposal ? await records.run(source.project, () => keep(conversation, proposal, source, byPerson)) : { result: 'nothing' };
    } finally {
      release();
      if (pending.get(conversation) === stop) pending.delete(conversation);
    }
  };

  // ---- After a piece of work ----

  /** A session that opened a lesson's skill carried it: the folder's name is in what a tool of this request was given. */
  const countUses = (source: Source, passed: boolean): Promise<void> =>
    records.run(source.project, async () => {
      if (!passed && !source.failed) return;
      const lessons = await read(source.project).catch(() => undefined);
      // A record that cannot be read: its skills leave every session.
      if (!lessons) return syncLater(source.project);
      const inputs = source.inputs();
      const next = lessons.map((lesson) => (carried(lesson) && opened(inputs, skillName(lesson.topic)) ? used(lesson, passed) : lesson));
      if (next.every((lesson, n) => lesson === lessons[n])) return;
      // A lesson two failures turned off is out of use before the record says so; the folder follows.
      const off = new Set(next.filter((lesson, n) => lesson !== lessons[n] && !carried(lesson)).map((lesson) => lesson.topic));
      for (const topic of off) await skills.revoke(source.project, next, topic);
      await save(source.project, next);
      if (off.size > 0) syncLater(source.project);
    });

  /** Notes that this reply was looked at. False when it already was; else whether its request still may get its question. */
  const firstLook = (conversation: string, { request, reply }: Source, teaches: boolean): { mayAsk: boolean } | undefined => {
    const before = seen.get(conversation);
    if (before?.reply === reply) return undefined;
    const asked = before?.request === request && before.asked;
    seen.set(conversation, { request, reply, asked: asked || teaches });
    return { mayAsk: teaches && !asked };
  };

  const afterWork: Lessons['afterWork'] = async (conversation, end) => {
    const newest = s.conversations.get(conversation)?.messages.at(-1)?.id;
    if (newest === undefined || seen.get(conversation)?.reply === newest) return;
    const source = await sourceOf(s, conversation);
    if (!source) return;
    const passed = endedWell(source, end);
    const look = firstLook(conversation, source, passed && source.edited);
    if (!look) return;
    // Once a run for a project in use: what a newer Faber's rules no longer keep, and a change whose write was lost when
    // Faber closed, leave the folder now.
    if (!reconciled.has(source.project)) {
      reconciled.add(source.project);
      syncLater(source.project);
    }
    await countUses(source, passed).catch((e: unknown) => s.log(`the lessons' uses were not counted: ${reasonOf(e)}`));
    // The lessons there already are stay counted; only learning new ones by itself stops.
    if (!look.mayAsk || source.noted || s.switches.off('lessons') || !s.switches.automatic('lessons') || pending.has(conversation)) return;
    const c = s.conversations.get(conversation);
    if (!c || onThisPc(c as Conversation)) return;
    await propose(conversation, source, false).catch((e: unknown) => s.log(`no lesson was asked for: ${reasonOf(e)}`));
  };

  return {
    // A record that cannot be read is an error here, never an empty list: Memory must not say "Nothing yet." over it.
    list: async (project) => {
      const place = projectOf(s, project);
      // Never in the middle of a write: until a change is written the list says that lesson reaches no AI.
      return writing.run(project, async () => {
        const all = await read(project);
        const reaching = await skills.reaching(place, all);
        const lessons = all.filter((lesson) => lesson.state !== 'gone');
        const offered = offeredToGo(lessons);
        const blocked = Object.fromEntries(lessons.filter((lesson) => carried(lesson) && !reaching.has(skillName(lesson.topic))).map((lesson) => [lesson.id, skillName(lesson.topic)]));
        return { lessons, cap: CAP, ...(offered === undefined ? {} : { offered }), ...(Object.keys(blocked).length > 0 ? { blocked } : {}) };
      });
    },
    change: async (project, id, asked) => {
      projectOf(s, project);
      await change(project, id, asked);
    },
    answer: async (conversation, id, yes) => {
      const { projectId } = await s.conversations.open(conversation);
      if (projectId === undefined) throw new Fail('error.conversationGone');
      await change(projectId, id, { state: yes ? 'kept' : 'gone' });
    },
    learn: async (conversation, message) => {
      const busy = (): boolean => s.turns.current(conversation) !== undefined || pending.has(conversation);
      await s.conversations.open(conversation);
      if (busy()) throw new Fail('error.lesson.busy');
      const source = await sourceOf(s, conversation);
      if (busy()) throw new Fail('error.lesson.busy');
      if (source?.reply !== message) throw new Fail('error.lesson.notHere');
      if (source.noted) throw new Fail('error.lesson.already');
      return propose(conversation, source, true);
    },
    afterWork,
    retried: async (conversation, reply) => {
      const c = await s.conversations.open(conversation).catch(() => undefined);
      const note = c?.messages.find((message) => message.id === reply)?.lesson;
      const project = c?.projectId;
      if (project === undefined || !note || note.state === 'undone') return;
      // Looked at in the record's own turn: a yes on its way to the disk is theirs already.
      const faberKept = (lesson: Lesson): boolean => lesson.state === 'asked' || lesson.checked.kind !== 'person';
      await changeRecord(project, note.id, { state: 'gone' }, faberKept).then(() => syncLater(project), (e: unknown) => s.log(`a lesson was not taken back: ${reasonOf(e)}`));
    },
    skillTurn: (project, work) => writing.run(project, work),
    offWithSkill: (project, name) =>
      records.run(project, async () => {
        // A record that cannot be read has no lesson a skill is written from: the skill goes off all the same.
        const lessons = await read(project).catch(() => []);
        if (!lessons.some((lesson) => carried(lesson) && isLessonSkill(lesson, name))) return;
        await save(project, lessons.map((lesson) => (carried(lesson) && isLessonSkill(lesson, name) ? { ...lesson, state: 'off' } : lesson)));
        syncLater(project);
      }),
    skillStaysOff: async (project, name, revision) => {
      if (!name.startsWith(skillName(''))) return false;
      const lessons = await read(project).catch(() => undefined);
      const holds = (lesson: Lesson): boolean => lesson.state === 'kept' || lesson.state === 'off' || (revision !== undefined && (lesson.wrote ?? []).includes(revision));
      return lessons?.some((lesson) => isLessonSkill(lesson, name) && holds(lesson)) ?? true;
    },
    forget: (conversation) => {
      pending.get(conversation)?.abort();
      seen.delete(conversation);
    },
    settled: async () => {
      while (later.size > 0) await Promise.all(later);
    },
    stop: async () => {
      for (const stop of pending.values()) stop.abort();
      while (later.size > 0) await Promise.all(later);
    },
  };
}
