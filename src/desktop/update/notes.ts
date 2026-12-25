// The three small files an update leaves in the data folder, in the format of Faber 2.0, which also reads them after a
// person goes back to it:
// - `update.log`: one line for each step, with no address and no path of the person's in it;
// - `update-tried`: `<version> <seconds>`, written before an install starts;
// - `update-failed`: `{"version","reason"}`, the last install that did not happen; the screen shows it until that version
//   or a later one runs. The installer writes the last one too (installer/windows/faber.nsi).
import { closeSync, fsyncSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { withoutEnds } from '../../lib/text.ts';
import { compareVersions, parseVersion } from './version.ts';

/** A version whose install was tried is not installed unattended again for this long. */
export const TRIED_FOR = 24 * 3600;
/** The log keeps its last half when it grows past this. */
export const LOG_MAX = 32 * 1024;
const LOG = 'update.log';
const TRIED = 'update-tried';
const FAILED = 'update-failed';

/** Why an update was not installed; the screen has a sentence for each. */
export type Reason = 'space' | 'blocked' | 'open' | 'other';
export interface Failed { version: string; reason: Reason }

/** A line of the log with nothing of the person's in it: an address (its query can carry anything) or a path (it holds the
 * user name) becomes a marker, word by word. */
export function clean(detail: string): string {
  const word = (text: string): string => {
    const bare = withoutEnds(text, `"'()<>[],;`);
    if (bare.includes('://')) return '<url>';
    return /[\\/]/.test(bare) || bare.startsWith('~') ? '<path>' : text;
  };
  return [...[...detail].filter((c) => !/\p{Cc}/u.test(c)).join('').split(' ').map(word).join(' ')].slice(0, 200).join('');
}

/** `log` with `line` added; past `LOG_MAX` only the newest whole lines stay. */
export function withLine(log: string, line: string): string {
  const text = `${log}${line}\n`;
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= LOG_MAX) return text;
  const from = bytes.length - LOG_MAX / 2;
  const next = bytes.indexOf(0x0a, from);
  return bytes.toString('utf8', next < 0 ? from : next + 1);
}

export const nowSecs = (): number => Math.floor(Date.now() / 1000);

const read = (dataDir: string, name: string): string | null => {
  try { return readFileSync(path.join(dataDir, name), 'utf8'); } catch { return null; }
};

/** Adds a line to a small log of the data folder: a fixed stage name and a short text, cleaned. */
export function logTo(dataDir: string, name: string, stage: string, detail: string): void {
  try {
    writeFileSync(path.join(dataDir, name), withLine(read(dataDir, name) ?? '', `${nowSecs()} ${stage} ${clean(detail)}`));
  } catch { /* A log that cannot be written stops nothing. */ }
}

export const log = (dataDir: string, stage: string, detail: string): void => logTo(dataDir, LOG, stage, detail);

/** Written and flushed to the disk, or it throws: an install that cannot leave this behind is not started unattended,
 * because a failing installer would then bring Faber back to try it again, one relaunch after another. */
export function noteTried(dataDir: string, version: string): void {
  const file = openSync(path.join(dataDir, TRIED), 'w');
  try {
    writeSync(file, `${version} ${nowSecs()}`);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

export const forgetTried = (dataDir: string): void => rmSync(path.join(dataDir, TRIED), { force: true });

/** Whether `text` (the tried file) says `version` was tried less than `TRIED_FOR` seconds before `now`. */
export function triedRecently(text: string, version: string, now: number): boolean {
  const at = text.indexOf(' ');
  if (at < 0 || text.slice(0, at) !== version) return false;
  const when = text.slice(at + 1).trim();
  return /^\d+$/.test(when) && Math.max(0, now - Number(when)) < TRIED_FOR;
}

export const wasTried = (dataDir: string, version: string): boolean => triedRecently(read(dataDir, TRIED) ?? '', version, nowSecs());

/** Whether an install of `version` was ever begun. It waits to be installed again, so it did not work. */
export const installFailed = (dataDir: string, version: string): boolean =>
  (read(dataDir, TRIED) ?? '').split(' ')[0] === version || readFailed(dataDir)?.version === version;

export function noteFailed(dataDir: string, version: string, reason: Reason): void {
  try { writeFileSync(path.join(dataDir, FAILED), JSON.stringify({ version, reason })); } catch { /* Said nowhere, stops nothing. */ }
}

export function forgetFailed(dataDir: string): void {
  try { rmSync(path.join(dataDir, FAILED), { force: true }); } catch { /* The next good install tries again. */ }
}

export function readFailed(dataDir: string): Failed | null {
  return parseFailed(read(dataDir, FAILED));
}

function parseFailed(text: string | null): Failed | null {
  try {
    const value: unknown = JSON.parse(text ?? 'null');
    if (value === null || typeof value !== 'object') return null;
    const { version, reason } = value as Record<string, unknown>;
    if (typeof version !== 'string' || typeof reason !== 'string') return null;
    return { version, reason: reason === 'space' || reason === 'blocked' || reason === 'open' ? reason : 'other' };
  } catch {
    return null;
  }
}

/** The failed install to tell the person about: none once the version that runs is that one or a later one. */
export function failedInstall(dataDir: string, running: string): Failed | null {
  return newerFailure(readFailed(dataDir), running);
}

function newerFailure(failed: Failed | null, running: string): Failed | null {
  const [tried, now] = [parseVersion(failed?.version ?? ''), parseVersion(running)];
  return failed && tried && now && compareVersions(tried, now) > 0 ? failed : null;
}

export async function loadFailure(dataDir: string, running: string, signal: AbortSignal): Promise<Failed | null> {
  const text = await readFile(path.join(dataDir, FAILED), { encoding: 'utf8', signal }).catch(() => '');
  signal.throwIfAborted();
  return newerFailure(parseFailed(text), running);
}

export async function installNotes(dataDir: string, running: string, signal: AbortSignal): Promise<{ failed: Failed | null; tried: string }> {
  const [failed, tried] = await Promise.all([
    loadFailure(dataDir, running, signal), readFile(path.join(dataDir, TRIED), { encoding: 'utf8', signal }).catch(() => ''),
  ]);
  signal.throwIfAborted();
  return { failed, tried };
}

/** Why a file or a program could not be written or started. */
export function reasonOf(error: unknown): Reason {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOSPC') return 'space';
  // Windows answers a program that a policy or an antivirus refuses with one of these.
  return code === 'EACCES' || code === 'EPERM' || code === 'UNKNOWN' ? 'blocked' : 'other';
}
