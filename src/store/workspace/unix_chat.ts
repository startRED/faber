// The one private folder of all chats on macOS and Linux: `<data folder>-chat-work`, beside the data folder and never in it.
// Its device and number stand in a record inside the data folder, so a start opens that same folder, moves it there the first
// time, or refuses: work that is missing or was replaced is never made again.
//
// The first engine did each step inside held folders. Node cannot, so each name is asked right before it is used.
import { type FileHandle, lstat, mkdir, open as openFile, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { missing, realDisk } from '../../lib/files.ts';
import { newId } from '../../lib/ids.ts';
import { NativeError, renameNew } from '../../native/index.ts';
import { utf8 } from '../fault.ts';
import { readPlain } from '../plain.ts';

const RECORD = 'chat-workspace-unix.json';
const MAX_RECORD = 4096;
/** A folder's device and number as they stand in the record: past what a JavaScript number holds exactly. */
type Identity = `[${bigint},${bigint}]`;

const refused = (path: string): NativeError => new NativeError('PermissionDenied', `not the chats' own folder: ${path}`);
/** The folder at `path`; undefined when nothing is there. Anything else there, a link too, is refused. */
const folder = async (path: string): Promise<Identity | undefined> => {
  try {
    const found = await lstat(path, { bigint: true });
    if (!found.isDirectory()) throw refused(path);
    return `[${found.dev},${found.ino}]`;
  } catch (e) {
    if (missing(e)) return undefined;
    throw e;
  }
};
const readRecord = async (path: string): Promise<Identity | undefined> => {
  const read = await readPlain(path, MAX_RECORD).catch(() => {
    throw refused(path);
  });
  if (!read) return undefined;
  const root = /^\s*\{\s*"root"\s*:\s*\[\s*(\d+)\s*,\s*(\d+)\s*\]\s*\}\s*$/.exec(utf8(read.bytes));
  if (!root) throw refused(path);
  return `[${BigInt(root[1]!)},${BigInt(root[2]!)}]`;
};
const writeRecord = async (data: string, root: Identity): Promise<void> => {
  const temporary = join(data, `chat-workspace-${newId()}.tmp`);
  let file: FileHandle | undefined;
  try {
    file = await openFile(temporary, 'wx', 0o600);
    await file.writeFile(`{"root":${root}}`);
    await file.sync();
    await file.close();
    await renameNew(temporary, join(data, RECORD));
    await realDisk.flush(data);
  } catch (e) {
    await file?.close().catch(() => {});
    if (file) await rm(temporary, { force: true }).catch(() => {});
    throw e;
  }
};

/** The chats' folder of this data folder, by the record made the first time. */
export const open = async (dataDir: string): Promise<string> => {
  const data = await realpath(dataDir);
  const parent = dirname(data);
  if (parent === data) throw refused(data);
  const [source, work] = [join(data, 'chat'), join(parent, `${basename(data)}-chat-work`)];
  let root = await readRecord(join(data, RECORD));
  if (root === undefined) {
    if ((await folder(work)) !== undefined) throw refused(work);
    if ((await folder(source)) === undefined) await mkdir(source, { mode: 0o700 });
    root = await folder(source);
    if (root === undefined) throw refused(source);
    await writeRecord(data, root);
  }
  const [from, to] = [await folder(source), await folder(work)];
  if (from === root && to === undefined) {
    await renameNew(source, work);
    await realDisk.flush(data);
    await realDisk.flush(parent);
  } else if (from !== undefined || to !== root) throw refused(from === undefined ? work : source);
  if ((await folder(source)) !== undefined || (await folder(work)) !== root) throw refused(work);
  return work;
};
