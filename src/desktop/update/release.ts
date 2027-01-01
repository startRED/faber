// What `latest.json` says (scripts/release/latest-json.mjs writes it), and the download it points at.
import { createHash, randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { retryBusy } from '../../lib/files.ts';
import { openPlainFile } from '../../native/index.ts';
import { Blake2b512 } from './blake2b.ts';
import { checkRelease, decodeSignature, type PublicKey } from './minisign.ts';
import { parseVersion } from './version.ts';

/** The stable manifest: every install ever shipped reads this address. */
export const STABLE_FEED = 'https://github.com/startRED/faber/releases/latest/download/latest.json';
/** The preview channel's: a release with a fixed tag whose `latest.json` every release replaces (R156). */
export const PREVIEW_FEED = 'https://github.com/startRED/faber/releases/download/preview-channel/latest.json';
/** Public: what the releases are signed with. The private half is the owner's alone. */
export const RELEASE_KEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDZFN0Q4QTY3QzlFMEI1MjIKUldRaXRlREpaNHA5YmdtQ0ZoNHJoMnJpOGJBWWNIWEtDK3R1QXF4YmY2UGpYd2VhZk5OcENHOTYK';

export const feedOf = (previews: boolean): string => (previews ? PREVIEW_FEED : STABLE_FEED);

export interface Release { version: string; url: string; signature: string }

const MANIFEST_MAX = 1024 * 1024;
/** An installer larger than this is not one of ours. */
const DOWNLOAD_MAX = 1024 * 1024 * 1024;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** The release for `target` in a manifest; null when the release was not built for this system, which is no newer version
 * for this person and not a failed check. Throws when it is no manifest. */
export function releaseOf(manifest: unknown, target: string): Release | null {
  const root = record(manifest);
  const platforms = record(root?.platforms);
  const version = typeof root?.version === 'string' ? root.version.replace(/^v+/, '') : '';
  if (!platforms || !parseVersion(version)) throw new Error('the update manifest is not valid');
  if (!Object.hasOwn(platforms, target)) return null;
  const file = record(platforms[target]);
  if (typeof file?.url !== 'string' || typeof file.signature !== 'string') throw new Error('the update manifest is not valid');
  if (!URL.canParse(file.url) || new URL(file.url).protocol !== 'https:') throw new Error('the update address is not https');
  return { version, url: file.url, signature: file.signature };
}

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect: 'follow' }) => Promise<Response>;

const headers = (accept: string): Record<string, string> => ({ Accept: accept, 'User-Agent': 'faber-updater' });

/** The bytes of a small answer, refused past `max`. */
async function small(response: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > max) throw new Error('the update manifest is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readFeed(get: Fetch, url: string, target: string, signal: AbortSignal): Promise<Release | null> {
  // GitHub answers an address it was asked before from a copy up to minutes old (2026-12-27), so each look asks for a new one.
  const response = await get(`${url}?${randomUUID()}`, { headers: headers('application/json'), signal, redirect: 'follow' });
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(`the update manifest answered ${response.status}`);
  return releaseOf(JSON.parse(await small(response, MANIFEST_MAX)), target);
}

/** Downloads the release into the new file `to`, a chunk at a time: an Electron installer is some 90 MB and never sits in
 * memory whole. Answers its SHA-256 once the signature was checked; a file that fails is the caller's to remove. */
export async function download(
  get: Fetch, release: Release, key: PublicKey, to: string, signal: AbortSignal, progress: (chunk: number, total: number | null) => void,
): Promise<string> {
  const signature = decodeSignature(release.signature);
  const response = await get(release.url, { headers: headers('application/octet-stream'), signal, redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`the update download answered ${response.status}`);
  const length = Number(response.headers.get('content-length'));
  const total = Number.isSafeInteger(length) && length > 0 ? length : null;
  const [signed, plain] = [new Blake2b512(), createHash('sha256')];
  const file = await open(to, 'wx');
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > DOWNLOAD_MAX) throw new Error('the update is too large');
      signed.update(chunk);
      plain.update(chunk);
      await file.writeFile(chunk);
      progress(chunk.length, total);
    }
    await file.sync();
  } finally {
    await file.close();
  }
  checkRelease(signed.digest(), signature, key, release.version);
  return plain.digest('hex');
}

const PIECE = 1024 * 1024;

/** Opens the downloaded program and proves it is still the one that came: it waits on the disk, perhaps for days, until it
 * runs. While the answer is held nobody can write, rename or replace it, nor its folder, so what was read is what starts. */
export async function holdUnchanged(folder: string, name: string, sha256: string, progress?: () => void): Promise<{ close(): void }> {
  const file = await retryBusy(() => openPlainFile(folder, name));
  try {
    const hash = createHash('sha256');
    let start = '';
    for (let at = 0; at <= DOWNLOAD_MAX; ) {
      progress?.();
      const piece = await file.read(at, PIECE);
      if (at === 0) start = piece.toString('latin1', 0, 2);
      hash.update(piece);
      at += piece.length;
      if (piece.length < PIECE) break;
    }
    // A Windows program starts with "MZ"; anything else is not run.
    if (start === 'MZ' && hash.digest('hex') === sha256) return file;
    throw Object.assign(new Error('installer changed after download'), { code: 'Changed' });
  } catch (error) {
    file.close();
    throw error;
  }
}
