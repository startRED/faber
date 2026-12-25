// What an edit step changed, read from its own input with no model call (R161 step 9): how many lines it added and
// removed, and the first changed lines. The engine keeps this on the step so the screen never needs the whole input.
import { at } from './at.ts';
import type { Change, ChangedLine } from '../shared/model.ts';
import { field, isRecord } from '../lib/json.ts';
import { byCodePoint } from '../lib/text.ts';

export type { Change, ChangedLine };

/** The screen shows four lines and counts the rest, so a few dozen is plenty. */
export const KEPT = 40;
/** The screen clips a line to one row, so a kept line needs no more than this many characters. */
const LINE_CHARS = 200;
/** Past this many lines on a side, a replacement is compared only at its ends: the longest common run is quadratic. */
const COMPARED = 400;

function lines(text: string): string[] {
  if (text === '') return [];
  return text.replaceAll('\r\n', '\n').replace(/\n$/, '').split('\n');
}

const added = (text: string): ChangedLine => ({ added: true, text });
const removed = (text: string): ChangedLine => ({ added: false, text });

/** One replacement as the lines it changed: a line both sides keep, in order, is not a change. */
function replaced(before: string, after: string): ChangedLine[] {
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  if (x.length > COMPARED || y.length > COMPARED) return [...x.map(removed), ...y.map(added)];
  // keep[i][j]: how many lines x[i..] and y[j..] keep in common.
  const keep = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  const kept = (i: number, j: number) => at(at(keep, i), j);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      at(keep, i)[j] = x[i] === y[j] ? kept(i + 1, j + 1) + 1 : Math.max(kept(i + 1, j), kept(i, j + 1));
    }
  }
  const gone: ChangedLine[] = [];
  const came: ChangedLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      i++;
      j++;
    } else if (j < y.length && (i === x.length || kept(i, j + 1) >= kept(i + 1, j))) {
      came.push(added(at(y, j++)));
    } else {
      gone.push(removed(at(x, i++)));
    }
  }
  // Removed lines read before the lines that replace them, as in a diff.
  return gone.concat(came);
}

/** A unified diff's own lines. Its file headers come before the first hunk; inside a hunk every `+`/`-` line is content. */
function diffed(diff: string): ChangedLine[] {
  const all = lines(diff);
  let inHunk = !all.some((l) => l.startsWith('@@'));
  const out: ChangedLine[] = [];
  for (const l of all) {
    if (l.startsWith('@@')) inHunk = true;
    else if (inHunk && (l.startsWith('+') || l.startsWith('-'))) out.push({ added: l.startsWith('+'), text: l.slice(1) });
  }
  return out;
}

/** A map's values in the order the screen walks them: array-index keys first, by number, then the rest sorted. */
function values(o: Record<string, unknown>): unknown[] {
  const index = (k: string) => (/^(0|[1-9]\d{0,9})$/.test(k) && Number(k) < 0xffffffff ? Number(k) : null);
  const sorted = Object.keys(o).sort(byCodePoint);
  const numbered = sorted.filter((k) => index(k) !== null).sort((a, b) => index(a)! - index(b)!);
  return [...numbered, ...sorted.filter((k) => index(k) === null)].map((k) => o[k]);
}

/** One of Codex's file changes: its `diff`, or a value that holds a unified diff or a new file's content. */
function codexChange(change: unknown): ChangedLine[] {
  let inner: unknown[];
  if (Array.isArray(change)) {
    inner = change;
  } else if (isRecord(change)) {
    const diff = field(change, 'diff') ?? field(change, 'unified_diff');
    // A file that is new, or gone, comes as its text: a line that starts with `-` there is no removed line.
    const kind = field(field(change, 'kind'), 'type');
    const whole = typeof diff === 'string' && (kind === 'add' || kind === 'delete') && !/^(?:@@|---) /.test(diff);
    if (whole) return lines(diff).map(kind === 'add' ? added : removed);
    if (typeof diff === 'string') return diffed(diff);
    const content = field(change, 'content');
    if (typeof content === 'string') return lines(content).map(added);
    inner = values(change);
  } else {
    return [];
  }
  return inner.filter(isRecord).flatMap(codexChange);
}

function changedBy(name: string, input: unknown): ChangedLine[] {
  const text = (v: unknown, key: string) => {
    const s = field(v, key);
    return typeof s === 'string' ? s : '';
  };
  const edit = (e: unknown) => replaced(text(e, 'old_string'), text(e, 'new_string'));
  if (name === 'fileChange') {
    if (Array.isArray(input)) return input.flatMap(codexChange);
    return isRecord(input) ? values(input).flatMap(codexChange) : [];
  }
  if (!isRecord(input)) return [];
  if (name === 'Edit') return edit(input);
  if (name === 'Write') return lines(text(input, 'content')).map(added);
  const edits = field(input, 'edits');
  return name === 'MultiEdit' && Array.isArray(edits) ? edits.flatMap(edit) : [];
}

/** The lines an edit step changed. Anything else, or an edit that changed nothing, has none. */
export function of(name: string, input: unknown): Change | null {
  const changed = changedBy(name, input);
  if (changed.length === 0) return null;
  const count = changed.filter((l) => l.added).length;
  const kept = changed.slice(0, KEPT).map((l) => {
    // The limit is in characters: never cut a surrogate pair.
    if (l.text.length <= LINE_CHARS) return l;
    return { added: l.added, text: Array.from(l.text).slice(0, LINE_CHARS).join('') };
  });
  return { added: count, removed: changed.length - count, lines: kept };
}
