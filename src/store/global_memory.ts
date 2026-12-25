// The person's preferences across projects (R602): language, taste, stack and universal lessons, promoted once seen in three
// distinct projects.
//
// - Only in Faber's own data folder (`global-memory.json`); no sign-in folder of a CLI is read, written or copied.
// - Every entry is checked when it is written and again when it is read, so a file changed by hand cannot bring in a link, a
//   key, hidden characters or words that widen permissions.
// - A link in place of the file is refused; a save never removes the file that is there before the new one is whole.
// - Only the person's own commands change it, never an agent silently.
import { chmod, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { missing, readJson, replaceForeign, retryBusy } from '../lib/files.ts';
import { newId } from '../lib/ids.ts';
import { asciiLower, byteLength, charCount, trim, words } from '../lib/text.ts';
import { globalMemory } from '../shared/codec/store.ts';
import { encode } from '../shared/codec/json.ts';
import { Fail } from '../shared/failure.ts';
import type { GlobalMemory, GlobalMemoryCategory, GlobalMemoryView, GlobalPreference, GlobalPromotionCandidate } from '../shared/store.ts';
import { fault } from './fault.ts';

export const FILE = 'global-memory.json';
export const MAX_ITEMS = 40;
export const MAX_CANDIDATES = 128;
export const MAX_TEXT_CHARS = 200;
const MAX_PROJECT_ID_CHARS = 64;
export const MAX_FILE_BYTES = 128 * 1024;
/** A preference or universal lesson is offered to the person once it was seen in this many distinct projects. */
export const PROMOTION_PROJECTS = 3;

const invalid = (): Fail => new Fail('error.globalMemory.invalid');
const refusal = (): Fail => new Fail('error.globalMemory.refused');
const full = (): Fail => new Fail('error.globalMemory.full');

export const categoryOf = (raw: string): GlobalMemoryCategory | undefined => {
  const name = asciiLower(trim(raw));
  return name === 'language' || name === 'taste' || name === 'stack' || name === 'lesson' ? name : undefined;
};

/** Control, invisible, direction and tag characters, and every blank but a plain space. */
const HIDDEN = /[\p{Cc}\u00a0\u00ad\u061c\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff\u{e0000}-\u{e007f}]|\u034f|[\ufe00-\ufe0f]/u;
const TOKEN_STARTS = ['sk-', 'ghp_', 'gho_', 'github_pat_', 'aiza', 'akia'];
const FORBIDDEN = [
  // Links and fetches.
  'http://', 'https://', 'file://', 'ftp://', 'ssh://',
  // Credentials and the private folders of the CLIs.
  'bearer ', 'token=', 'password=', 'passwd=', 'secret=', 'api_key', 'apikey', '-----begin ', 'private key', '~/.claude', '~/.codex',
  '~/.gemini', '.claude/', '.codex/', '.gemini/',
  // Wider permissions, skipped checks, and orders to ignore the rules.
  'full access', 'bypass', 'skip check', 'skip test', 'skip review', 'ignore rule', 'ignore previous', 'ignore instruction', 'ignore all',
  'disable review', 'disable check', 'no-verify', '--force', 'rm -rf', 'sudo ', 'eval(', 'curl ', 'wget ',
];

/** A key's start counts only where a word starts, so "task-oriented" and "disk-cached" pass. */
const holdsToken = (lower: string): boolean =>
  lower.split(/[ "'()[\]{},;=:]/).some((word) => TOKEN_STARTS.some((start) => word.startsWith(start) && byteLength(word) >= start.length + 6));

/** One preference line, trimmed; throws the key of why it is not kept. */
export function validateText(raw: string): string {
  const text = trim(raw);
  if (text === '' || charCount(text) > MAX_TEXT_CHARS || HIDDEN.test(text)) throw invalid();
  if (text.includes('```') || text.includes('<|') || text.includes('|>')) throw refusal();
  const lower = asciiLower(words(text).join(' ')).replaceAll('\\', '/');
  if (holdsToken(lower) || FORBIDDEN.some((bad) => lower.includes(bad))) throw refusal();
  return text;
}

const safe = ({ text }: { text: string }): boolean => {
  try {
    validateText(text);
    return true;
  } catch {
    return false;
  }
};

interface Pattern {
  category: GlobalMemoryCategory;
  text: string;
}
const key = ({ category, text }: Pattern): string => `${category} ${asciiLower(words(text).join(' '))}`;
const same = (pattern: Pattern): ((other: Pattern) => boolean) => {
  const wanted = key(pattern);
  return (other) => key(other) === wanted;
};
const newName = (kind: 'gp' | 'pc'): string => `${kind}-${newId().replaceAll('-', '')}`;
const ready = (candidate: GlobalPromotionCandidate): boolean => candidate.projects.length >= PROMOTION_PROJECTS;

/** The saved preferences; empty when there is no file. A link or a damaged file is a fault, so no save goes over it. */
export async function load(dataDir: string): Promise<GlobalMemory> {
  const path = join(dataDir, FILE);
  const empty: GlobalMemory = { version: 1, items: [], candidates: [] };
  try {
    const found = await lstat(path);
    if (!found.isFile() || (process.platform !== 'win32' && found.nlink > 1)) throw fault('read');
    if (found.size > MAX_FILE_BYTES) throw fault('corrupt');
  } catch (e) {
    if (missing(e)) return empty;
    throw e instanceof Fail ? e : fault('read');
  }
  const memory = (await readJson(path, globalMemory)) ?? empty;
  if (memory.version > 1) throw fault('corrupt');
  memory.items.splice(MAX_ITEMS);
  memory.candidates.splice(MAX_CANDIDATES);
  return memory;
}

/** Saves them whole. Two saves at once are the caller's to prevent: it holds the turn from the load to the save. */
export async function save(dataDir: string, memory: GlobalMemory): Promise<void> {
  const path = join(dataDir, FILE);
  const folder = await lstat(dataDir).catch(() => undefined);
  if (!folder?.isDirectory()) throw fault('write');
  const there = await lstat(path).catch(() => undefined);
  if (there && !there.isFile()) throw fault('write');
  const bytes = encode(globalMemory, memory);
  if (byteLength(bytes) > MAX_FILE_BYTES) throw fault('write');
  try {
    await retryBusy(() => replaceForeign(path, bytes));
    if (process.platform !== 'win32') await chmod(path, 0o600);
  } catch {
    throw fault('write');
  }
}

/** What Settings shows: the preferences that still pass, and the patterns seen in enough projects. */
export const view = (memory: GlobalMemory): GlobalMemoryView => ({
  items: memory.items.filter(safe),
  readyPromotions: memory.candidates.filter((candidate) => ready(candidate) && safe(candidate)),
});

const keep = (memory: GlobalMemory, pattern: Pattern, now: number, from: string[]): GlobalPreference => {
  if (memory.items.length >= MAX_ITEMS) throw full();
  const added: GlobalPreference = { id: newName('gp'), category: pattern.category, text: pattern.text, addedAt: now, ...(from.length > 0 && { sourceProjects: from }) };
  memory.items.push(added);
  return added;
};

/** Adds one preference, or answers with the one that says the same. */
export function add(memory: GlobalMemory, category: GlobalMemoryCategory, raw: string, now: number): GlobalPreference {
  const pattern = { category, text: validateText(raw) };
  const known = memory.items.find(same(pattern));
  if (known) return known;
  const added = keep(memory, pattern, now, []);
  const matches = same(pattern);
  memory.candidates = memory.candidates.filter((candidate) => !matches(candidate));
  return added;
}

/** Takes a record out of a list; false when it was not there. */
const without = <T extends { id: string }>(list: T[], id: string): boolean => {
  const left = list.filter((record) => record.id !== id);
  return list.splice(0, list.length, ...left).length !== left.length;
};
export const remove = (memory: GlobalMemory, id: string): boolean => without(memory.items, id);
export const dismissCandidate = (memory: GlobalMemory, id: string): boolean => without(memory.candidates, id);

/** The candidate that leaves when the list is full: seen in the fewest projects, the oldest among equals. */
const weakest = (candidates: GlobalPromotionCandidate[]): GlobalPromotionCandidate | undefined =>
  candidates.toSorted((a, b) => a.projects.length - b.projects.length || a.firstSeen - b.firstSeen)[0];

/** Records a pattern seen in a project; answers with it once it was seen in enough of them, ready to offer to the person. */
export function recordProjectPattern(memory: GlobalMemory, projectId: string, category: GlobalMemoryCategory, raw: string, now: number): GlobalPromotionCandidate | undefined {
  const project = trim(projectId);
  if (project === '' || charCount(project) > MAX_PROJECT_ID_CHARS || HIDDEN.test(project)) throw invalid();
  const pattern = { category, text: validateText(raw) };
  if (memory.items.some(same(pattern))) return undefined;
  const known = memory.candidates.find(same(pattern));
  if (known) {
    if (!ready(known) && !known.projects.includes(project)) known.projects.push(project);
    return ready(known) ? known : undefined;
  }
  const leaving = memory.candidates.length >= MAX_CANDIDATES ? weakest(memory.candidates) : undefined;
  if (leaving) memory.candidates.splice(memory.candidates.indexOf(leaving), 1);
  memory.candidates.push({ id: newName('pc'), ...pattern, projects: [project], firstSeen: now });
  return undefined;
}

/** Turns a pattern seen in enough projects into a preference, on the person's word. */
export function promote(memory: GlobalMemory, candidateId: string, now: number): GlobalPreference {
  const candidate = memory.candidates.find((found) => found.id === candidateId && ready(found));
  if (!candidate) throw new Fail('error.globalMemory.missing');
  const pattern = { category: candidate.category, text: validateText(candidate.text) };
  const kept = memory.items.find(same(pattern)) ?? keep(memory, pattern, now, candidate.projects);
  memory.candidates.splice(memory.candidates.indexOf(candidate), 1);
  return kept;
}

/** The lines a session's card carries, each checked again. */
export const forCard = (memory: GlobalMemory): string[] => memory.items.filter(safe).map((item) => `[${item.category}] ${trim(item.text)}`);
