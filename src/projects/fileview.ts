// A file a reply names (`src/app.ts:42`, a link to it), opened read only at that line (parity P2). Only a plain file inside
// the conversation's folder is read, through the same checks and handles as the changes view: no link, no path outside the
// folder, no protected file.
import type { FileView } from '../shared/projects.ts';
import { missing } from '../lib/files.ts';
import { asciiLower, lines, trim, withoutEnds, withoutLast } from '../lib/text.ts';
import { WINDOWS } from '../store/permissions/path.ts';
import { read, readable, safe } from './changes/files.ts';
import { FILE_BYTES } from './changes/list.ts';
import { PATCH_LINES } from './changes/patch.ts';
import { nativePath } from './project/git.ts';

/** The most lines one view holds, like a patch: a longer file shows the lines around the one asked for. */
export const LINES: number = PATCH_LINES;
/** A zero byte this early says the file is not text. */
const LOOKED_AT = 8_000;

export const failedView = (key: string): FileView => ({ path: '', first: 0, text: '', total: 0, tooLarge: false, binary: false, error: key });

/** A reference split into the file inside the folder and its line. */
export interface FileRef {
  readonly path: string;
  readonly line?: number;
  readonly end?: number;
}

const LINK = /^(\+?\d+)(?:-L*([^]*))?$/;
const RANGE = /^([^]*):(\d{1,9})([-:])(\d{1,9})$/;
const LINE = /^([^]*):(\d{1,9})$/;
/** `path:42`, `path:42:7` (a column), `path:10-20`, `path#L42` and `path#L10-L20`: the path and its line and range end. */
function splitLine(text: string): FileRef {
  const at = text.lastIndexOf('#L');
  const link = at < 0 ? null : LINK.exec(text.slice(at + 2));
  if (link && Number.isSafeInteger(Number(link[1]))) {
    const end = link[2];
    return { path: text.slice(0, at), line: Number(link[1]), ...(end && /^\+?\d+$/.test(end) && Number.isSafeInteger(Number(end)) && { end: Number(end) }) };
  }
  const range = RANGE.exec(text);
  if (range) return { path: range[1] ?? '', line: Number(range[2]), ...(range[3] === '-' && { end: Number(range[4]) }) };
  const line = LINE.exec(text);
  return line ? { path: line[1] ?? '', line: Number(line[2]) } : { path: text };
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** `%20` and the like, from a link's address. Text that is not valid UTF-8 once decoded stays as it was. */
function unescaped(text: string): string {
  if (!text.includes('%')) return text;
  const bytes = Buffer.from(text);
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const hex = bytes.toString('latin1', i + 1, i + 3);
    if (bytes[i] === 0x25 && /^[0-9a-f]{2}$/i.test(hex)) {
      out.push(Number.parseInt(hex, 16));
      i += 2;
    } else out.push(bytes[i] ?? 0);
  }
  try {
    return UTF8.decode(Uint8Array.from(out));
  } catch {
    return text;
  }
}

/** What an absolute path says below `root`; null for another folder. The spelling must be the folder's own, since a disk may
 * tell upper and lower case apart: only a Windows drive letter may differ. */
function below(root: string, path: string): string | null {
  // A name the system holds that is no text would alias another folder once written as one.
  if (!root.isWellFormed()) return null;
  const written = withoutLast(WINDOWS ? nativePath(root).replaceAll('\\', '/') : root, '/');
  // Without its `\\?\` a folder whose name ends in a dot or a space is another folder for Windows.
  if (WINDOWS && written.split('/').some((part) => /[. ]$/.test(part))) return null;
  const head = path.slice(0, written.length);
  const drive = WINDOWS && /^[a-z]:/i.test(written) ? 2 : 0;
  const same = asciiLower(head.slice(0, drive)) === asciiLower(written.slice(0, drive)) && head.slice(drive) === written.slice(drive);
  return same && path[written.length] === '/' ? path.slice(written.length + 1) : null;
}

/** Editing tools report literal filesystem names, not links or line references. */
export function literal(root: string, path: string, allowed: (path: string) => boolean = safe): FileRef | null {
  const text = WINDOWS ? path.replaceAll('\\', '/') : path;
  const inside = /^(?:\/|[a-z]:\/)/i.test(text) ? below(root, text) : text.replace(/^(?:\.\/)+/, '');
  if (inside === null) return null;
  // Windows reads `.GIT/config` and `.env.` as `.git/config` and `.env`, and `GIT~1` as the short name of `.git`: the checks see
  // the name as the disk will, and a short name is never followed.
  const folded = asciiLower(inside);
  if (folded.split('/').some((part) => /[. ]$/.test(part) || /~\d/.test(part)) || !allowed(inside) || !allowed(folded)) return null;
  return { path: inside };
}

/** The file `raw` names inside `root`, or null when it points anywhere else or at a protected file. */
export function parse(root: string, raw: string, allowed: (path: string) => boolean = safe): FileRef | null {
  const { path, ...lines } = named(raw);
  const file = literal(root, path, allowed);
  return file && { ...file, ...lines };
}

/** What a reply wrote, without its marks: `file:`, quotes, and the slash some AIs put before a drive (`/C:/notes.md`). */
function named(raw: string): FileRef {
  const bare = withoutEnds(trim(raw), "`\"'").replace(/^file:\/\//, '');
  const { path, line, end } = splitLine(unescaped(bare));
  const plain = path.replaceAll('\\', '/');
  return { path: WINDOWS ? plain.replace(/^\/(?=[a-z]:\/)/i, '') : plain, ...(line && { line, ...(end !== undefined && { end }) }) };
}

/** A file named by its whole path, as the folder that holds it and its name there: what a person may see outside the
 * conversation's folder. Only on a disk of this PC (a network name would sign the person in to whoever answers it), with the
 * same names refused as inside; the caller still asks whether that folder may be read. */
export function elsewhere(raw: string): { root: string; at: FileRef } | null {
  const { path, ...lines } = named(raw);
  const top = (WINDOWS ? /^[a-z]:\/(?!\/)/i : /^\/(?!\/)/).exec(path)?.[0];
  if (top === undefined || literal(top, path.slice(top.length), readable) === null) return null;
  const cut = path.lastIndexOf('/');
  return { root: path.slice(0, Math.max(cut, top.length)), at: { path: path.slice(cut + 1), ...lines } };
}

/** The file `raw` names, at most `LINES` lines of it around its line. */
export async function view(root: string, raw: string): Promise<FileView> {
  const at = parse(root, raw);
  return at === null ? failedView('error.file.outside') : viewAt(root, at);
}

export async function viewAt(root: string, at: FileRef): Promise<FileView> {
  const empty: FileView = { path: at.path, first: 1, text: '', total: 0, tooLarge: false, binary: false };
  let bytes: Buffer;
  try {
    bytes = await read(root, at.path, FILE_BYTES, readable);
  } catch (e) {
    return { ...empty, error: missing(e) ? 'error.file.missing' : 'error.file.read' };
  }
  if (bytes.length > FILE_BYTES) return { ...empty, tooLarge: true };
  if (bytes.subarray(0, LOOKED_AT).includes(0)) return { ...empty, binary: true };
  const all = lines(bytes.toString());
  const total = all.length;
  const line = at.line !== undefined && at.line <= total ? at.line : undefined;
  const end = line !== undefined && at.end !== undefined && at.end > line ? Math.min(at.end, total) : undefined;
  const start = line !== undefined && total > LINES ? Math.min(Math.max(line - 1 - LINES / 2, 0), total - LINES) : 0;
  return {
    ...empty, first: start + 1, text: all.slice(start, start + LINES).join('\n'), total, ...(line !== undefined && { line }), ...(end !== undefined && { end }),
  };
}
