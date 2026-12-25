// What the start card of a conversation takes from the notes, and what the person's own rules protect.
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { KeptDecision } from '../../shared/kept.ts';
import type { LearningKind, MemoryEntry, MemoryList } from '../../shared/store.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { revision } from '../../lib/ids.ts';
import { byteLength, charCount, trim, withoutLast, words } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import { LEARNING, learningAt, namesIn } from './edit.ts';
import { MAX_ENTRIES, STALE, entries } from './entries.ts';
import { MAX_BYTES, Project, READ, REFUSED, holdsFile, orFail, orNone, plainRelative, refused, textOf } from './folder.ts';
import { keptMatches, keptOf } from './kept.ts';
import { readNote } from './scan.ts';
import { updateFaberFile } from './write.ts';

// ---- Taste and lessons ----

/** The hashes of the lines a person approved, for each note. */
export type LearningRecords = Partial<Record<LearningKind, readonly string[]>>;

/** Adds a line the person approved, as an item of its own. Answers the hash to record: without it the line stays a proposal. */
export const appendApproved = async (project: string, kind: LearningKind, approved: string, overTarget: boolean): Promise<string> => {
  const line = trim(approved);
  const item = `- ${line}`;
  const { file, target } = LEARNING[kind];
  const alone = entries(Buffer.from(`${item}\n`), 1);
  if (line === '' || /[\r\n\0]/.test(line) || byteLength(line) > MAX_BYTES - 3 || alone.length !== 1 || alone[0]!.text !== item) throw refused();
  if (!overTarget && byteLength(item) + 1 > target) throw refused();
  await updateFaberFile(project, file, (bytes) => {
    const text = textOf(bytes);
    const end = text.includes('\r\n') ? '\r\n' : '\n';
    // The blank line keeps a paragraph or an open block above from taking the item in.
    const before = text === '' ? '' : `${text}${text.endsWith('\n') ? '' : end}${end}`;
    const next = Buffer.from(before + item + end);
    if (!overTarget && next.length > target) throw refused();
    const start = byteLength(before);
    if (!entries(next, MAX_ENTRIES).some((entry) => entry.start === start && entry.text === item)) throw refused();
    return next;
  });
  return revision(item);
};

const approved = (entry: MemoryEntry, hashes: readonly string[]): boolean => hashes.includes(revision(trim(entry.text)));
/** Marks the approved lines of taste and lessons. What the file says of itself approves nothing. */
export const markLearning = (list: MemoryList, records: LearningRecords): void => {
  for (const file of list.files) {
    const kind = learningAt(file.path);
    if (kind) for (const entry of file.entries) entry.reviewed = approved(entry, records[kind] ?? []);
  }
};
/** The approved lines of taste, read now and not from Memory's list. Lessons have no part of the card. */
export const tasteForCard = async (path: string, records: LearningRecords): Promise<string[]> => {
  const hashes = records.taste ?? [];
  if (!hashes.length) return [];
  using project = await Project.open(path);
  using dir = await orFail(REFUSED, project.dir.under('.faber'));
  const note = await readNote(dir, 'taste.md', '.faber/taste.md', 'faber');
  return note.entries.filter((entry) => approved(entry, hashes)).map((entry) => entry.text);
};

// ---- Decisions ----

type Decision = { body: string; author: MemoryEntry['author']; approval?: ReturnType<typeof keptOf> };
/**
 * The kept decisions still in `.faber/decisions.md`, newest first. With `whole`, only those whose files are all still there. With
 * `lost`, all of them, kept or not.
 */
const keptEntries = async (project: Project, kept: readonly KeptDecision[], whole: boolean, lost = false): Promise<Decision[]> => {
  if (project.private('.faber/decisions.md')) throw refused();
  using dir = await orFail(REFUSED, project.dir.under('.faber'));
  // No entry is shorter than a byte, so this limit takes them all.
  const note = await readNote(dir, 'decisions.md', '.faber/decisions.md', 'faber', MAX_BYTES);
  if (note.tooLarge) throw new Fail(READ);
  const intact = async (record: KeptDecision): Promise<boolean> => {
    if (typeof record === 'string') return true;
    if (record.stale) return false;
    for (const name of record.files ?? []) if (!(await holdsFile(project, name))) return false;
    return true;
  };
  const found: Decision[] = [];
  for (const { body, author } of note.entries.reverse()) {
    if (body === undefined) continue;
    const item = keptOf(body);
    const records = kept.filter((record) => keptMatches(record, item));
    let holds = lost || records.length > 0;
    if (whole) for (const record of records) holds &&= await intact(record);
    if (holds) found.push({ body, author, ...(records.length ? { approval: item } : {}) });
  }
  return found;
};

/** The decisions for the card, the person's own first: its room is small, and the AI's many would push theirs out. */
export const keptForCard = async (path: string, kept: readonly KeptDecision[]): Promise<string[]> => {
  if (!kept.length) return [];
  using project = await Project.open(path);
  const found = await keptEntries(project, kept, true);
  const own = found.filter(({ author }) => author === 'person').map(({ body }) => (body.endsWith(STALE) ? body.slice(0, -STALE.length) : body));
  return [...own, ...found.filter(({ author }) => author !== 'person').map(({ body }) => body)];
};

/** How a rule says "never touch" in the languages of the screen. A decision of any other shape protects nothing. */
const NEVER_TOUCH = [
  'never touch', 'do not touch', "don't touch", 'never edit', 'do not edit', "don't edit", 'never change', 'do not change', "don't change",
  'never modify', 'do not modify', "don't modify",
  'nunca mexa', 'nunca mexer', 'não mexa', 'não mexer', 'nunca altere', 'nunca alterar', 'não altere', 'não alterar', 'nunca edite',
  'nunca editar', 'não edite', 'não editar', 'nunca modifique', 'não modifique',
  'nunca toques', 'no toques', 'nunca toque', 'no toque', 'nunca tocar', 'no tocar', 'nunca modifiques', 'no modifiques', 'nunca edites',
  'no edites', 'nunca cambies', 'no cambies',
  'ne jamais toucher', 'ne touche pas', 'ne touchez pas', 'touche jamais', 'touchez jamais', 'ne jamais modifier', 'ne modifie pas',
  'ne modifiez pas', 'modifie jamais', 'modifiez jamais',
  'nie anfassen', 'nicht anfassen', 'niemals anfassen', 'nie ändern', 'nicht ändern', 'niemals ändern', 'nie bearbeiten',
  'nicht bearbeiten', 'niemals bearbeiten', 'nicht verändern',
];
/** What a permission rule of Claude Code reads as a pattern. */
const PATTERN = /[*?[\]{}()]/;
/** Each path adds two rules to a command line that Windows cuts near 32 KB. */
const MAX_PROTECTED = 32;
const PROTECTED_CHARS = 2048;

/** Whether the path is there with no link on the way, inside the project. */
const reached = async (root: string, name: string): Promise<boolean> => {
  let walked = root;
  for (const part of name.split('/')) {
    walked = join(walked, part);
    if ((await lstat(walked)).isSymbolicLink()) return false;
  }
  const [real, folder] = [await realpath(walked), await realpath(root)];
  return real === folder || real.startsWith(join(folder, '/'));
};

/**
 * The files and folders the person's own kept decisions say never to touch, relative to the project. Only a decision the
 * person both wrote and kept counts, so no agent's note adds or removes one. `lost`: nobody knows what was kept, so all that says
 * it is the person's counts. A line an agent wrote as theirs can only protect more then, and is approved nowhere.
 */
export const protectedRules = async (path: string, kept: readonly KeptDecision[], lost = false) => {
  if (!kept.length && !lost) return [];
  using project = await Project.open(path);
  // A rule holds while its words are kept, even when one of its paths is gone: each is checked by itself.
  const found = await keptEntries(project, kept, false, lost);
  // The rules carry the whole path: a project folder with a pattern in its name would protect something else.
  const folder = path.replace(/^\\\\\?\\/, '');
  if (PATTERN.test(folder)) return [];
  const names = new Map<string, ReturnType<typeof keptOf>[]>();
  for (const { body, author, approval } of found) {
    const said = words(body.toLowerCase().replaceAll('’', "'")).join(' ');
    if (author !== 'person' || !NEVER_TOUCH.some((rule) => said.includes(rule))) continue;
    for (const written of namesIn(body)) {
      const name = withoutLast(trim(written).replace(/^(?:\.\/)+/, ''), '/');
      if (PATTERN.test(name) || !plainRelative(name) || !(await orNone(reached(project.root, name)))) continue;
      const approvals = names.get(name) ?? [];
      if (approval) approvals.push(approval);
      names.set(name, approvals);
    }
  }
  const base = charCount(folder) + 1;
  let used = 0;
  // After damage, a claim in the notes must never crowd a rebuilt approval out of either limit.
  return [...names].sort(([a, left], [b, right]) => Number(!left.length) - Number(!right.length) || byteOrder(a, b))
    .slice(0, MAX_PROTECTED).filter(([name]) => (used += base + charCount(name)) <= PROTECTED_CHARS);
};

export const keptProtected = async (path: string, kept: readonly KeptDecision[], lost = false): Promise<string[]> =>
  (await protectedRules(path, kept, lost)).map(([name]) => name);
