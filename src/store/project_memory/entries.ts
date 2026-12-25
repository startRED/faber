// The notes Faber shows as a list: which files they are, how big each should stay, and the entries of one.
import type { MemoryEntry, MemoryFile } from '../../shared/store.ts';
import { asciiLower, isBlank, trim, trimEnd, withoutLineEnd } from '../../lib/text.ts';
import { credentialPiece } from '../permissions/places.ts';
import { topSpans } from '../../lib/markdown.ts';

export const MAX_ENTRIES = 4096;
/** What Faber adds to a note that names a file which is gone. */
export const STALE = ' (stale?)';

export const excludedPart = (part: string, allowClaude: boolean): boolean => {
  const lower = asciiLower(part);
  if (allowClaude && lower === '.claude') return false;
  return ['.git', '.codex', '.gemini', '.obsidian', '.trash'].includes(lower) || credentialPiece(lower);
};

const NOTES = ['decisions', 'decisions-old', 'taste', 'plans', 'recipes', 'learning', 'memory', 'rules', 'lessons', 'tasks', 'notes'];
const kindOf = (part: string): string => part.replace(/(?<!\.md)(?:\.md)+$/, '');

/** Whose note a path of the project is; undefined for any other file. */
export const source = (path: string): MemoryFile['source'] | undefined => {
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || /[\\:\0]/.test(p) || excludedPart(p, true))) return undefined;
  const name = parts.at(-1)!;
  const faber = parts.findIndex((p) => asciiLower(p) === '.faber');
  if (faber >= 0) {
    const kind = parts[faber + 1];
    if (parts[faber] !== '.faber' || kind === undefined || parts.some((p) => excludedPart(p, false))) return undefined;
    return name.endsWith('.md') && NOTES.includes(kindOf(kind)) ? 'faber' : undefined;
  }
  const claude = parts.findIndex((p) => asciiLower(p) === '.claude');
  if (claude >= 0) return parts[claude] === '.claude' && claude + 2 === parts.length && name === 'CLAUDE.md' ? 'claude' : undefined;
  if (name === 'CLAUDE.md' || name === 'CLAUDE.local.md') return 'claude';
  return name === 'AGENTS.md' || name === 'AGENTS.override.md' ? 'codex' : undefined;
};

/** The list whose entries carry an author: `.faber/decisions.md`, or a file under `.faber/decisions/`. */
export const isDecisions = (path: string): boolean => {
  const parts = path.split('/');
  const at = parts.indexOf('.faber');
  return at >= 0 && ['decisions', 'decisions-old'].includes(kindOf(parts[at + 1] ?? ''));
};

/**
 * The mark that closes a decision, `[by AI]` or `[by person]` in any case and spacing, and where it opens. `[by AI,
 * reviewed]` of an older version is still a mark, but only its author counts: a review in the file is one anyone could
 * forge. Anything else at the end is the person's own words.
 */
export const mark = (text: string): { open: number; author: 'ai' | 'person' } | undefined => {
  const whole = trimEnd(text);
  const open = whole.lastIndexOf('[');
  if (open < 0 || !whole.endsWith(']')) return undefined;
  const [by, review, more] = asciiLower(whole.slice(open + 1, -1)).split(',').map(trim);
  if (!by?.startsWith('by ') || more !== undefined) return undefined;
  const author = trim(by.slice(3));
  if (author === 'person') return review === undefined ? { open, author } : undefined;
  return author === 'ai' && (review === undefined || review === 'reviewed') ? { open, author } : undefined;
};
/** A decision's words without its mark. */
export const unmarked = (text: string): string => {
  const found = mark(text);
  return found ? trimEnd(text.slice(0, found.open)) : text;
};

const LF = 0x0a;
/** The entries of a note, by the bytes they take. Stops one past `limit`, so the caller can tell there are more. */
export const entries = (bytes: Uint8Array, limit: number): MemoryEntry[] => {
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = all[0] === 0xef && all[1] === 0xbb && all[2] === 0xbf ? 3 : 0;
  let line = 1;
  let counted = 0;
  return topSpans(all.subarray(bom))
    .slice(0, limit + 1)
    .map((span) => {
      const start = span.start + bom;
      // An entry owns its last line end, never the blank lines after it.
      let end = start;
      for (let at = start; at < span.end + bom; ) {
        const feed = all.indexOf(LF, at);
        const next = feed < 0 ? span.end + bom : Math.min(feed + 1, span.end + bom);
        if (!isBlank(all.toString('utf8', at, next))) end = next;
        at = next;
      }
      for (; counted < start; counted++) if (all[counted] === LF) line++;
      return { start, end, line, text: withoutLineEnd(all.toString('utf8', start, end)) };
    });
};

const TARGETS: Readonly<Record<string, number>> = { 'rules.md': 3, 'decisions.md': 8, 'taste.md': 1, 'lessons.md': 2, 'notes/index.md': 6 };
/** How many bytes a note should stay under. */
export const noteTarget = (path: string): number | undefined => {
  const at = path.startsWith('.faber/') ? 0 : path.lastIndexOf('/.faber/') + 1;
  if (at === 0 && !path.startsWith('.faber/')) return undefined;
  const name = path.slice(at + '.faber/'.length);
  const folder = name.endsWith('.md') ? /^(tasks|notes)\//.exec(name)?.[1] : undefined;
  const size = Object.hasOwn(TARGETS, name) ? TARGETS[name] : folder && { tasks: 6, notes: 12 }[folder];
  return size ? size * 1024 : undefined;
};
