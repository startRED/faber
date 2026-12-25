// Where an earlier Faber left what it kept in its web view, a plain copy of it, and the unsent words such a copy held.
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

const MAX_SNAPSHOT = 128 * 1024 * 1024;
export type OldProfile = { root: string; origin: string };

/** Where an earlier Faber may have left its profile, newest first. A run with its own data folder reads only that folder:
 * the installed Faber's own profile is not its to copy. */
export function oldProfiles(dataDir: string, localAppData: string | null): OldProfile[] {
  const tauri = 'http://tauri.localhost/';
  const inData = [
    { root: path.join(dataDir, 'webview-tauri2', 'EBWebView', 'Default'), origin: tauri },
    { root: path.join(dataDir, 'webview', 'EBWebView', 'Default'), origin: tauri },
  ];
  const installed = localAppData === null ? [] : [{ root: path.join(localAppData, 'io.github.startred.faber', 'EBWebView', 'Default'), origin: tauri }];
  return [...inData, ...installed, { root: path.join(dataDir, 'webview'), origin: 'faber://app/' }];
}

type Budget = { left: number };

/** Copies a folder of plain files; a link anywhere refuses the whole copy. */
async function copyPlain(from: string, to: string, budget: Budget): Promise<void> {
  const info = await lstat(from);
  if (info.isSymbolicLink()) throw new Error('linked old profile');
  if (info.isDirectory()) {
    await mkdir(to, { recursive: true });
    for (const name of await readdir(from)) if (name !== 'LOCK') await copyPlain(path.join(from, name), path.join(to, name), budget);
    return;
  }
  budget.left -= info.size;
  if (!info.isFile() || budget.left < 0) throw new Error('invalid or oversized old profile');
  await copyFile(from, to);
}

/** The storage of one profile, copied into `to`. False when it has none. */
export async function snapshot({ root, origin }: OldProfile, to: string): Promise<boolean> {
  if (!existsSync(path.join(root, 'Local Storage', 'leveldb'))) return false;
  const budget = { left: MAX_SNAPSHOT };
  await copyPlain(path.join(root, 'Local Storage'), path.join(to, 'Local Storage'), budget);
  const url = new URL(origin);
  const store = `${url.protocol.slice(0, -1)}_${url.host}_0.indexeddb`;
  for (const kind of ['leveldb', 'blob']) {
    const from = path.join(root, 'IndexedDB', `${store}.${kind}`);
    if (existsSync(from)) await copyPlain(from, path.join(to, 'IndexedDB', `${store}.${kind}`), budget);
  }
  return true;
}

export type Kept = { entries: [string, string][]; records: [string, unknown][] };

type Packed = { __blob: string; type: string };
type OldAttachment = { name?: string; mediaType?: string; bytes: Packed };
type OldRecord = { images: OldAttachment[]; files: OldAttachment[]; inlined: unknown };

/** The unsent fields of what an old profile held, in the shape `ui/unsent.ts` takes; `completed` ones stay out. */
export function draftsOf({ entries, records }: Kept, completed: readonly string[]): unknown {
  const [KEPT, ATTACHED] = ['faber.unsent.', 'faber.unsent-attachments.'];
  const stored = new Map(entries);
  const attached = new Map(records);
  const keys = new Set([...stored.keys()].flatMap((key) => [KEPT, ATTACHED].filter((prefix) => key.startsWith(prefix)).map((prefix) => key.slice(prefix.length))));
  const pack = ({ name, mediaType, bytes }: OldAttachment) => ({ name, mediaType, type: bytes.type, bytes: bytes.__blob });
  let incomplete = false;
  const drafts = [...keys].sort().filter((key) => !completed.includes(key)).flatMap((key) => {
    const marker = stored.get(ATTACHED + key);
    const record = marker === '1' ? (attached.get(key) as OldRecord | undefined) : undefined;
    if (marker === '1' && !record) incomplete = true;
    if (marker === 'forget' || (marker === '1' && !record)) return [];
    const attachments = record && { images: record.images.map(pack), files: record.files.map(pack), inlined: record.inlined };
    return [{ key, text: stored.get(KEPT + key) ?? null, attachments }];
  });
  return { drafts, place: stored.get('faber.place') ?? null, incomplete, more: false };
}
