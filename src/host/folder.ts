// Which saved path "Open folder" may show. The path comes from a file on disk, so it is checked every time: a folder that was
// swapped for a program, a web address, a network share and a link are all refused, and what is shown is only revealed in
// the file manager, never opened. Nothing that could reach a network is touched before it is refused.
import { lstat, realpath, stat } from 'node:fs/promises';
import { isAbsolute, sep } from 'node:path';
import { isRemoteDrive } from '../native/index.ts';
import { Fail } from '../shared/failure.ts';

const windows = process.platform === 'win32';
const notLocal = (): Fail => new Fail('error.folder.notLocal');
const missing = (): Fail => new Fail('error.folder.missing');

/** `\\?\C:\work` is how Windows resolves `C:\work`; the file manager wants the short form. */
const shortForm = (path: string): string => (/^\\\\\?\\[A-Za-z]:/.test(path) ? path.slice(4) : path);

/**
 * Walking down from the top without following anything: a link or junction on the way may lead to a share, and reading where
 * it leads would already contact it, so it is refused as it is met. Only Windows has shares reached through links.
 */
async function refuseLinks(path: string): Promise<void> {
  const [drive, ...parts] = path.split(/[\\/]/).filter((part) => part !== '');
  let walked = `${drive}${sep}`;
  for (const part of parts) {
    walked = `${walked.replace(/[\\/]$/, '')}${sep}${part}`;
    let found;
    try {
      found = await lstat(walked);
    } catch {
      throw missing();
    }
    if (found.isSymbolicLink()) throw new Fail('error.folder.link');
  }
}

/** The existing local folder behind a saved project path, or a `Fail` with the key of the sentence that says why not. */
export const localFolder = async (saved: string, remoteDrive: (letter: string) => boolean = isRemoteDrive): Promise<string> => {
  if (saved.includes('://') || saved.startsWith('\\\\') || saved.startsWith('//')) throw notLocal();
  const drive = /^([A-Za-z]):/.exec(saved)?.[1];
  const absolute = windows ? /^[A-Za-z]:[\\/]/.test(saved) : isAbsolute(saved);
  if (!absolute || saved.split(windows ? /[\\/]/ : '/').includes('..')) throw notLocal();
  if (windows && drive !== undefined && remoteDrive(drive)) throw notLocal();
  if (windows) await refuseLinks(saved);
  // Nothing on the way is a link now; resolving only normalizes the form, and the result is checked again.
  let real: string;
  let folder: boolean;
  try {
    real = shortForm(await realpath(saved));
    if (windows && real.startsWith('\\\\')) throw notLocal();
    folder = (await stat(real)).isDirectory();
  } catch (e) {
    throw e instanceof Fail ? e : missing();
  }
  if (!folder) throw missing();
  return real;
};
