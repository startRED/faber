// Faber's own records name files by their whole path. After its folders went to another place, this writes the new one wherever
// the old one stood. It can be cut and done again: what is right already stays as it is.
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { replaceFile, realDisk, retryBusy } from '../../lib/files.ts';
import { layoutOf } from '../../lib/place.ts';
import { plainFs } from '../../lib/plain_fs.ts';
import { openRoot, privateDir } from '../../native/index.ts';
import { adopt, RECORD } from '../../store/workspace/relocation.ts';
import { crowd, ENDING, isThere, mapped, type Maps } from './copy.ts';

const { copyFile, readFile, readdir, rename, stat, utimes, writeFile, rm } = plainFs.promises;

const quoted = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Bytes as text of one character each: a file that is no text at all comes back as it was. */
const bytesOf = (text: string): string => Buffer.from(text).toString('latin1');
const anyCase = (text: string): string => [...text].map((char) => (/[a-z]/i.test(char) ? `[${char.toLowerCase()}${char.toUpperCase()}]` : quoted(char))).join('');

/**
 * Answers a function that writes the new places into a text. A path is found however it is written: with one backslash, with
 * two or more (inside JSON, once or twice over), with slashes, as `/c/Users` too. The new one is written the same way.
 */
export function replacer(maps: Maps): (text: string) => string {
  const rules = maps.map(([from, to]) => {
    const [drive, ...names] = bytesOf(from).split(/[\\/]+/).filter((part) => part !== '');
    const [newDrive, ...newNames] = bytesOf(to).split(/[\\/]+/).filter((part) => part !== '');
    const letter = (drive ?? '').slice(0, 1);
    const tail = names.map(anyCase).join('(?:\\1)');
    // The name ends here: `Faber` is not `Faber-chat-work`, `Faber.old` or `Faber2`, and may end a sentence.
    const end = '(?![\\w\\-\\x80-\\xff]|\\.[\\w])';
    return {
      windows: new RegExp(`(?<![A-Za-z])${anyCase(letter)}:(\\\\{1,16}|/)${tail}${end}`, 'g'),
      posix: new RegExp(`(?<![\\w:./\\\\])/${anyCase(letter)}(/)${tail}${end}`, 'g'),
      write: (between: string) => [newDrive, ...newNames].join(between),
      writePosix: () => `/${(newDrive ?? '').slice(0, 1).toLowerCase()}/${newNames.join('/')}`,
    };
  });
  return (text) => {
    for (const { windows, posix, write, writePosix } of rules) {
      text = text.replace(windows, (_all, between: string) => write(between)).replace(posix, writePosix);
    }
    return text;
  };
}

const LINK = /^gitdir: (.*?)\r?\n?$/;

/** Folders whose files are the person's, somebody else's or named by their content: never written in. */
const LEFT = new Set(['copies', 'antigravity', 'attachments', 'reports', 'rewind', 'sent', 'tools', 'webview', 'webview-tauri2', 'webview-electron', 'window', 'creative-reviews', 'pane-extension-profiles', 'browser-developer-profile', 'dictation', 'local-engine', 'channel']);
const LEFT_START = /^backup-before-/;

async function* records(folder: string, top = true): AsyncGenerator<string> {
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      if (!LEFT.has(entry.name) && !(top && LEFT_START.test(entry.name))) yield* records(path, false);
    } else if (entry.isFile() && /\.jsonl?(?:\.bak)?$/.test(entry.name)) yield path;
  }
}
/** Replaces a text file when `change` changes it, and keeps its time: the lists of conversations go by it. `whole`: a cut leaves
 * the old one or the new one; a copy nobody uses yet needs no such care. */
async function changeFile(path: string, change: (text: string) => string, whole = true): Promise<void> {
  const before = await retryBusy(() => readFile(path, 'latin1'));
  const after = change(before);
  if (after === before) return;
  const { atime, mtime } = await stat(path);
  if (whole) await replaceFile(realDisk, path, Buffer.from(after, 'latin1'));
  else await writeFile(path, after, 'latin1');
  await utimes(path, atime, mtime);
}

async function copyPrivate(from: string, to: string): Promise<void> {
  await privateDir(to);
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.isDirectory()) await copyPrivate(join(from, entry.name), join(to, entry.name));
    else await retryBusy(() => copyFile(join(from, entry.name), join(to, entry.name)), { waits: ENDING });
  }
}

/** The history of a folder is kept under a name made of the folder's path and identity, and both are new now. */
async function moveHistories(rewind: string, maps: Maps, change: (text: string) => string, unused: boolean): Promise<void> {
  const names = (await readdir(rewind).catch(() => [])).filter((name) => /^[0-9a-f]{64}$/.test(name));
  const ages = new Map<string, number>();
  for (const name of names) {
    // The folders themselves are as young as the copy.
    const points = join(rewind, name, 'points');
    const times = await Promise.all((await readdir(points).catch(() => [])).map(async (file) => (await stat(join(points, file))).mtimeMs));
    ages.set(name, times.reduce((a, b) => Math.max(a, b), 0));
  }
  // A folder that was deleted and made again has a history for each: the last one is of the folder that is there.
  for (const old of names.sort((a, b) => (ages.get(b) ?? 0) - (ages.get(a) ?? 0))) {
    const files: string[] = [];
    for (const kind of ['points', 'journals']) {
      for (const name of await readdir(join(rewind, old, kind)).catch(() => [])) if (name.endsWith('.json')) files.push(join(rewind, old, kind, name));
    }
    const read = async (path: string): Promise<Record<string, unknown> | undefined> => {
      try {
        const value = JSON.parse(await readFile(path, 'utf8')) as unknown;
        return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
      } catch {
        return undefined; // A damaged one stays as it is; the history itself says so.
      }
    };
    let root: string | undefined;
    for (const file of files) {
      const said = (await read(file))?.root;
      if (typeof said !== 'string' || said === '.') continue;
      root = said;
      break;
    }
    // A cut may have come between the records and the name of their folder: then the root is new already.
    const now = root === undefined ? undefined : mapped(root, maps) ?? (maps.some(([, to]) => mapped(root as string, [[to, to]])) ? root : undefined);
    // Of a folder that is gone only the history is left, and nothing goes back to it.
    if (now === undefined || !(await isThere(now))) continue;
    const opened = await openRoot(now);
    const identity = Buffer.from(opened.identity);
    opened.close();
    const id = createHash('sha256').update(now.toWellFormed()).update('\0').update(identity).digest('hex');
    if (id === old || (await isThere(join(rewind, id)))) continue;
    for (const file of files) {
      const record = await read(file);
      if (!record || record.folder !== old) continue;
      const text = JSON.stringify({ ...record, ...(record.root === '.' ? {} : { root: now, root_identity: [...identity] }), folder: id });
      const bytes = Buffer.from(change(Buffer.from(text).toString('latin1')), 'latin1');
      if (unused) await retryBusy(() => writeFile(file, bytes));
      else await replaceFile(realDisk, file, bytes);
    }
    // Records already written before a cut name the new folder while they still lie in the old one.
    await retryBusy(() => rename(join(rewind, old), join(rewind, id)), unused ? {} : { waits: ENDING }).catch(async (error: unknown) => {
      // An antivirus that still reads one of its files holds the whole folder, and lets the files be copied.
      if (!unused) throw error;
      await copyPrivate(join(rewind, old), join(rewind, id));
      await rm(join(rewind, old), { recursive: true, force: true }).catch(() => {});
    });
  }
}

/** A `.git` file that says its place from where it stands leads nowhere from another disk. */
async function wholeLinks(copy: string, maps: Maps): Promise<void> {
  const back: Maps = maps.map(([from, to]) => [to, from]);
  const look = async (folder: string, below: boolean): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const path = join(folder, entry.name);
      if (entry.isDirectory() && below && entry.name !== 'node_modules') await look(path, true);
      if (!entry.isFile() || entry.name !== '.git') continue;
      const said = LINK.exec(await readFile(path, 'utf8'))?.[1];
      if (said === undefined || (await isThere(resolve(folder, said)))) continue;
      const leads = resolve(mapped(folder, back) ?? folder, said);
      await writeFile(path, `gitdir: ${(mapped(leads, maps) ?? leads).replaceAll('\\', '/')}\n`);
    }
  };
  // Only a project with others inside it has more than the one at its top.
  await look(copy, await isThere(join(copy, '.gitmodules')));
}

export interface Rewriting {
  /** The data folder at its new place. */
  data: string;
  config: string;
  local: string;
  maps: Maps;
  signal?: AbortSignal;
  /** How far it is. */
  step?: (done: number, total: number) => void;
  /** These are copies no Faber uses yet: a cut throws them away. */
  unused?: true;
}
export async function rewrite({ data, config, local, maps, signal, step, unused }: Rewriting): Promise<void> {
  // The longest first: a folder kept inside another one has a rule of its own.
  const sorted = [...maps].sort(([a], [b]) => b.length - a.length);
  const change = replacer(sorted);
  const paths: string[] = [];
  for await (const path of records(data)) paths.push(path);
  const { run, over } = crowd();
  let done = 0;
  try {
    for (const path of paths) {
      signal?.throwIfAborted();
      await run(async () => {
        await changeFile(path, change, !unused);
        step?.(++done, paths.length);
      });
    }
  } finally {
    // Nothing is still written when whoever asked clears the copy away.
    await over();
  }
  for (const name of await readdir(join(data, 'tools')).catch(() => [])) {
    if (name.endsWith('.json')) await changeFile(join(data, 'tools', name), change);
  }
  await moveHistories(join(data, 'rewind'), sorted, change, unused === true);
  const { chat } = layoutOf(data, config, local);
  if (await isThere(join(data, RECORD))) {
    await rm(join(data, RECORD), { force: true });
    await adopt(data, dirname(chat), basename(chat));
  }
  signal?.throwIfAborted();
  for (const name of await readdir(join(data, 'copies')).catch(() => [])) await wholeLinks(join(data, 'copies', name), sorted);
}

/** The projects inside a copy say in their settings where their files are, from where the settings stand. */
async function modulesOf(folder: string, maps: Maps): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && entry.name !== 'objects') await modulesOf(path, maps);
    else if (entry.isFile() && entry.name === 'config') {
      await changeFile(path, (text) => text.replace(/^([ \t]*worktree = )(.*)$/m, (all, name: string, said: string) => {
        const now = mapped(resolve(folder, Buffer.from(said, 'latin1').toString('utf8')), maps);
        return now === undefined ? all : `${name}${bytesOf(now.replaceAll('\\', '/'))}`;
      }));
    }
  }
}

const LOCKED = 'Faber: this copy is on another disk, which may be away\n';
/**
 * Tells each project's repository where its copies are now. A repository whose disk is away is left for a later start: git finds
 * the copy by itself once somebody works in it, and forgets one only after months. Answers how many were left.
 */
export async function repoint(data: string, apart: boolean, maps: Maps): Promise<number> {
  let left = 0;
  for (const name of await readdir(join(data, 'copies')).catch(() => [])) {
    const link = join(data, 'copies', name, '.git');
    const own = /^gitdir: (.*[\\/]worktrees[\\/][^\\/\r\n]+)\r?\n?$/.exec(await readFile(link, 'utf8').catch(() => ''))?.[1];
    if (own === undefined) continue;
    try {
      const file = join(own, 'gitdir');
      const now = `${link.replaceAll('\\', '/')}\n`;
      if ((await readFile(file, 'utf8')) !== now) await replaceFile(realDisk, file, now);
      if (await isThere(join(own, 'modules'))) await modulesOf(join(own, 'modules'), maps);
      const lock = join(own, 'locked');
      const said = await readFile(lock, 'utf8').catch(() => undefined);
      if (apart && said === undefined) await writeFile(lock, LOCKED);
      else if (!apart && said === LOCKED) await rm(lock);
    } catch {
      left++;
    }
  }
  return left;
}
