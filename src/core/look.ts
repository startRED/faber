// Look around after a fix. A turn that went from red to green fixed something: a check failed, the work changed, and the
// last check passed. The same kind of mistake often lives in other places, so such a reply is marked for the offer to look
// for it there; the person decides, and nothing runs until they do. The mirror of the step up (`nudge`): the same rules for
// a check and an edit, and the two never hold together. Pure functions over a finished message, and one bounded read.
import { type Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { LookOffer, Message, ToolUse } from '../shared/model.ts';
import { command, edited, isCheck, isSource } from './nudge.ts';
import { byCodePoint, charCount as count, lines, trim } from '../lib/text.ts';

/** Places one offer names at most. */
export const MOST_PLACES = 8;
/**
 * A removed text found in more places than this is a common line (an import, a closing brace with a comment), not a mistake
 * that spread: it is dropped.
 */
const COMMON = 8;
/**
 * Removed texts looked for at most, and the most lines one change may remove and still count: a fix is small, a rewrite is
 * not a mistake to look for elsewhere.
 */
const MOST_NEEDLES = 5;
const MOST_REMOVED = 10;
/** A removed text shorter than this, once trimmed, matches too much to mean anything. */
const SHORTEST = 12;

/**
 * The bounds of the read that looks for removed text: files read, names looked at (folders included, so a tree of empty
 * folders ends too), bytes read, the largest file read, and milliseconds.
 */
export interface Limits {
  files: number;
  entries: number;
  bytes: number;
  fileBytes: number;
  time: number;
}

export const AFTER_TURN: Readonly<Limits> = { files: 2_000, entries: 20_000, bytes: 8 << 20, fileBytes: 512 << 10, time: 300 };

/** Folders never read: version control, dependencies and build output, where a match says nothing about the work. */
const SKIP = ['node_modules', 'target', 'dist', 'build', 'out', 'vendor', '__pycache__', 'venv', 'coverage'];

/**
 * What a finished turn offers, if anything: only a turn that ended done, where some check failed, the work changed, and the
 * same command passed after that change; every command that failed in the turn ended green, the last check passed, no code
 * changed after it, and its closing box asks nothing (one question at a time). A command is its whole line, so a failure
 * rerun narrower (`cargo test` then `cargo test --lib`) stays red and nothing is offered: quiet beats wrong.
 */
export function of(m: Message): LookOffer | null {
  if (m.status !== 'done' || m.wrapUp?.ask !== undefined) return null;
  const tools = m.tools ?? [];
  // A declined check never ran, so it neither failed nor passed.
  const runs = tools.flatMap((t, at) => {
    const line = isCheck(t) && !t.declined ? command(t) : null;
    return line === null ? [] : [{ at, line: trim(line), ok: t.ok }];
  });
  const last = runs.at(-1);
  if (!last) return null;
  const endsGreen = (line: string): boolean => runs.findLast((r) => r.line === line)?.ok === true;
  if (last.ok !== true || runs.some((r) => r.ok === false && !endsGreen(r.line))) return null;
  // A refused edit (ok = false) changed nothing.
  const changed = (t: ToolUse): boolean => t.ok !== false && edited(t).length > 0;
  const fixed = runs
    .filter((r) => r.ok === false)
    .some((failed) => {
      const change = tools.findIndex((t, at) => at > failed.at && changed(t));
      return change >= 0 && runs.some((r) => r.at > change && r.line === failed.line && r.ok === true);
    });
  const unchecked = tools.slice(last.at + 1).some((t) => changed(t) && edited(t).some(isSource));
  return fixed && !unchecked ? { reason: 'look.fixed' } : null;
}

/**
 * The texts the reply's applied changes removed: the lines of Claude's `Edit` and `MultiEdit` `old_string` and of Codex's
 * `fileChange` diffs (`-` lines) that the same change did not keep, trimmed, at least `SHORTEST` characters with a letter or
 * digit, from changes that removed at most `MOST_REMOVED` lines. A line inside a longer `old_string` counts whole, so a
 * fragment the agent changed inside a line is found where the same fragment is a line's part elsewhere.
 */
export function removed(m: Message): string[] {
  const applied = (m.tools ?? []).filter((t) => t.ok === true && !t.declined).map(pairs);
  // A text the same reply wrote anywhere was moved, not removed: finding it again says nothing.
  const added = applied.flat().map(([, after]) => after);
  const found: string[] = [];
  for (const [before, after] of applied.flat()) {
    const kept = new Set(lines(after).map(trim));
    const gone = lines(before)
      .map(trim)
      .filter((l) => l !== '' && !kept.has(l));
    if (gone.length > MOST_REMOVED) continue;
    for (const line of gone) {
      if (count(line) >= SHORTEST && /[\p{Alphabetic}\p{N}]/u.test(line) && !added.some((a) => a.includes(line)) && !found.includes(line)) {
        found.push(line);
      }
    }
  }
  return found.slice(0, MOST_NEEDLES);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const field = (value: unknown, key: string): unknown => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The (removed, kept) text of each change a tool made. */
function pairs(tool: ToolUse): [string, string][] {
  const input = tool.input;
  const change = (from: unknown): [string, string] => [text(field(from, 'old_string')), text(field(from, 'new_string'))];
  if (tool.name === 'Edit') return [change(input)];
  if (tool.name === 'Write') return [['', text(field(input, 'content'))]];
  if (tool.name === 'MultiEdit') {
    const edits = field(input, 'edits');
    return Array.isArray(edits) ? edits.map(change) : [];
  }
  if (tool.name !== 'fileChange') return [];
  const changes: unknown[] = Array.isArray(input)
    ? input
    : isObject(input)
      ? Object.keys(input)
          .sort(byCodePoint)
          .map((path) => input[path])
      : [];
  return changes.flatMap((c): [string, string][] => {
    const diff = field(c, 'diff');
    if (typeof diff !== 'string') return [];
    const side = (sign: string, other: string): string =>
      lines(diff)
        .filter((l) => l.startsWith(sign) && !l.startsWith(other))
        .map((l) => l.slice(1))
        .join('\n');
    return [[side('-', '---'), side('+', '+++')]];
  });
}

/** A `path:line` sorted by path, then by line as a number. */
function natural(a: string, b: string): number {
  const split = (place: string): [string, number] => {
    const at = place.lastIndexOf(':');
    return [place.slice(0, at), Number(place.slice(at + 1))];
  };
  const [x, i] = split(a);
  const [y, j] = split(b);
  return byCodePoint(x, y) || i - j;
}

/**
 * Where the removed texts still are under `root`, as `path:line` with `/` between folders, sorted by path: at most
 * `MOST_PLACES`, a text found in more than `COMMON` places dropped. Hidden folders and those in `SKIP` are never read, nor a
 * file over `fileBytes`, one that is not a plain file or not UTF-8 text, or one past the bounds; a read that hits a bound
 * keeps what it found.
 */
export async function search(
  root: string,
  needles: readonly string[],
  limits: Readonly<Limits>,
  now: () => number = () => performance.now(),
): Promise<string[]> {
  if (needles.length === 0) return [];
  const start = now();
  const late = (): boolean => now() - start >= limits.time;
  let files = 0;
  let seen = 0;
  let bytes = 0;
  const hits: string[][] = needles.map(() => []);
  const folders = [''];
  walk: while (folders.length) {
    const folder = folders.pop() as string;
    if (seen >= limits.entries || late()) break;
    let entries: Dirent[];
    try {
      entries = await readdir(join(root, folder), { withFileTypes: true });
    } catch {
      continue;
    }
    // A folder is listed no further than the names left, so one huge folder cannot fill memory before a bound.
    entries = entries.slice(0, limits.entries - seen);
    seen += entries.length;
    entries.sort((a, b) => byCodePoint(a.name, b.name));
    for (const entry of entries) {
      if (late()) break walk;
      // A link is never followed: it may lead out of the folder, or round in a circle.
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP.includes(entry.name)) folders.push(path);
        continue;
      }
      // Only a plain file: opening a pipe, socket or device can wait for ever.
      if (!entry.isFile()) continue;
      if (files >= limits.files || bytes >= limits.bytes) break walk;
      let content: string;
      try {
        const size = (await stat(join(root, path))).size;
        if (size > limits.fileBytes) continue;
        files++;
        bytes += size;
        content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(join(root, path)));
      } catch {
        continue;
      }
      if (content.includes('\0')) continue;
      lines(content).forEach((line, at) => {
        needles.forEach((needle, i) => {
          const found = hits[i] as string[];
          if (found.length <= COMMON && line.includes(needle)) found.push(`${path}:${at + 1}`);
        });
      });
    }
  }
  const places = hits
    .filter((h) => h.length <= COMMON)
    .flat()
    .sort(natural);
  return [...new Set(places)].slice(0, MOST_PLACES);
}

/**
 * The offer once the places are known: the red-to-green offer names them, and a reply with none of its own offers
 * `look.sameText` when it ended done with no closing question and no step up (one offer, one question at a time).
 */
export function withPlaces(m: Message, places: readonly string[]): LookOffer | null {
  const named = places.length ? { places: [...places] } : {};
  if (m.look) return { reason: m.look.reason, ...named };
  const quiet = m.status === 'done' && !m.nudge && m.wrapUp?.ask === undefined;
  return quiet && places.length ? { reason: 'look.sameText', ...named } : null;
}
