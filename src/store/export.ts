// A conversation's readable record, without the CLI's own data or the log of the work.
import { detect, evaluate } from '../core/pieces.ts';
import { isBlank, words as split } from '../lib/text.ts';
import { json, f64, orNull, opt, req, struct } from '../shared/codec/codec.ts';
import { decode, encodeSorted, valueTextPretty } from '../shared/codec/json.ts';
import { pieceData } from '../shared/codec/model.ts';
import { field } from '../lib/json.ts';
import { workers } from '../lib/workers.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, Image, Message, PieceData, SavedValue, Vendor } from '../shared/model.ts';
import type { ExportWords } from '../shared/store.ts';
import { messageMarkdown } from './export/message.ts';
import { fileName, Paths } from './export/paths.ts';
import { paced } from './pace.ts';
import { load } from './records.ts';

export { Paths };

/** Minutes east of Greenwich at one moment. */
export type Zone = (at: number) => number;
const localZone: Zone = (at) => -new Date(at).getTimezoneOffset();

const unreadable = (): Fail => new Fail('error.export.read');

export interface ExportAsked {
  /** The folder of the conversations. */
  directory: string;
  id: string;
  words: ExportWords;
  /** What the text calls by name: the folder the conversation works in and the person's own. */
  workingFolder: string;
  home: string;
  /** What memory has of it, when its file could not be written: this is what is exported then. */
  unsaved?: Conversation;
}
export interface Exported {
  title: string;
  markdown: string;
}

/** The steps stay behind but for the drawings: a long log would be copied to the worker for nothing. */
export const withoutLog = (c: Conversation): Conversation => ({
  ...c,
  messages: c.messages.map((m) => (m.tools ? { ...m, tools: m.tools.map((tool) => (tool.name === 'ShowView' ? tool : { id: tool.id, name: tool.name, input: null })) } : m)),
});

/** The saved conversation as text. Runs in a worker: how long Markdown takes to read is up to who wrote it. */
export const exportJob = async ({ directory, id, words, workingFolder, home, unsaved }: ExportAsked): Promise<Exported> => {
  const conversation = unsaved ?? (await load(directory, id, paced()).catch(() => undefined))?.conversation;
  if (conversation?.id !== id) throw unreadable();
  return { title: conversation.title, markdown: await markdown(conversation, words, new Paths(workingFolder, home, process.platform === 'win32')) };
};

const LONGEST_MS = 60_000;
/**
 * The same in a thread of its own, which ends with it, or after `longest` when a text takes that long: no other work waits
 * behind it. Throws `error.export.read`.
 */
export const exportConversation = async (asked: ExportAsked, longest = LONGEST_MS): Promise<Exported> => {
  const own = workers();
  const late = setTimeout(() => void own.close(), longest);
  try {
    return await own.run('exportJob', asked);
  } catch {
    throw unreadable();
  } finally {
    clearTimeout(late);
    await own.close();
  }
};

/** The caller gives the time zone and the folders to hide, so the same conversation always makes the same text. */
export async function markdown(conversation: Conversation, words: ExportWords, paths: Paths, zone: Zone = localZone): Promise<string> {
  const rest = paced();
  const parts = [`# ${heading(paths.redact(conversation.title))}\n`];
  for (const message of conversation.messages) {
    await rest();
    parts.push(section(conversation, message, words, paths, zone));
  }
  return parts.join('');
}

function section(conversation: Conversation, message: Message, words: ExportWords, paths: Paths, zone: Zone): string {
  const said = `\n## ${heading(paths.redact(author(conversation, message, words)))} · ${moment(message.at, zone)}\n\n`;
  let text: string;
  try {
    text = messageMarkdown(withPieces(message, conversation.pieceValues ?? [], finalAnswer(message), paths), paths);
  } catch {
    throw unreadable();
  }
  const views = viewTitles(message).map((title) => `\n${words.view.replaceAll('{name}', () => heading(paths.redact(title)))}\n`);
  const names = [...(message.attachments ?? []).map((name) => heading(fileName(name))), ...(message.images ?? []).map(imageName)];
  const files = (message.files ?? []).map((file) => heading(fileName(file.path)));
  return `${said}${text}\n${views.join('')}${named(words.attachments, names)}${named(words.files, files)}`;
}

const named = (label: string, names: readonly string[]): string => (names.length ? `\n${heading(label)}: ${names.join(', ')}\n` : '');

const author = ({ userName }: Conversation, message: Message, words: ExportWords): string => {
  if (message.wake) return 'Faber';
  if (message.role === 'user') return userName && !isBlank(userName) ? userName : words.you;
  return modelName(message.model, message.vendor, words.auto);
};

/** An image inside a message never kept a file name. It gets one, never its bytes. */
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const imageName = (image: Image, i: number): string => `image-${i + 1}.${EXTENSIONS[image.mediaType] ?? 'png'}`;

function moment(at: number, zone: Zone): string {
  const minutes = zone(at);
  const local = new Date(at + minutes * 60_000);
  if (Number.isNaN(local.getTime())) throw unreadable();
  const two = (n: number): string => String(Math.trunc(n)).padStart(2, '0');
  const away = Math.abs(minutes);
  return `${local.toISOString().slice(0, -5)}${minutes < 0 ? '-' : '+'}${two(away / 60)}:${two(away % 60)}`;
}

/** Where the final answer starts, in the same units the screen uses: what came before it was the work. */
function finalAnswer({ text, role, status, tools, activityEnd: end }: Message): number {
  if (role !== 'assistant' || status === 'streaming' || !tools?.length || !end || end >= text.length) return 0;
  const inPair = /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(end - 1, end + 1));
  return inPair || isBlank(text.slice(end)) ? 0 : end;
}

/** The titles of the drawings a reply left, one each, as Copy gives them (`viewTitles` in ui/view-places.ts). */
function viewTitles(message: Message): string[] {
  const titles = new Map<string, string>();
  for (const tool of message.tools ?? []) {
    if (tool.name !== 'ShowView' || tool.ok !== true || tool.parent != null) continue;
    const id = field(tool.input, 'id');
    const title = field(tool.input, 'title');
    if (typeof id !== 'string' || id === '') continue;
    if (field(tool.input, 'remove') === true) titles.delete(id);
    else titles.set(id, typeof title === 'string' ? title : (titles.get(id) ?? ''));
  }
  return [...titles.values()];
}

// ---- Visual pieces: what they hold and what the person chose, as data ----

interface Snapshot {
  piece: PieceData;
  value?: unknown;
  result?: number | null;
}
const snapshot = struct<Snapshot>({ piece: req(pieceData), value: opt(json), result: opt(orNull(f64)) });

const redacted = <T>(value: T, paths: Paths): T => {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return paths.redact(v);
    if (Array.isArray(v)) return v.map(walk);
    return typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([key, inner]) => [key, walk(inner)])) : v;
  };
  return walk(value) as T;
};

function withPieces(message: Message, saved: readonly SavedValue[], from: number, paths: Paths): string {
  if (!message.text.includes('faber-piece', from)) return message.text.slice(from);
  let out = '';
  let copied = from;
  for (const { start, end, data, value } of detect(message, saved)) {
    if (start < from) continue;
    const shown: Snapshot = { piece: redacted(data, paths) };
    if (value !== null) shown.value = redacted(value, paths);
    if (data.type === 'calculation') shown.result = typeof value === 'number' ? evaluate(data.expression, value) : null;
    out += `${message.text.slice(copied, start)}\`\`\`json\n${valueTextPretty(decode(json, encodeSorted(snapshot, shown)))}\n\`\`\`\n`;
    copied = end;
  }
  return out + message.text.slice(copied);
}

// ---- Names ----

const SIGNS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
/** One line in which nothing means anything to Markdown. */
const heading = (text: string): string =>
  split(text).join(' ').replace(/[!-/:-@[-`{-~]/g, (sign) => SIGNS[sign] ?? `\\${sign}`);

const capitalize = (text: string): string => {
  const [first = ''] = text;
  return first.toUpperCase() + text.slice(first.length);
};

/** As `prettyModel` and what stands for a missing model on the screen. */
function modelName(model: string | null | undefined, vendor: Vendor | null | undefined, auto: string): string {
  if (!vendor) return auto;
  if (!model || model === 'codex') return capitalize(vendor);
  const [, family, major, minor] = /^claude-([^-]*)-\+?(\d+)-\+?(\d+)(?:-|$)/.exec(model) ?? [];
  if (family !== undefined) return `${capitalize(family)} ${major}.${minor}`;
  const [, version, suffix] = /^gpt-([\d.]*)(?:-(.*))?$/s.exec(model) ?? [];
  if (version !== undefined) return `GPT-${version}${suffix ? ` ${suffix.split('-').map(capitalize).join(' ')}` : ''}`;
  return capitalize(model);
}
