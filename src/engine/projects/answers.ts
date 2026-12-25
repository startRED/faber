// What the answers of a project's conversation left behind: the pictures of its pages before and after each, and the rooms of
// the project they changed. Reads only.
import type { BigIntStats } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { ANSWER_PICTURES_DIR } from '../../core/browser.ts';
import { validId } from '../../lib/ids.ts';
import { field, isRecord } from '../../lib/json.ts';
import { byCodePoint } from '../../lib/text.ts';
import type { AnswerPage, Room } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { AnswerReads } from '../commits.ts';
import type { Changed } from '../rooms.ts';

/** The pages one answer pictures, at most. */
const MAX_PAGES = 3;
/** The most a record may weigh, checked before it is read: three pages take well under a kilobyte. */
const MAX_RECORD_BYTES = 64 * 1024;
/** The most records one read of a conversation looks at: its newest answers. */
const MAX_RECORDS = 500;
/** The newest answers whose changes are read. */
const RECENT_ANSWERS = 20;

/** What is there, read without following it: nothing a link points at is ever read. */
const plain = async (path: string): Promise<BigIntStats | null> => lstat(path, { bigint: true }).catch(() => null);
const isPlainFolder = async (path: string): Promise<boolean> => (await plain(path))?.isDirectory() ?? false;
const isPlainFile = async (path: string): Promise<boolean> => (await plain(path))?.isFile() ?? false;

/** The pages of an answer that kept at least one picture, in page order. Only the exact names Faber writes are given back, so a
 * changed record can never name another file. */
async function answerPages(answers: string, message: string): Promise<AnswerPage[]> {
  let pairs: unknown;
  try {
    pairs = JSON.parse(await readFile(join(answers, `pictures-${message}.json`), 'utf8'));
  } catch {
    return [];
  }
  const name = (pair: unknown, key: string): unknown => field(pair, key) ?? null;
  const known = (pair: unknown): boolean => isRecord(pair) && ['page', 'before', 'after'].every((key) => ['string', 'object'].includes(typeof name(pair, key)) && !isRecord(name(pair, key)));
  if (!Array.isArray(pairs) || !pairs.every(known)) return [];
  const kept = async (prefix: 'before' | 'after', page: number, pair: unknown): Promise<string | null> => {
    const file = `${prefix}-${message}-${page}.jpg`;
    return name(pair, prefix) === file && (await isPlainFile(join(answers, file))) ? file : null;
  };
  const pages = await Promise.all(pairs.slice(0, MAX_PAGES).map(async (pair: unknown, i) => ({ page: i + 1, before: await kept('before', i + 1, pair), after: await kept('after', i + 1, pair) })));
  return pages.filter((page) => page.before !== null || page.after !== null);
}
/** Every answer whose record in `dir` (a conversation's attachments) kept a picture, by message id: one listing, and the newest
 * plain records. */
export async function answersPages(dir: string): Promise<Record<string, AnswerPage[]>> {
  const answers = join(dir, ANSWER_PICTURES_DIR);
  if (!(await isPlainFolder(dir)) || !(await isPlainFolder(answers))) return {};
  const records: { at: bigint; message: string }[] = [];
  for (const name of await readdir(answers).catch((): string[] => [])) {
    const message = /^pictures-([A-Za-z0-9_-]{1,80})\.json$/.exec(name)?.[1];
    const meta = message === undefined ? null : await plain(join(answers, name));
    if (message !== undefined && meta?.isFile() && meta.size <= MAX_RECORD_BYTES) records.push({ at: meta.mtimeNs, message });
  }
  records.sort((a, b) => (a.at === b.at ? byCodePoint(b.message, a.message) : a.at < b.at ? 1 : -1));
  const found: [string, AnswerPage[]][] = [];
  for (const { message } of records.slice(0, MAX_RECORDS)) {
    const pages = await answerPages(answers, message);
    if (pages.length > 0) found.push([message, pages]);
  }
  return Object.fromEntries(found.sort(([a], [b]) => byCodePoint(a, b)));
}
/** By the conversation's file alone: no record is read for it. A missing, empty or unsafe id has none. */
export async function answerPictures(s: Services, id: string): Promise<Record<string, AnswerPage[]>> {
  if (!validId(id) || !(s.conversations.get(id) || s.store.conversations.exists(id))) return {};
  return answersPages(join(s.dataDir, 'attachments', id));
}

/** The newest requests with a rewind point, newest first, with the answer each got. */
function askedIn({ messages }: Read): Omit<Changed, 'files'>[] {
  const newest = messages.findLastIndex((m) => m.role === 'user');
  const out: Omit<Changed, 'files'>[] = [];
  for (let at = messages.length - 1; at >= 0 && out.length < RECENT_ANSWERS; at -= 1) {
    const m = messages[at];
    if (m?.role !== 'user' || !m.rewind || m.rewind.coverage.unavailable) continue;
    const index = messages.findIndex((n, i) => i > at && n.role === 'assistant');
    const reply = messages[index];
    out.push({ message: m.id, newest: at === newest, ...(reply && { answer: { id: reply.id, index } }) });
  }
  return out;
}
/** A part of Faber that is missing says so; anything else that fails is only not there to show. */
const unlessUnported = <T>(otherwise: T) => (e: unknown): T => {
  if (e instanceof Fail && e.key === 'error.host.notPorted') throw e;
  return otherwise;
};
/** The rooms of a project conversation's folder. A chat, or a folder that cannot be read, has none. */
export async function projectRooms(s: Services, id: string): Promise<Room[]> {
  const c = validId(id) ? await s.conversations.open(id).catch(() => undefined) : undefined;
  if (c?.area !== 'project') return [];
  const asked = askedIn(c);
  const folder = await s.conversations.folder(id).catch(unlessUnported(undefined));
  if (folder === undefined) return [];
  const reads = s.changes as AnswerReads;
  const changed: Changed[] = [];
  for (const one of asked) {
    const files = await Promise.resolve().then(() => reads.answerChanges(id, one.message, 0)).then((c) => c.files.map((f) => f.path), unlessUnported([]));
    changed.push({ ...one, files });
  }
  return s.workers.run('rooms', folder, changed, await answerPictures(s, id));
}
