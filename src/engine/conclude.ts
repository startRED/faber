// A project task that ended with work done and no conclusion, or with one Faber refused, is asked once to close it. The same
// message asks for the project's notes over their size to be folded, and what the person kept is looked for again once that
// was done: a kept decision that is gone is told to the agent with the next message. "Keep going" asks in its own turns.
// It reacts to the end of a turn; the notes are read by the worker. Memory: one number for each note asked about.
import { needsConclusion, resultKind, stoppedShort } from '../core/conversation_state.ts';
import { queueWaits } from '../core/model.ts';
import { command, edited } from '../core/nudge.ts';
import { MAX_ASKS, REFUSED, request, start } from '../core/proof.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { asciiLower, isBlank, takeChars, withoutLast } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, Message } from '../shared/model.ts';
import { type NotesState, notesAbout } from '../store/project_memory.ts';
import type { FoldState, OverNote } from '../store/project_memory/fold.ts';
import { hasOpenPermission } from './wait/rules.ts';
import type { Tools } from './waits/tools.ts';

const CONCLUDE = 'Faber sends this, not the person: your last turn ended without concluding the task. Check what really got done, then end your closing message with the <|faber-wrap-up|> JSON block and the outcome: done only if the whole request is finished and you verified it, blocked if you cannot go on, needs_you if the next move is the person\'s. Say what is not done or not verified. Write your closing message to the person before that block.';
const CLOSE = 'Faber sends this, not the person: your last turn ended without the closing block. The person already has your last message, so do not write it again. If something asked is left that you can do, do it now and then tell the person only what changed. Otherwise answer with the <|faber-wrap-up|> JSON block alone: done only if the whole request is finished and you verified it, blocked if you cannot go on, needs_you if the next move is the person\'s.';
const CORRECT = 'Faber sends this, not the person: your conclusion was not accepted yet. The person already has your last message, so do not write it again. Do only what the reason below asks, then answer with the corrected <|faber-wrap-up|> JSON block alone; put a sentence before it only when something you told the person changed.';
const TIDY = 'Faber sends this, not the person: before closing, tidy the project notes, then end your closing message with the <|faber-wrap-up|> block restating the task\'s outcome and verification.';
const LOST = 'Notice: A decision kept by the person is missing after folding .faber/decisions.md; check and restore it.';
const REASON = 2000;

/**
 * What to say of a missing or refused conclusion when the person already has the closing message and keeps it on screen. The
 * answer to a message Faber sent folds away under the next one: that one is written again, and this answers null.
 */
export const correct = (c: Read): string | null => {
  const request = (start(c as Conversation) ?? -1) + 1;
  const told = (m: Readonly<Message>): boolean => m.role === 'assistant' && !isBlank(m.text.slice(Math.max(0, ...(m.tools ?? []).map((t) => t.at ?? 0))));
  const at = c.messages.findLastIndex(told);
  if (at < request || at < 0) return null;
  if (c.messages[at - 1]?.wake) return null;
  if (c.messages[at]?.conclusionError !== undefined) return CORRECT;
  return at === c.messages.length - 1 ? CLOSE : null;
};
/**
 * Whether this conversation wrote to the note: whoever makes it grow folds it. A reviewer or a question in the same project
 * was sent to read 16 KB of decisions with nothing in them to merge, and said so each time.
 */
const wroteTo = (messages: Read['messages'], path: string): boolean => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return messages.some((m) =>
    m.tools?.some((t) => {
      if (t.declined || t.ok === false) return false;
      if (edited(t).some((file) => file.replaceAll('\\', '/').endsWith(path))) return true;
      const line = command(t);
      return line !== null && line.includes(name) && (/\btee\b|\bsed\b.* -i|\bopen\(|write(?:_text|File|AllText)|(?:Set|Add)-Content/i.test(line) || line.split('>').slice(1).some((to) => (to.trimStart().split(/\s/)[0] ?? '').includes(name)));
    }),
  );
};
/** One request for a missing conclusion, and one after each refusal of its proof, which stop at `MAX_ASKS`. */
const askLeft = (c: Read): boolean => {
  const from = c.messages.findLastIndex((m) => m.role === 'user' && !m.wake && !m.joins);
  const replies = c.messages.slice(from + 1);
  const asked = replies.filter((m) => m.wake?.why === 'wake.conclusion').length;
  if (asked === 0 && !replies.some((m) => m.conclusionRequested)) return true;
  const last = c.messages.at(-1);
  return asked <= MAX_ASKS && !last?.conclusionRequested && (last?.conclusionError?.startsWith(REFUSED) ?? false);
};
const foldText = (notes: readonly OverNote[]): string => {
  const names = notes.map(({ path, size, target }) => `${named(path)} (${(size / 1024).toFixed(1)} KB, target ${Math.floor(target / 1024)} KB)`);
  return `Fold ${names.join(', ')}: merge duplicates and drop what a later line overrides; keep decisions the person kept and move other overridden decisions to .faber/decisions-old.md. The target is a wish, a live item is not: with nothing left to merge, drop nothing and leave the file as it is.`;
};

/** The files of the project this request's editing tools wrote, from its folder. */
const editedIn = (c: Read, folder: string): string[] => {
  const slashed = (path: string): string => path.replaceAll('\\', '/').replace(/^\/\/\?\//, '');
  const root = `${withoutLast(slashed(folder), '/')}/`;
  const files = request(c as Conversation).flatMap((m) => m.tools ?? []).flatMap((t) => (t.declined || t.ok === false ? [] : edited(t))).map(slashed);
  return [...new Set(files.flatMap((file) => {
    if (asciiLower(file).startsWith(asciiLower(root))) return [file.slice(root.length)];
    return /^(?:[a-z]:)?\//i.test(file) ? [] : [file.replace(/^\.\//, '')];
  }))];
};
/** A name from the repository stays on one line, so it adds no instruction of its own. */
const named = (path: string): string => JSON.stringify(path).slice(1, -1);
/** How many notes one message names. */
const MOST_NOTES = 5;
const behindText = (notes: ReturnType<typeof notesAbout>): string => {
  const list = notes.map(({ path, files }) => `${named(path)} (${files.slice(0, 3).map(named).join(', ')})`);
  return `This work changed files these notes are about: ${list.join('; ')}. Read each one and correct only what is no longer true, also in the notes it links to. Where it still holds, leave it as it is.`;
};
const FIRST_MAP = 'This project has no notes, so the next conversation would start blind. With what you already know from this work, write its first map: .faber/notes/index.md, a table of each note and when to read it, and one short note for each subject somebody would otherwise have to rediscover (how the parts work and depend on each other, rules and values, what is planned). Link the notes that depend on each other as [[name]], cite real paths in backticks, and write only what you checked. Two or three notes are enough. Explore nothing new for it.';
/** A first map is worth its message once the work is more than a small touch. */
const WORTH_A_MAP = 3;

interface Around {
  readonly waitsForCommand: (conversation: string) => boolean;
  readonly refusal: (conversation: string) => string | null;
  /** The same, once the folder was looked at. */
  readonly roomRefusal: (conversation: string) => Promise<string | null>;
}
export const conclusionRequests = (s: Services, t: Tools, { waitsForCommand, refusal, roomRefusal }: Around) => {
  /** How long each note was when a fold was last asked: one with nothing left to merge is asked about again once it grew. */
  const asked = new Map<string, number>();
  const due = (project: string, { path, size, target }: OverNote): boolean => size >= (asked.get(`${project} ${path}`) ?? 0) + target / 4;

  /** The notes each conversation was already asked to look at, and the projects asked for a first map. */
  const looked = new Map<string, Map<string, number>>();
  const mapAsked = new Set<string>();
  s.news.on('gone', ({ conversation }) => void looked.delete(conversation));
  /** What the request changed: its editing tools, and what commands did, from the same record as the answer's list of changes. */
  const changedBy = async (c: Read, folder: string): Promise<string[]> => {
    const from = start(c as Conversation);
    const asked = c.messages.slice(from ?? 0).filter((m) => m.role === 'user');
    const seen = await Promise.all(asked.map(async (m) => {
      try {
        return (await s.changes.answerChanges(c.id, m.id, 0)).files.map((file) => file.path);
      } catch {
        return [];
      }
    }));
    return [...new Set([...editedIn(c, folder), ...seen.flat()])];
  };
  /** Whether the notes are this conversation's to look after now. Who started it, when an agent did, keeps them for all its pieces. */
  const keeps = (c: Read | undefined): c is Read => c !== undefined && c.startedBy === undefined && c.messages.at(-1)?.wrapUp?.done === true && s.switches.automatic('foldNotes');
  /** What this request leaves untold in the notes. */
  const untold = (c: Read, changed: readonly string[], project: string, state: NotesState | undefined): { behind: ReturnType<typeof notesAbout>; first: boolean } => {
    const none = { behind: [], first: false };
    if (!state || !keeps(c)) return none;
    const now = request(c as Conversation);
    // A note it was asked about and left as it was still held: it is asked again only once it wrote to it.
    const settled = (path: string): boolean => {
      const at = looked.get(c.id)?.get(path);
      return at !== undefined && !wroteTo(c.messages.slice(at), path);
    };
    const behind = notesAbout(state.notes, changed).filter(({ path }) => !wroteTo(now, path) && !settled(path)).slice(0, MOST_NOTES);
    const first = state.notes.length === 0 && state.own === undefined && !mapAsked.has(project) && changed.filter((file) => !file.startsWith('.faber/')).length >= WORTH_A_MAP;
    return { behind, first };
  };

  const mayAsk = (id: string): boolean => {
    const c = s.conversations.get(id);
    const last = c?.messages.at(-1);
    if (!c || c.area !== 'project' || c.stopped || c.archivedAt !== undefined || c.keepGoing || c.waitingOn || c.compacting || queueWaits(c.queued)) return false;
    // A model on this PC knows neither the closing block nor how Faber keeps its notes.
    if (last?.status !== 'done' || last.vendor === 'local' || hasOpenPermission(c)) return false;
    if (s.turns.current(id) || waitsForCommand(id) || refusal(id) !== null) return false;
    const kind = resultKind(c as Conversation);
    return (kind === 'done' || kind === 'unconcluded') && askLeft(c);
  };
  /** What an earlier fold lost of what the person kept. Notes read only in part prove nothing: they are looked at again. */
  /** A note folded since is measured from its new size. */
  const measure = (project: string, { over }: FoldState): void => {
    for (const [key, size] of asked) {
      if (!key.startsWith(`${project} `)) continue;
      const now = over.find((note) => key === `${project} ${note.path}`);
      if (!now) asked.delete(key);
      else if (now.size < size) asked.set(key, now.size);
    }
  };
  const checkFolds = (id: string, folded: readonly Readonly<Message>[], present: FoldState['present']): void => {
    let lost = false;
    folded.forEach((m, i) => {
      const left = present[i];
      if (!left) return;
      lost ||= left.length !== m.foldKept?.length;
      s.conversations.message(id, m.id, (one) => delete one.foldKept);
    });
    const last = s.conversations.get(id)?.messages.at(-1);
    if (lost && last) s.conversations.message(id, last.id, (m) => void (m.foldLost = true));
  };
  const ask = (id: string, state: FoldState | null, project: string, changed: readonly string[]): void => {
    if (!mayAsk(id)) return;
    const c = s.conversations.get(id) as Read;
    const last = c.messages.at(-1) as Readonly<Message>;
    const asks = s.switches.automatic('conclude');
    const conclude = asks && resultKind(c as Conversation) === 'unconcluded' && needsConclusion(c as Conversation);
    const refused = asks ? last.conclusionError : undefined;
    // A member's box that says what stopped it is a conclusion: its lead reads it.
    if (refused === undefined && stoppedShort(last.wrapUp)) return;
    const notes = state && s.switches.automatic('foldNotes') ? state.over.filter((note) => due(project, note) && wroteTo(c.messages, note.path)) : [];
    const { behind, first } = untold(c, changed, project, state?.notes);
    if (!conclude && notes.length === 0 && behind.length === 0 && !first && refused === undefined) return;
    const text = [
      (refused !== undefined || conclude ? correct(c) : null) ?? (conclude ? CONCLUDE : TIDY),
      ...(notes.length > 0 ? [foldText(notes)] : []),
      ...(behind.length > 0 ? [behindText(behind)] : []),
      ...(first ? [FIRST_MAP] : []),
      ...(refused === undefined ? [] : [`The previous conclusion was rejected: ${takeChars(refused, REASON)}. Correct it in the closing block.`]),
    ].join('\n');
    for (const { path, size } of notes) asked.set(`${project} ${path}`, size);
    if (behind.length > 0) looked.set(id, new Map([...(looked.get(id) ?? []), ...behind.map(({ path }) => [path, c.messages.length] as const)]));
    if (first) mapAsked.add(project);
    s.conversations.message(id, last.id, (m) => {
      m.conclusionRequested = true;
      if (notes.length > 0 && state?.kept?.length) m.foldKept = [...state.kept];
    });
    t.send(id, text, { why: 'wake.conclusion' }).catch((e: unknown) => {
      s.log(`a conclusion was not asked for: ${e instanceof Fail ? e.key : 'unknown'}`);
      t.settled(id);
    });
  };
  const look = async (id: string, reply: string, project: string): Promise<void> => {
    const folder = await s.conversations.folder(id);
    const folded = (s.conversations.get(id)?.messages ?? []).filter((m) => m.foldKept?.length);
    const state = await Promise.resolve(s.store.decisions.read(project))
      .then((kept) => s.workers.run('foldState', folder, kept, folded.map((m) => m.foldKept ?? [])))
      .catch(() => null);
    const now = s.conversations.get(id);
    // Nothing is compared for a project with its own documentation and no notes.
    const compares = state?.notes !== undefined && (state.notes.notes.length > 0 || state.notes.own === undefined);
    const changed = compares && keeps(now) ? await changedBy(now, folder) : [];
    const refused = await roomRefusal(id);
    // A Stop, a new message or another folder takes the place of this question.
    if (t.closing() || s.turns.current(id) || s.conversations.get(id)?.messages.at(-1)?.id !== reply || (await s.conversations.folder(id)) !== folder) return;
    if (s.turns.current(id) || s.conversations.get(id)?.messages.at(-1)?.id !== reply) return;
    if (state) {
      measure(project, state);
      checkFolds(id, folded, state.present);
    }
    if (refused === null) ask(id, state, project, changed);
  };

  return {
    /** The conversation's turn ended, and nothing else goes on with it. */
    ended(id: string): void {
      const c = s.conversations.get(id);
      const reply = c?.messages.at(-1)?.id;
      if (c?.area !== 'project' || c.projectId === undefined || reply === undefined || s.switches.off('followUps')) return;
      // A fold already asked for is still checked for what it lost.
      const wanted = (s.switches.automatic('conclude') || s.switches.automatic('foldNotes')) && mayAsk(id);
      if (wanted || c.messages.some((m) => m.foldKept?.length)) look(id, reply, c.projectId).catch(t.lost);
    },
    /** The message on its way, with what a fold lost, said once. */
    withLost(id: string, text: string): string {
      const lost = (s.conversations.get(id)?.messages ?? []).filter((m) => m.foldLost);
      for (const { id: message } of lost) s.conversations.message(id, message, (m) => delete m.foldLost);
      return lost.length > 0 ? `${text}\n${LOST}` : text;
    },
  };
};
