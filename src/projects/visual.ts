// Visual answers (pages, drawings and diagrams) are derived from reply text and from the files a turn wrote; the conversation
// already keeps their history. Which addresses a drawn page may reach is src/desktop/address.ts, its only reader.
import { isUtf8 } from 'node:buffer';
import { Marked, type Token, type Tokens } from 'marked';
import { edited } from '../core/nudge.ts';
import { asciiLower, byteLength, trim, trimEnd, words } from '../lib/text.ts';
import { openRoot } from '../native/index.ts';
import type { ProtectedRoot } from '../native/types.ts';
import type { Message, ToolUse, VisualFile, VisualKind, WebSearch } from '../shared/model.ts';
import type { VisualAnswer, VisualVersion } from '../shared/projects.ts';
import { WINDOWS } from '../store/permissions/path.ts';
import { literal } from './fileview.ts';
import { nativePath } from './project/git.ts';

/** Cached search belongs to the CLI; only the person's live-web choice grants a page network access. */
export const network = (web: WebSearch | undefined): boolean => (web ?? 'live') === 'live';

// ----- Files a turn wrote -----

export const FILE_BYTES: number = 256 * 1024;
export const TURN_BYTES: number = 1024 * 1024;
export const TURN_FILES = 12;
export const CONVERSATION_BYTES: number = 8 * 1024 * 1024;

/** Holds the turn's folder, so nothing swapped into its place later is ever read. None when it is not the folder it names.
 * The caller closes it when the turn ends. */
export async function pin(root: string): Promise<ProtectedRoot | undefined> {
  const pinned = await openRoot(root).catch(() => undefined);
  // Launch removes Windows' canonical prefix for the CLIs. Only that spelling is made equal; the folder is never resolved again.
  if (pinned && (WINDOWS ? nativePath(pinned.path) === nativePath(root) : pinned.path === root)) return pinned;
  pinned?.close();
  return undefined;
}

const KINDS: Record<string, VisualKind> = { html: 'html', htm: 'html', svg: 'svg', mmd: 'mermaid', mermaid: 'mermaid' };
const kindOf = (path: string): VisualKind | undefined => {
  const ending = /[^/]\.([^./]+)$/.exec(path)?.[1];
  return ending !== undefined && Object.hasOwn(KINDS, asciiLower(ending)) ? KINDS[asciiLower(ending)] : undefined;
};

/** A file's text through the pinned, no-link reader; none for one that is empty, too big or no text. */
async function textOf(root: ProtectedRoot, path: string): Promise<string | undefined> {
  try {
    const file = await root.openFile(path);
    try {
      const bytes = await file.read(0, FILE_BYTES + 1);
      const fits = bytes.length > 0 && bytes.length <= FILE_BYTES && !bytes.includes(0) && isUtf8(bytes);
      return fits ? bytes.toString() : undefined;
    } finally {
      file.close();
    }
  } catch {
    return undefined;
  }
}
const size = (files: readonly VisualFile[] | undefined): number => (files ?? []).reduce((sum, { source }) => sum + byteLength(source), 0);

/** Keeps what the editing call `id` left in the files it names, on the message that made it; whether anything was kept. Only
 * a call of the turn itself that succeeded counts. The files are read away from the conversation, whose limits are looked at
 * when they are kept, so two calls that end together never pass them. */
export async function capture(messages: readonly Message[], root: ProtectedRoot, id: string): Promise<boolean> {
  const own = (tool: ToolUse): boolean => tool.id === id;
  const message = messages.findLast((m) => m.tools?.some(own));
  const tool = message?.tools?.find(own);
  if (!message || !tool || message.role !== 'assistant' || tool.ok !== true || tool.declined || tool.parent) return false;
  const found: VisualFile[] = [];
  for (const raw of edited(tool).slice(0, TURN_FILES)) {
    const path = literal(root.path, raw)?.path;
    const kind = path === undefined ? undefined : kindOf(path);
    if (path === undefined || kind === undefined) continue;
    const source = await textOf(root, path);
    if (source !== undefined) found.push({ path, kind, source });
  }
  if (found.length === 0) return false;
  let remaining = CONVERSATION_BYTES - messages.reduce((sum, m) => sum + size(m.visualFiles), 0);
  let used = size(message.visualFiles);
  const kept = message.visualFiles ?? [];
  const before = kept.length;
  for (const file of found) {
    const bytes = byteLength(file.source);
    if (kept.length >= TURN_FILES || bytes > Math.min(TURN_BYTES - used, remaining)) continue;
    if (kept.findLast((old) => old.path === file.path)?.source === file.source) continue;
    used += bytes;
    remaining -= bytes;
    kept.push(file);
  }
  if (kept.length > before) message.visualFiles = kept;
  return kept.length > before;
}

// ----- What the replies hold -----

/** Pure detection shared by every CLI, in the conversation's message order. */
export const detect = (messages: readonly Message[]): VisualAnswer[] => project(messages, () => true);

/** Discovery sends locators, not captured bytes: only the version asked for supplies its saved source. */
export const list = (messages: readonly Message[], selected?: { messageId: string; block: number }): VisualAnswer[] =>
  project(messages, (messageId, block) => selected?.messageId === messageId && selected.block === block);

function project(messages: readonly Message[], whole: (messageId: string, file: number) => boolean): VisualAnswer[] {
  const answers: VisualAnswer[] = [];
  const named = new Map<string, VisualAnswer>();
  const files = new Map<string, VisualAnswer>();
  const add = (known: Map<string, VisualAnswer>, id: string, name: string | undefined, version: VisualVersion): void => {
    const old = name === undefined ? undefined : known.get(name);
    if (old) return void old.versions.push(version);
    const answer: VisualAnswer = { id, ...(name !== undefined && { name }), kind: version.kind, versions: [version] };
    if (name !== undefined) known.set(name, answer);
    answers.push(answer);
  };
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const { block, start, end, kind, source } of blocks(message.text))
      add(named, `${message.id}:${block}`, kind === 'mermaid' ? undefined : title(source), { messageId: message.id, block, start, end, kind, source });
    for (const [index, { path, kind, source }] of (message.visualFiles ?? []).entries())
      add(files, `${message.id}:file:${index}`, path, { messageId: message.id, block: index, start: 0, end: 0, kind, source: whole(message.id, index) ? source : '', file: path });
  }
  return answers;
}

type Block = Pick<VisualVersion, 'block' | 'start' | 'end' | 'kind' | 'source'>;
const markdown = new Marked({ gfm: false });
const FENCE = /^( {0,3})(`{3,}|~{3,})/;
const kindSaid = (language: unknown): VisualKind | undefined => {
  const said = words(typeof language === 'string' ? language : '')[0];
  return said === 'html' || said === 'svg' || said === 'mermaid' ? said : undefined;
};

/** The lines between the fences, or undefined when the block was never closed: Markdown accepts a fence that reaches the end,
 * and a visual waits for its closing one. */
function fenced(raw: string): string | undefined {
  const rows = trimEnd(raw).split('\n');
  const [, indent = '', fence = ''] = FENCE.exec(rows[0] ?? '') ?? [];
  const closing = trim(rows.length > 1 ? (rows.at(-1) ?? '') : '');
  if (closing.length < fence.length || [...closing].some((c) => c !== fence[0])) return undefined;
  const strip = new RegExp(`^ {0,${indent.length}}`);
  return rows.slice(1, -1).map((row) => `${row.replace(strip, '')}\n`).join('');
}

/** The closed visual blocks of a reply, those inside a quote or a list too. */
function blocks(original: string): Block[] {
  // Most replies have none: they are not read as Markdown at all.
  if (!/(?:`{3}|~{3})[ \t]*(?:html|svg|mermaid)(?!\S)/.test(original)) return [];
  // The reader sees `\n` only; the offsets are those of the message as it is.
  const dropped: number[] = [];
  const text = original.replace(/\r\n?/g, (ending, at: number) => {
    if (ending === '\r\n') dropped.push(at - dropped.length);
    return '\n';
  });
  const back = (at: number): number => at + dropped.filter((gone) => gone < at).length;
  const found: Block[] = [];
  let block = 0;
  // Marked strips quote and list prefixes from child tokens but preserves their line breaks.
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  function visit(tokens: Token[], line: number): void {
    for (const token of tokens) {
      const first = line;
      line += token.raw.match(/\n/g)?.length ?? 0;
      if (token.type === 'list') visit((token as Tokens.List).items, first);
      else if (token.type === 'blockquote' || token.type === 'list_item') visit(token.tokens ?? [], first);
      else if (token.type === 'code' && token['codeBlockStyle'] !== 'indented') {
        const mine = block++;
        const kind = kindSaid(token['lang']);
        const source = kind && fenced(token.raw);
        if (!kind || source === undefined) continue;
        const rows = trimEnd(token.raw).split('\n');
        const opening = trim(rows[0] ?? '');
        const at = starts[first] ?? text.length;
        const offset = text.slice(at, starts[first + 1]).indexOf(opening);
        const end = (starts[first + rows.length] ?? text.length + 1) - 1;
        if (offset >= 0) found.push({ block: mine, start: back(at + offset), end: back(end), kind, source });
      }
    }
  }
  visit(markdown.lexer(text), 0);
  return found;
}

// ----- A page's title -----

const LATIN = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
// ponytail: the names people write in a title; any other stays as written.
const ENTITIES = new Map<string, string>([
  ...LATIN.split(' ').map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
  ...Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', trade: '™', euro: '€', larr: '←', uarr: '↑', rarr: '→', darr: '↓', le: '≤', ge: '≥', ne: '≠', infin: '∞' }),
]);
function decoded(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));?/gi, (whole: string, hex?: string, decimal?: string, name = '') => {
    if (hex === undefined && decimal === undefined) return (whole.endsWith(';') && ENTITIES.get(name)) || whole;
    const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
  });
}

const RAW = ['script', 'style', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes'];
/** Where the end tag of a raw element starts, or the end of the source. */
const endOf = (source: string, name: string, from: number): number => {
  const end = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
  end.lastIndex = from;
  return end.exec(source)?.index ?? source.length;
};

/** The page's own title, as a browser would read it: never one inside a comment, a script or a style. */
function title(source: string): string | undefined {
  // A comment, a tag with its quoted attributes, or any other mark a browser skips.
  const mark = /<!--(?:-?>|[^]*?(?:--!?>|$))|<(\/?)([a-z][^\s/>]*)(?:"[^"]*"|'[^']*'|[^>"'])*>|<[!?/][^>]*>/gi;
  for (let found = mark.exec(source); found; found = mark.exec(source)) {
    const [, closing, name = ''] = found;
    const tag = asciiLower(name);
    if (closing !== '' || !(tag === 'title' || RAW.includes(tag))) continue;
    const end = endOf(source, tag, mark.lastIndex);
    if (tag === 'title') return words(decoded(source.slice(mark.lastIndex, end))).join(' ') || undefined;
    mark.lastIndex = end;
  }
  return undefined;
}
