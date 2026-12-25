// What exactly one saved turn changed, whatever the folder holds now. Listing reads the records alone; a patch reads the two
// saved versions of one file and never the folder.
import { byteLength, lines as linesOf } from '../../lib/text.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { Fail } from '../../shared/failure.ts';
import type { AnswerChangePatch, AnswerChanges, FileChange } from '../../shared/projects.ts';
import { utf8 } from '../../store/fault.ts';
import { safe } from '../changes/files.ts';
import { type Image, known, type Point, sameBytes, type Snapshot } from './records.ts';
import { Restorer } from './restore.ts';

const FILES_PER_PAGE = 50;
const LINES_PER_PAGE = 200;
const PAGE_BYTES = 128 * 1024;
const TEXT_BYTES = 2 * 1024 * 1024;
const TEXT_LINES = 20_000;
const LINE_BYTES = 16_384;
/** Comparisons one diff may take: past it, the two versions have too little in common to be worth showing. */
export const DIFF_WORK = 1_000_000;

export type Edit = readonly [sign: ' ' | '+' | '-', line: string];
type Changed = readonly [path: string, before: Image | null, after: Image | null];

const unavailable = (): Fail => new Fail('error.rewind.unavailable');
const tooBig = (...images: readonly (Image | null)[]): boolean => images.some((image) => image !== null && image.bytes > TEXT_BYTES);
const emptyPatch = (more: Partial<AnswerChangePatch>): AnswerChangePatch => ({ lines: [], total: 0, binary: false, tooLarge: false, ...more });

export class Reviewer extends Restorer {
  /** Closed points whose record is not on the disk yet: nothing of them is shown. */
  protected readonly publishing = new Set<string>();

  #reviewed(conversation: string, message: string): Point {
    const point = this.pointOf(conversation, message);
    if (!point) throw unavailable();
    return point;
  }
  reviewMatches(conversation: string, message: string, id: string): boolean {
    return this.pointOf(conversation, message)?.info.id === id;
  }
  review(conversation: string, message: string, offset: number): AnswerChanges {
    const point = this.#reviewed(conversation, message);
    const { info, after, folder } = point;
    const pending = this.publishing.has(info.id);
    const sealed = info.sealed && after !== null && !pending;
    // Earlier versions did not say whether other turns ran at the same time: those left the very same files.
    const alike = (other: Point): boolean => other.info.id !== info.id && other.folder === folder && after !== null && other.after !== null && sameSnapshot(after, other.after);
    const shared = point.unknown_author || (point.review_shared ?? [...this.points.values()].some(alike));
    const coverage = { ...info.coverage, incomplete: info.coverage.incomplete || !sealed, unavailable: info.coverage.unavailable || (!sealed && !this.active.has(info.id) && !pending) };
    const files = sealed ? changedIn(point) : [];
    return { files: files.slice(offset, offset + FILES_PER_PAGE).map(rowOf), total: files.length, coverage, sealed, shared };
  }
  async reviewPatch(conversation: string, message: string, path: string, offset: number): Promise<AnswerChangePatch> {
    const point = this.#reviewed(conversation, message);
    if (!point.info.sealed || !point.after || this.publishing.has(point.info.id)) throw unavailable();
    const found = changedIn(point).find(([name]) => name === path);
    if (!found) throw unavailable();
    const [, before, after] = found;
    if (before && after && sameBytes(before, after)) return emptyPatch({ notice: 'answerChanges.properties' });
    if (!before && after?.bytes === 0) return emptyPatch({ notice: 'answerChanges.emptyAdded' });
    if (!after && before?.bytes === 0) return emptyPatch({ notice: 'answerChanges.emptyDeleted' });
    if (tooBig(before, after)) return emptyPatch({ tooLarge: true });
    const texts: string[] = [];
    for (const image of [before, after]) {
      const text = textOf(image ? await this.blob(point.folder, image) : new Uint8Array());
      if (text === null) return emptyPatch({ binary: true });
      texts.push(text);
    }
    const [old = '', now = ''] = texts;
    if (tooDense(old) || tooDense(now)) return emptyPatch({ tooLarge: true });
    const all = savedDiff(path, before !== null, after !== null, old, now);
    if (!all) return emptyPatch({ tooLarge: true });
    let bytes = 0;
    const page = all.slice(offset, offset + LINES_PER_PAGE);
    const end = page.findIndex((line) => (bytes += byteLength(line)) > PAGE_BYTES);
    return emptyPatch({ lines: end < 0 ? page : page.slice(0, end), total: all.length });
  }
}

const textOf = (bytes: Uint8Array): string | null => {
  try {
    const text = utf8(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
};
const tooDense = (text: string): boolean => {
  const all = linesOf(text);
  return all.length > TEXT_LINES || all.some((line) => byteLength(line) > LINE_BYTES);
};
const rowOf = ([path, before, after]: Changed): FileChange => ({
  path, added: 0, removed: 0, binary: false, countsKnown: false, tooLarge: tooBig(before, after), status: !before ? 'added' : !after ? 'deleted' : 'modified',
});
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && a.isSubsetOf(b);
const sameSnapshot = (a: Snapshot, b: Snapshot): boolean =>
  a === b ||
  (a.complete === b.complete && sameSet(a.absent, b.absent) && sameSet(a.skipped, b.skipped) && sameSet(a.excluded, b.excluded) && a.files.size === b.files.size &&
    [...a.files].every(([name, one]) => {
      const other = b.files.get(name);
      return other !== undefined && sameBytes(one, other) && one.protection === other.protection && one.identity === other.identity;
    }));
/** The files that differ, of those both sides can tell about. */
function changedIn({ before, after }: Point): Changed[] {
  if (!after) return [];
  return [...new Set([...before.files.keys(), ...after.files.keys()])].sort(byteOrder).flatMap((path): Changed[] => {
    if (!safe(path)) return [];
    const [old, now] = [known(before, path), known(after, path)];
    if (old === undefined || now === undefined || (sameBytes(old, now) && old?.protection === now?.protection)) return [];
    return [[path, old, now]];
  });
}

const CONTEXT = 3;
/** Each line with its own end: a last line without one is shown as such. */
const wholeLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const ESCAPED: Readonly<Record<string, string>> = { '\t': '\\t', '\n': '\\n', '\r': '\\r', '"': '\\"', '\\': '\\\\' };
/** A name with control characters is quoted, so that it stays one line. */
const label = (name: string): string =>
  /\p{Cc}/u.test(name) ? `"${name.replace(/[\p{Cc}"\\]/gu, (sign) => ESCAPED[sign] ?? `\\u{${(sign.codePointAt(0) ?? 0).toString(16)}}`)}"` : name;

/** Null: it would take too long. */
function savedDiff(path: string, before: boolean, after: boolean, oldText: string, newText: string): string[] | null {
  const [old, now] = [wholeLines(oldText), wholeLines(newText)];
  const shorter = Math.min(old.length, now.length);
  let prefix = 0;
  while (prefix < shorter && old[prefix] === now[prefix]) prefix++;
  let suffix = 0;
  while (suffix < shorter - prefix && old[old.length - 1 - suffix] === now[now.length - 1 - suffix]) suffix++;
  const [oldEnd, newEnd] = [old.length - suffix, now.length - suffix];
  const middle = shortestEdits(old.slice(prefix, oldEnd), now.slice(prefix, newEnd), Math.max(0, DIFF_WORK - old.length - now.length));
  if (!middle) return null;
  const start = Math.max(0, prefix - CONTEXT);
  const same = (lines: readonly string[]): Edit[] => lines.map((line) => [' ', line]);
  const edits = [...same(old.slice(start, prefix)), ...middle, ...same(old.slice(oldEnd, oldEnd + CONTEXT))];
  const changed = edits.flatMap(([sign], index) => (sign === ' ' ? [] : [index]));
  const [first] = changed;
  if (first === undefined) return [];
  const spans: { from: number; last: number }[] = [{ from: first, last: first }];
  for (const index of changed) {
    const open = spans.at(-1);
    if (!open || index - open.last > 2 * CONTEXT + 1) spans.push({ from: index, last: index });
    else open.last = index;
  }
  const lines = [`--- ${label(before ? `a/${path}` : '/dev/null')}`, `+++ ${label(after ? `b/${path}` : '/dev/null')}`];
  let position = 0;
  let [oldLine, newLine] = [start + 1, start + 1];
  const pass = ([sign]: Edit): void => {
    if (sign !== '+') oldLine++;
    if (sign !== '-') newLine++;
  };
  for (const { from, last } of spans) {
    const [begin, end] = [Math.max(0, from - CONTEXT), Math.min(edits.length, last + CONTEXT + 1)];
    edits.slice(position, begin).forEach(pass);
    const hunk = edits.slice(begin, end);
    const [had, has] = [hunk.filter(([sign]) => sign !== '+').length, hunk.filter(([sign]) => sign !== '-').length];
    lines.push(`@@ -${had === 0 ? oldLine - 1 : oldLine},${had} +${has === 0 ? newLine - 1 : newLine},${has} @@`);
    for (const edit of hunk) {
      const [sign, text] = edit;
      if (text.endsWith('\n')) lines.push(sign + text.slice(0, -1));
      else lines.push(sign + text, '\\ No newline at end of file');
      pass(edit);
    }
    position = end;
  }
  return lines;
}

/** The fewest edits that make `now` out of `old` (Myers). Null once it took more than `budget` comparisons. */
export function shortestEdits(old: readonly string[], now: readonly string[], budget: number): Edit[] | null {
  if (old.length === 0) return now.map((line) => ['+', line]);
  if (now.length === 0) return old.map((line) => ['-', line]);
  /** By depth: how far into `old` each diagonal came. */
  const trace: Int32Array[] = [];
  const at = (row: Int32Array | undefined, index: number): number => row?.[index] as number;
  /** Whether the best way to this diagonal adds a line, or takes one away. */
  const adds = (previous: Int32Array | undefined, index: number, depth: number): boolean => index === 0 || (index < depth && at(previous, index - 1) < at(previous, index));
  let work = 0;
  for (let depth = 0; depth <= old.length + now.length; depth++) {
    const row = new Int32Array(depth + 1);
    const previous = trace.at(-1);
    trace.push(row);
    for (let index = 0; index <= depth; index++) {
      if (++work > budget) return null;
      let x = depth === 0 ? 0 : adds(previous, index, depth) ? at(previous, index) : at(previous, index - 1) + 1;
      let y = x - (2 * index - depth);
      while (x < old.length && y < now.length) {
        if (++work > budget) return null;
        if (old[x] !== now[y]) break;
        x++;
        y++;
      }
      row[index] = x;
      if (x >= old.length && y >= now.length) return walkedBack(old, now, trace, adds);
    }
  }
  return null;
}
function walkedBack(old: readonly string[], now: readonly string[], trace: readonly Int32Array[], adds: (previous: Int32Array | undefined, index: number, depth: number) => boolean): Edit[] {
  const edits: Edit[] = [];
  let [x, y] = [old.length, now.length];
  const back = (toX: number, toY: number): void => {
    while (x > toX && y > toY) {
      edits.push([' ', old[--x] as string]);
      y--;
    }
  };
  for (let depth = trace.length - 1; depth > 0; depth--) {
    const index = (x - y + depth) / 2;
    const previous = trace[depth - 1] as Int32Array;
    const insert = adds(previous, index, depth);
    const fromX = previous[insert ? index : index - 1] as number;
    const fromY = fromX - (x - y + (insert ? 1 : -1));
    back(fromX, fromY);
    edits.push(insert ? ['+', now[fromY] as string] : ['-', old[fromX] as string]);
    [x, y] = [fromX, fromY];
  }
  back(0, 0);
  return edits.reverse();
}
