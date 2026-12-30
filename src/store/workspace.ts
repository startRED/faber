// Each chat has a private folder where the model runs code and creates files: what goes in, what an answer left there, and
// which of its paths the screen may open.
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { type MemoryDirectory, openMemoryDirectory } from '../native/index.ts';
import { Fail } from '../shared/failure.ts';
import type { FileInfo, Image } from '../shared/model.ts';
import type { Attachment } from '../shared/store.ts';
import { allows, hostWriteAllowed } from './permissions.ts';

/**
 * Keeps the data folder's own chain of folders open from the start to the end of the engine, so none can be swapped for a
 * link meanwhile. Throws a failure with a `refusal` when a link stands in it. Windows only; elsewhere the folder is made.
 */
export const holdDataFolder = async (path: string): Promise<Pick<MemoryDirectory, 'close'>> => {
  if (process.platform === 'win32') return openMemoryDirectory(path, { create: true });
  await mkdir(path, { recursive: true });
  return { close() {} };
};

export const MAX_ATTACHMENTS_BYTES = 8 * 1024 * 1024;

/** Throws `error.attachmentsTooLarge` before anything is decoded or copied. */
export const validateAttachments = (images: readonly Image[], files: readonly Attachment[]): void => {
  let total = 0;
  for (const { base64 } of [...images, ...files]) {
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    total += Math.ceil(base64.length / 4) * 3 - padding;
    if (base64.length > Math.ceil(MAX_ATTACHMENTS_BYTES / 3) * 4 || total > MAX_ATTACHMENTS_BYTES) throw new Fail('error.attachmentsTooLarge');
  }
};

/** The bytes of exact base64; undefined for anything else, which Node would read as far as it can. */
export const decoded = (base64: string): Buffer | undefined => {
  const bytes = Buffer.from(base64, 'base64');
  return bytes.toString('base64') === base64 ? bytes : undefined;
};
const safeName = (given: string): string => {
  const name = given.replaceAll('\\', '/').split('/').at(-1)!;
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f<>:"|?*]/g, '_');
  return clean === '' || clean === '.' || clean === '..' ? 'file' : clean;
};

/**
 * Writes attached files into `folder`, inside `root`, under safe names no other file has, and answers their full paths. One
 * that cannot be written is left out. No link is written through.
 */
export const saveFiles = async (root: string, folder: string, files: readonly Attachment[]): Promise<string[]> => {
  // The root is Faber's own choice and may be spelled in ways the rules refuse (`RUNNER~1`): only what is under it is judged.
  const writable = (path: string): boolean => {
    const under = relative(root, path);
    return under !== '..' && !/^\.\.[\\/]/.test(under) && !/^(?:[A-Za-z]:|[\\/])/.test(under) && hostWriteAllowed(root, under);
  };
  try {
    validateAttachments([], files);
    if (!writable(folder)) return [];
    await mkdir(folder, { recursive: true });
  } catch {
    return [];
  }
  const saved: string[] = [];
  for (const { name, base64 } of files) {
    const bytes = decoded(base64);
    const path = bytes && (await writeNew(folder, safeName(name), bytes, writable));
    if (path !== undefined) saved.push(path);
  }
  return saved;
};
// Leave room for the number even when the original name already filled a directory entry.
const nameSize = (name: string): number => process.platform === 'win32' ? name.length : Buffer.byteLength(name);
const numberedName = (stem: string, extension: string, n: number): string => {
  const suffix = `-${n}${extension}`;
  const room = 255 - nameSize(suffix);
  if (nameSize(stem) <= room) return stem + suffix;
  let prefix = '';
  for (const char of stem) {
    if (nameSize(prefix + char) > room) break;
    prefix += char;
  }
  if (prefix) return prefix + suffix;
  return room >= -1 ? n + extension : `file-${n}`;
};
/** Writes a new file, with a number after its name while another has it. */
const writeNew = async (folder: string, name: string, bytes: Buffer, writable: (path: string) => boolean): Promise<string | undefined> => {
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 0; ; n++) {
    const path = join(folder, n === 0 ? name : numberedName(stem, extension, n));
    if (!writable(path)) return undefined;
    // Only a name nothing has: whatever stands there already is never opened.
    const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL).catch((e: { code?: string }) => e.code);
    if (file === 'EEXIST') continue;
    if (file === undefined || typeof file === 'string') return undefined;
    const written = await file.writeFile(bytes).then(() => true, () => false);
    await file.close();
    if (written) return path;
    await rm(path, { force: true }).catch(() => {});
    return undefined;
  }
};

const MAX_FILES = 50;
/** Some file systems round the times of files. */
const SLACK_MS = 1_000;

/**
 * Files made or changed in a chat's folder since `since` (milliseconds), by their paths in it with forward slashes, fifty at
 * most. What the person attached is not something the answer made.
 */
export const newFiles = async (root: string, since: number): Promise<FileInfo[]> => {
  const found: FileInfo[] = [];
  const walk = async (folder: string, under: string): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
    for (const entry of entries) {
      if (found.length >= MAX_FILES) return;
      const path = under + entry.name;
      if (entry.name === '.git' || entry.name === '.faber' || (path === 'attachments' && entry.isDirectory()) || entry.isSymbolicLink()) continue;
      if (!(await allows(root, 'Read', { file_path: path }))) continue;
      const full = join(folder, entry.name);
      if (entry.isDirectory()) await walk(full, `${path}/`);
      else if (entry.isFile()) {
        const file = await lstat(full).catch(() => undefined);
        if (file?.isFile() && Math.floor(file.mtimeMs) + SLACK_MS >= since) found.push({ path, size: file.size });
      }
    }
  };
  await walk(root, '');
  return found;
};

/** The full path of one the screen asks for; undefined for anything outside the folder or that Faber keeps from everyone. */
export const insideFolder = async (folder: string, path: string): Promise<string | undefined> => {
  const windows = process.platform === 'win32';
  const parts = path.split(windows ? /[\\/]/ : '/');
  if (parts[0] === '' || (windows && /^[A-Za-z]:/.test(path)) || parts.includes('..')) return undefined;
  if (!parts.some((part) => part !== '' && part !== '.')) return undefined;
  return (await allows(folder, 'Read', { file_path: path })) ? join(folder, path) : undefined;
};
