// Claude Code's sessions of one folder. Claude Code has no command that lists them, so, with the owner's leave, Faber reads
// its history files of that folder only: `<config>/projects/<folder key>/<session id>.jsonl`, never another file of the
// config folder (sign-ins, settings, other folders' history). Of each file it reads the start, enough to name the session,
// and keeps only sessions started in a terminal.
import { type FileHandle, lstat, open, readdir, realpath } from 'node:fs/promises';
import { dirname, join, posix, win32 } from 'node:path';
import type { CliSession } from '../shared/model.ts';
import { parseLine } from '../lib/jsonl.ts';
import { takeChars, trim, withoutLast, words } from '../lib/text.ts';
import { utf8 } from './fault.ts';
import { field, textField } from './jsonl.ts';
import { paced } from './pace.ts';

const WINDOWS = process.platform === 'win32';
/** How much of a session file is read to name it: its first prompt and title sit at its start. */
const HEAD_BYTES = 256 * 1024;
/** The longest title kept: more than a row shows. */
const TITLE_CHARS = 200;
/** How much of a long file's end is read again: a later rename or model change sits there. */
const TAIL_BYTES = 64 * 1024;
/** Claude Code cuts a longer folder key to this many characters and adds a hash of the whole path. */
const KEY_CHARS = 200;
/** The most files opened for one list: a folder of thousands of Faber's own runs costs this many, not all of them. */
const FILES_READ = 200;

/** A path with its own root. `/x` and `C:x` on Windows are read against the current drive or folder, so they have none. */
const rooted = (path: string): boolean => (WINDOWS ? win32.isAbsolute(path) && win32.parse(path).root.length > 1 : posix.isAbsolute(path));

/** Claude Code's config folder: `CLAUDE_CONFIG_DIR` when set, else `.claude` in the home folder. */
export const configDir = (env: (name: string) => string | undefined): string | undefined => {
  // A relative value would be read against Faber's own folder, not the terminal's: it names nothing here.
  const dir = trim(env('CLAUDE_CONFIG_DIR') ?? '');
  if (dir !== '') return rooted(dir) ? dir : undefined;
  const home = env(WINDOWS ? 'USERPROFILE' : 'HOME');
  return home === undefined ? undefined : join(home, '.claude');
};

/**
 * The name Claude Code gives a folder's history: every character but a letter or a digit becomes `-`
 * (`E:\work\my app` is `E--work-my-app`).
 */
export const folderKey = (folder: string): string => folder.replace(/[^A-Za-z0-9]/gu, '-');

/** The 8-4-4-4-12 hex form of a session id. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The sessions started in a terminal in `folder`, newest first, at most `limit`. */
export const listClaudeSessions = async (config: string, folder: string, limit: number): Promise<CliSession[]> => {
  const files: { path: string; id: string; at: number }[] = [];
  const rest = paced();
  for (const dir of await historyDirs(config, folder)) {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const id = entry.name.slice(0, -'.jsonl'.length);
      // Session ids are UUIDs; anything else in the folder is not a session (and an id is passed to `--resume`).
      if (!entry.name.endsWith('.jsonl') || !UUID.test(id) || !entry.isFile()) continue;
      const path = join(dir, entry.name);
      const found = await lstat(path).catch(() => undefined);
      if (found && found.mtimeMs >= 0) files.push({ path, id, at: Math.floor(found.mtimeMs) });
    }
  }
  // Newest first, and only as many heads read as it takes to fill the list: a folder of thousands of sessions costs a few
  // files, not all of them.
  files.sort((a, b) => b.at - a.at);
  const out: CliSession[] = [];
  for (const { path, id, at } of files.slice(0, FILES_READ)) {
    if (out.length >= limit) break;
    const head = await readHead(path).catch(() => undefined);
    await rest();
    if (!head?.terminal || head.cwd === undefined || !sameFolder(head.cwd, folder)) continue;
    out.push({ vendor: 'claude', id, title: head.title ?? '', ...(head.model === undefined ? {} : { model: head.model }), updatedAt: at });
  }
  return out;
};

/**
 * The folders that may hold `folder`'s history, each a real folder right inside `<config>/projects`: never one a link sends
 * elsewhere. A long key is cut and given a hash Faber does not recompute, so every folder with the cut key is a candidate;
 * the `cwd` each session records tells them apart.
 */
const historyDirs = async (config: string, folder: string): Promise<string[]> => {
  const projects = join(config, 'projects');
  const root = await realpath(projects).catch(() => undefined);
  if (root === undefined) return [];
  const key = folderKey(folder);
  let names = [key];
  if (key.length > KEY_CHARS) {
    const cut = key.slice(0, KEY_CHARS);
    names = (await readdir(projects).catch(() => [])).filter((n) => n.startsWith(cut) && n.length > cut.length);
  }
  const dirs: string[] = [];
  for (const dir of names.map((name) => join(projects, name))) {
    try {
      if ((await lstat(dir)).isDirectory() && dirname(await realpath(dir)) === root) dirs.push(dir);
    } catch {
      // Not there.
    }
  }
  return dirs;
};

interface Head {
  terminal: boolean;
  cwd: string | undefined;
  title: string | undefined;
  model: string | undefined;
}

/** Up to `length` bytes from `position`. */
const readAt = async (file: FileHandle, position: number, length: number): Promise<Buffer> => {
  const bytes = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const { bytesRead } = await file.read(bytes, got, length - got, position + got);
    if (bytesRead === 0) break;
    got += bytesRead;
  }
  return bytes.subarray(0, got);
};
/** The records of these bytes, up to a line that is not text (one the limit cut in half). */
function* recordsOf(bytes: Buffer): Generator<unknown> {
  for (let from = 0; from < bytes.length; ) {
    const end = bytes.indexOf(0x0a, from);
    let line: string;
    try {
      line = utf8(bytes.subarray(from, end < 0 ? bytes.length : end));
    } catch {
      return;
    }
    const record = parseLine(line);
    if (record !== undefined) yield record;
    if (end < 0) return;
    from = end + 1;
  }
}

/** Claude Code names an error reply's model `<synthetic>`: no model at all. */
const modelOf = (record: unknown): string | undefined => {
  const model = textField(field(record, 'message'), 'model');
  return model?.startsWith('<') ? undefined : model;
};
const titleOf = (record: unknown): string | undefined => oneLine(textField(record, 'customTitle') ?? '') || undefined;

const readHead = async (path: string): Promise<Head> => {
  const file = await open(path, 'r');
  try {
    let entry: string | undefined;
    let cwd: string | undefined;
    let custom: string | undefined;
    let prompt: string | undefined;
    let model: string | undefined;
    const { size } = await file.stat();
    for (const record of recordsOf(await readAt(file, 0, Math.min(size, HEAD_BYTES)))) {
      entry ??= textField(record, 'entrypoint');
      cwd ??= textField(record, 'cwd');
      const type = field(record, 'type');
      if (type === 'custom-title') custom = titleOf(record);
      else if (type === 'user' && field(record, 'isMeta') !== true) prompt ??= firstText(field(field(record, 'message'), 'content'));
      else if (type === 'assistant') model = modelOf(record) ?? model;
    }
    // A long session's latest rename and model are at its end: read that too, past its first, cut line.
    if (size > HEAD_BYTES) {
      // One byte early, so the cut line skipped below ends at the newline before a record that starts right at the cut.
      const tail = await readAt(file, Math.max(size - TAIL_BYTES, HEAD_BYTES) - 1, TAIL_BYTES + 1);
      const first = tail.indexOf(0x0a);
      for (const record of recordsOf(first < 0 ? Buffer.alloc(0) : tail.subarray(first + 1))) {
        const type = field(record, 'type');
        if (type === 'custom-title') custom = titleOf(record) ?? custom;
        else if (type === 'assistant') model = modelOf(record) ?? model;
      }
    }
    // "cli" is Claude Code started in a terminal; Faber's own runs and the desktop apps name themselves otherwise.
    return { terminal: entry === 'cli', cwd, title: custom ?? prompt, model };
  } finally {
    await file.close();
  }
};

/**
 * The person's words in a user record: a plain string, or the first text block. Command echoes and notes Claude Code adds in
 * tags are not words the person wrote.
 */
const firstText = (content: unknown): string | undefined => {
  const said = Array.isArray(content) ? textField(content.find((b) => field(b, 'type') === 'text'), 'text') : content;
  const text = typeof said === 'string' ? oneLine(said) : '';
  return text === '' || text.startsWith('<') ? undefined : text;
};

/** On one line, and no longer than a row shows: a prompt can be a whole pasted log. */
const oneLine = (text: string): string => takeChars(words(text).slice(0, 60).join(' '), TITLE_CHARS);

const sameFolder = (a: string, b: string): boolean => {
  const plain = (s: string): string => {
    const path = withoutLast(s, '\\/').replaceAll('\\', '/');
    return WINDOWS ? path.toLowerCase() : path;
  };
  return plain(a) === plain(b);
};
