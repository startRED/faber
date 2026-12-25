// Every file a conversation changed, a page at a time. Nothing is guessed: what could not be read in time is said to be
// missing, with where to go on.
import { isUtf8 } from 'node:buffer';
import type { ChangeList, FileChange } from '../../shared/projects.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { inBatches } from '../../lib/batch.ts';
import { byteLength, trim } from '../../lib/text.ts';
import type { WorkCopy } from '../../shared/model.ts';
import { validOid, type Executor } from '../project/git.ts';
import { unchanged } from './cache.ts';
import { plainSize, read, safe } from './files.ts';
import { countLines, entry, exactFile, numstat, page, records, type Entry, type Source } from './records.ts';
import { LIST_BYTES, MAX_FILES, PATH_ARGS, over, reading, requestFor, whole, type Request } from './request.ts';

export const PATCH_BYTES: number = 400 * 1024;
export const FILE_BYTES: number = 4 * 1024 * 1024;
/** Bytes read or compared for the counts of one page. */
const COUNT_BYTES = 4 * 1024 * 1024;
const SOURCES: readonly Source[] = ['index', 'tree', 'untracked'];

async function commitAt(request: Request, root: string, args: readonly string[]): Promise<string | null> {
  const id = trim((await whole(request, root, args, 256))?.toString() ?? '');
  return validOid(id) ? id : null;
}
/** The commit the copy's work is compared with: where it left the person's branch, else what is saved now. */
export async function baseOf(request: Request, copy: WorkCopy): Promise<string | null> {
  const head = await commitAt(request, copy.path, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (head === null) return null;
  for (const candidate of [...(copy.base === undefined ? [] : [copy.base]), 'refs/remotes/origin/HEAD', '@{upstream}', 'refs/heads/main', 'refs/heads/master']) {
    const found = await commitAt(request, copy.path, ['merge-base', 'HEAD', candidate]);
    if (found !== null) return found;
  }
  return head;
}

interface Named extends Entry {
  /** Where its record ends in this page. */
  readonly end: number;
}
interface Reading {
  readonly request: Request;
  readonly root: string;
  /** The commit compared with. */
  readonly from: string;
  readonly files: FileChange[];
  budget: number;
}
/** How far a page got, and whether that is all of it. */
interface Got {
  readonly processed: number;
  readonly complete: boolean;
}

/** New files are counted by reading them, within the budget. */
async function countNew(page_: Reading, names: readonly Named[]): Promise<Got> {
  let processed = 0;
  for (const { path, end } of names) {
    if (over(page_.request)) return { processed, complete: false };
    const limit = Math.min(PATCH_BYTES, page_.budget);
    const bytes = await read(page_.root, path, limit).catch(() => null);
    processed = end;
    if (bytes === null) continue;
    page_.budget = Math.max(0, page_.budget - bytes.length);
    const all = bytes.length <= limit;
    const binary = bytes.includes(0) || (all && !isUtf8(bytes));
    const countsKnown = !binary && all;
    page_.files.push({
      path, added: countsKnown ? countLines(bytes) : 0, removed: 0, binary, countsKnown, tooLarge: !binary && bytes.length > PATCH_BYTES, status: 'added',
    });
  }
  return { processed, complete: true };
}

/** As many names as one git call may take. A name too long for any call is alone in its batch, and `null` stands for its files. */
function batches(names: readonly Named[]): { readonly names: readonly Named[]; readonly fits: boolean }[] {
  const found: { names: Named[]; fits: boolean }[] = [];
  let size = 0;
  for (const name of names) {
    const cost = 2 * byteLength(name.path) + 4;
    const last = found.at(-1);
    if (cost > PATH_ARGS) {
      found.push({ names: [name], fits: false });
      size = PATH_ARGS;
    } else if (last && size + cost <= PATH_ARGS) {
      last.names.push(name);
      size += cost;
    } else {
      found.push({ names: [name], fits: true });
      size = cost;
    }
  }
  return found;
}

/** The files of a batch that git may compare: plain ones, the same file on both sides, within the budget. The large ones go to
 * the list uncounted, unless git knows they were not touched. Null: the time is over. */
async function comparable(page_: Reading, batch: readonly Named[], index: Buffer, tree: Buffer): Promise<string[] | null> {
  const { request, root } = page_;
  const sizes = new Map(records(tree).flatMap((record) => {
    const found = entry(record, 'tree');
    return found ? [[found.path, found.size ?? 0] as const] : [];
  }));
  const allowed: string[] = [];
  const onDisk = await inBatches(batch, ({ path }) => plainSize(root, path));
  for (const [i, { path }] of batch.entries()) {
    if (over(request)) return null;
    const disk = onDisk[i] ?? null;
    if (disk === null || !exactFile(tree, path, 'tree') || !exactFile(index, path, 'index')) continue;
    const old = sizes.get(path) ?? 0;
    const tooLarge = old > FILE_BYTES || disk > FILE_BYTES;
    if (!tooLarge && old + disk <= page_.budget) {
      page_.budget -= old + disk;
      allowed.push(path);
    } else if (!(await unchanged(request, root, path, index, tree))) {
      page_.files.push({ path, added: 0, removed: 0, binary: false, countsKnown: false, tooLarge, status: disk === 0 ? 'deleted' : 'modified' });
    }
  }
  return allowed;
}

async function countTracked(page_: Reading, names: readonly Named[]): Promise<Got> {
  const { request, root, from, files } = page_;
  let processed = 0;
  for (const batch of batches(names)) {
    const end = batch.names.at(-1)?.end ?? processed;
    if (batch.fits) {
      const paths = batch.names.map(({ path }) => path);
      // A tree says the size of each file without reading it, even of one that was deleted.
      const tree = await whole(request, root, ['ls-tree', '-r', '-l', '-z', from, '--', ...paths]);
      const index = tree && (await whole(request, root, ['ls-files', '--stage', '-z', '--full-name', '--', ...paths]));
      const allowed = tree && index && (await comparable(page_, batch.names, index, tree));
      if (!allowed) return { processed, complete: false };
      if (allowed.length) {
        // shortcut: numstat reads tracked paths for names and counts only, never displayed content; nothing reaches the AI or
        // leaves this PC. Racing it requires a process already running as the same user, which could read the file itself, just
        // as with the person's git status. Upgrade to pinned reads if the listing shows content.
        const stats = await reading(request, root, ['diff', '--raw', '--numstat', '-z', '--no-renames', '--no-textconv', '--no-ext-diff', from, '--', ...allowed], LIST_BYTES);
        if (!stats) return { processed, complete: false };
        for (const file of numstat(stats.subarray(0, LIST_BYTES))) files.push(file);
        if (stats.length > LIST_BYTES) return { processed: end, complete: false };
      }
    }
    processed = end;
  }
  return { processed, complete: true };
}

const LISTINGS = (from: string): Readonly<Record<Source, readonly string[]>> => ({
  index: ['ls-files', '--stage', '-z', '--full-name'],
  tree: ['ls-tree', '-r', '-l', '-z', from],
  untracked: ['ls-files', '--others', '--exclude-standard', '-z', '--full-name'],
});

/** `<source>:<bytes into its listing>`. */
function cursorOf(text: string | undefined): [source: number, offset: number] {
  const [, source, offset] = /^\+?([0-2]):\+?(\d{1,15})$/.exec(text ?? '') ?? [];
  return source === undefined ? [0, 0] : [Number(source), Number(offset)];
}

async function listed(request: Request, root: string, from: string, cursor: string | undefined): Promise<ChangeList> {
  const page_: Reading = { request, root, from, files: [], budget: COUNT_BYTES };
  let [source, offset] = cursorOf(cursor);
  let remaining = MAX_FILES;
  let next: string | null = null;
  while (next === null && source < SOURCES.length) {
    const kind = SOURCES[source] ?? 'untracked';
    const bytes = await reading(request, root, LISTINGS(from)[kind], LIST_BYTES, offset);
    if (!bytes) {
      next = `${source}:${offset}`;
      break;
    }
    const { found, used } = page(bytes.subarray(0, LIST_BYTES), remaining);
    remaining -= found.length;
    const names = found.flatMap(({ record, end }) => {
      const name = entry(record, kind);
      return name && safe(name.path) ? [{ ...name, end }] : [];
    });
    const { processed, complete } = kind === 'untracked' ? await countNew(page_, names) : await countTracked(page_, names);
    if (!complete) next = `${source}:${offset + processed}`;
    else if (used < bytes.length || remaining === 0) next = `${source}:${offset + used}`;
    else [source, offset] = [source + 1, 0];
  }
  const sorted = page_.files.sort((a, b) => byteOrder(a.path, b.path));
  return { files: sorted.filter((file, i) => file.path !== sorted[i - 1]?.path), incomplete: next !== null, next };
}

/** One page of what the copy changed, after `cursor`, which an earlier page gave as its `next`. */
export async function listPage(git: Executor, copy: WorkCopy, cursor?: string): Promise<ChangeList> {
  const request = requestFor(git);
  const from = await baseOf(request, copy);
  return from === null ? { files: [], incomplete: true, next: cursor ?? '0:0' } : listed(request, copy.path, from, cursor);
}
