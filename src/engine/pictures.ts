// The before and after pictures of a project's answer: the local app pages already known when the answer starts are
// photographed then, and again when it ends. Page n's pictures are `before-<reply>-<n>.jpg` and `after-<reply>-<n>.jpg` in the
// conversation's attachments, named by `pictures-<reply>.json` (`PicturePair`): no address or page text is kept there. They
// only use free space, and a turn never waits for them.
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../contract/ports.ts';
import type { Read, TurnRef } from '../contract/state.ts';
import { ANSWER_PICTURES_DIR, announcedApps, checkBlockedUrl, localAppUrl, MAX_PICTURES_BYTES, pictureRoom } from '../core/browser.ts';
import { frontTab } from '../core/browser/tabs.ts';
import { isCommand } from '../core/stuck.ts';
import { missing, realDisk, replaceFile } from '../lib/files.ts';
import { validId } from '../lib/ids.ts';
import { keyedMutex } from '../lib/mutex.ts';
import type { AnswerPage, PicturePair } from '../shared/engine.ts';

const MAX_PAGES = 3;
const RECENT_MESSAGES = 40;
const CAPTURE = 8_000;
/** The most a record may weigh, checked before it is read: three pages take well under a kilobyte. */
const MAX_RECORD = 64 * 1024;
/** The most records one read of a conversation looks at: its newest answers. */
const MAX_RECORDS = 500;

type Phase = 'before' | 'after';

/** The app pages of a conversation: its tabs, the front one first, then what its latest commands said they serve. */
export const pagesOf = (c: Read, blocked: readonly string[]): string[] => {
  const front = c.browser ? frontTab(c.browser) : null;
  const tabs = [...(front ? [front] : []), ...(c.browser?.tabs ?? [])].flatMap((tab) => localAppUrl(tab.url) ?? []);
  const said = c.messages
    .slice(-RECENT_MESSAGES)
    .reverse()
    .flatMap((m) => (m.tools ?? []).toReversed())
    .filter((t) => t.parent === undefined && !t.declined && isCommand(t.name))
    .flatMap((t) => announcedApps(t.output ?? ''));
  const pages = new Set<string>();
  const origins = new Set<string>();
  for (const [url, own] of [...tabs.map((u) => [u, true] as const), ...said.map((u) => [u, false] as const)]) {
    if (pages.size === MAX_PAGES) break;
    if (checkBlockedUrl(url.href, blocked) !== null || (!own && origins.has(url.origin))) continue;
    url.hash = '';
    origins.add(url.origin);
    pages.add(url.href);
  }
  return [...pages];
};

/** A message's id comes from Faber; an imported one that could name anything outside the folder is refused. */
const safe = (message: string): boolean => /^[A-Za-z0-9_-]{1,80}$/.test(message);
/** A link is not followed: nothing read or written here leads outside the conversation's attachments. */
const plain = async (path: string, folder: boolean): Promise<{ size: number; at: number } | null> => {
  const meta = await lstat(path).catch(() => null);
  return meta && (folder ? meta.isDirectory() : meta.isFile()) ? { size: meta.size, at: meta.mtimeMs } : null;
};
const record = (answers: string, message: string): string => join(answers, `pictures-${message}.json`);

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
/** Throws for a record that is there and is not one. */
const pairsOf = async (path: string): Promise<PicturePair[]> => {
  const meta = await lstat(path).catch((e: unknown) => {
    if (missing(e)) return null;
    throw e;
  });
  if (!meta) return [];
  if (!meta.isFile() || meta.size > MAX_RECORD) throw new Error('not a record of pictures');
  const pairs: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!Array.isArray(pairs)) throw new Error('not a record of pictures');
  return pairs.map((pair: unknown) => {
    const { page, before, after } = (typeof pair === 'object' && pair !== null ? pair : {}) as Record<string, unknown>;
    return { page: textOrNull(page), before: textOrNull(before), after: textOrNull(after) };
  });
};

/** Keeps one picture of page `n` (from one). A slot that is taken stays, and pictures of two pages are never paired. */
async function keep(dir: string, message: string, phase: Phase, n: number, url: string, jpeg: Uint8Array): Promise<void> {
  const answers = join(dir, ANSWER_PICTURES_DIR);
  await mkdir(answers, { recursive: true });
  if (!(await plain(dir, true)) || !(await plain(answers, true))) return;
  const pairs = await pairsOf(record(answers, message));
  while (pairs.length < n) pairs.push({ page: null, before: null, after: null });
  const pair = pairs[n - 1] as PicturePair;
  const page = createHash('sha256').update(url).digest('hex');
  if ((pair.page !== null && pair.page !== page) || pair[phase] !== null) return;
  const name = `${phase}-${message}-${n}.jpg`;
  if (jpeg.length === 0 || !(await pictureRoom(dir, name, jpeg.length, MAX_PICTURES_BYTES, false))) return;
  const staged = join(answers, `${name}.tmp`);
  try {
    await writeFile(staged, jpeg);
    await rename(staged, join(answers, name));
    pair.page = page;
    pair[phase] = name;
    await replaceFile(realDisk, record(answers, message), JSON.stringify(pairs));
  } catch (e) {
    // A picture no record names would take its space for ever.
    await Promise.all([staged, join(answers, name)].map((path) => rm(path, { force: true }).catch(() => {})));
    throw e;
  }
}

/** The pages of one answer that kept a picture. Only the exact names `keep` writes are given back. */
async function answerPages(answers: string, message: string): Promise<AnswerPage[]> {
  const pairs = await pairsOf(record(answers, message)).catch(() => []);
  const kept = async (phase: Phase, n: number, name: string | null): Promise<string | null> =>
    name === `${phase}-${message}-${n}.jpg` && (await plain(join(answers, name), false)) ? name : null;
  const pages = await Promise.all(
    pairs.slice(0, MAX_PAGES).map(async (pair, i) => ({ page: i + 1, before: await kept('before', i + 1, pair.before), after: await kept('after', i + 1, pair.after) })),
  );
  return pages.filter((page) => page.before !== null || page.after !== null);
}

/** `answer_pictures`: every answer whose record in `dir` (a conversation's attachments) kept a picture, by message id. */
export async function answersPages(dir: string): Promise<Record<string, AnswerPage[]>> {
  const answers = join(dir, ANSWER_PICTURES_DIR);
  if (!(await plain(dir, true)) || !(await plain(answers, true))) return {};
  const ids = (await readdir(answers).catch((): string[] => [])).flatMap((name) => /^pictures-(.+)\.json$/.exec(name)?.[1] ?? []).filter(safe);
  const all = await Promise.all(ids.map(async (id) => ({ id, meta: await plain(record(answers, id), false) })));
  const newest = all
    .flatMap(({ id, meta }) => (meta && meta.size <= MAX_RECORD ? [{ id, at: meta.at }] : []))
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
    .slice(0, MAX_RECORDS);
  const read = await Promise.all(newest.map(async ({ id }) => [id, await answerPages(answers, id)] as const));
  return Object.fromEntries(read.filter(([, pages]) => pages.length > 0).sort(([a], [b]) => (a < b ? -1 : 1)));
}

interface Run {
  readonly reply: string;
  readonly pages: readonly string[];
  ended: boolean;
  stop: AbortController;
}
export interface AnswerPictures {
  /** The answer started: its pages as they are now. */
  started(turn: TurnRef): void;
  /** The answer ended: the same pages again. What was not photographed yet before is given up. */
  ended(conversation: string, reply: string): void;
  forget(conversation: string): void;
  close(): void;
}

export const answerPictures = (s: Services): AnswerPictures => {
  const runs = new Map<string, Run>();
  const writes = keyedMutex();
  let closed = false;
  const known = (id: string): boolean => s.conversations.get(id) !== undefined || s.store.conversations.exists(id);

  const captured = async (page: string, stop: AbortSignal): Promise<Uint8Array | null> => {
    const over = Promise.withResolvers<null>();
    const cancel = s.clock.after(CAPTURE, () => over.resolve(null));
    const stopped = (): void => over.resolve(null);
    stop.addEventListener('abort', stopped);
    try {
      return await Promise.race([s.browser.capture(page), over.promise]);
    } finally {
      cancel();
      stop.removeEventListener('abort', stopped);
    }
  };
  const photograph = async (id: string, { reply, pages, stop: { signal } }: Run, phase: Phase): Promise<void> => {
    const dir = join(s.dataDir, 'attachments', id);
    if (!(await pictureRoom(dir, '', 1, MAX_PICTURES_BYTES, false))) return;
    for (const [i, page] of pages.entries()) {
      if (signal.aborted) return;
      const jpeg = await captured(page, signal);
      if (!jpeg) continue;
      await writes.run(id, async () => {
        if (closed || !known(id)) return;
        try {
          await keep(dir, reply, phase, i + 1, page, jpeg);
        } finally {
          // It was removed meanwhile, and its folder came back with this picture.
          if (!known(id)) await rm(dir, { recursive: true, force: true });
        }
      });
    }
  };
  const go = (id: string, run: Run, phase: Phase): void =>
    void photograph(id, run, phase).catch((e: unknown) => s.log(`a picture of an answer was not kept: ${e instanceof Error ? e.message : 'unknown'}`));
  const forget = (id: string): void => {
    runs.get(id)?.stop.abort();
    runs.delete(id);
  };

  return {
    started({ conversation, reply }) {
      if (closed || runs.get(conversation)?.reply === reply) return;
      forget(conversation);
      const c = s.conversations.get(conversation);
      if (!c || c.area !== 'project' || c.temporary || !validId(conversation) || !safe(reply)) return;
      const pages = pagesOf(c, s.store.settings.now().blockedHosts ?? []);
      if (pages.length === 0) return;
      const run: Run = { reply, pages, ended: false, stop: new AbortController() };
      runs.set(conversation, run);
      go(conversation, run, 'before');
    },
    ended(conversation, reply) {
      const run = runs.get(conversation);
      if (closed || run?.reply !== reply || run.ended) return;
      run.ended = true;
      run.stop.abort();
      run.stop = new AbortController();
      go(conversation, run, 'after');
    },
    forget,
    close() {
      closed = true;
      runs.forEach((_, id) => forget(id));
    },
  };
};
