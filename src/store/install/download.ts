// Downloads: only from the hosts of `hosts.ts`, every redirect checked before it is followed, and never waiting for ever on a
// server that went silent.
import { createHash, type Hash } from 'node:crypto';
import { type FileHandle, open, rm, stat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { isMainThread } from 'node:worker_threads';
import { type PublicAsk, publicFetch } from '../../lib/public_request.ts';
import { type Workers, workers } from '../../lib/workers.ts';
import { allowedUrl } from './hosts.ts';

/** The most a metadata document may hold. A server that sends more is refused, so it cannot fill memory. */
export const METADATA_LIMIT = 4 * 1024 * 1024;
/** How long a connection may stay silent, while connecting or between two received chunks, before a download fails. */
export const IDLE_TIMEOUT = 60_000;
const REDIRECTS = 10;

/** `write`: this computer failed (a full disk, a locked file), not the network. `refused`: the server or the address. */
export type DownloadFault = 'timeout' | 'connection' | 'write' | 'refused';
export class DownloadError extends Error {
  readonly fault: DownloadFault;
  constructor(fault: DownloadFault, message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'DownloadError';
    this.fault = fault;
  }
}
/** The error with every cause under it: the request's own text is only "fetch failed". */
const wordsOf = (error: unknown): string => {
  const lines: string[] = [];
  for (let at = error; at instanceof Error && lines.length < 8; at = at.cause) if (at.message && !lines.some((line) => line.includes((at as Error).message))) lines.push(at.message);
  return lines.join(': ') || String(error);
};
export const writeFailure = (error: unknown): DownloadError => new DownloadError('write', `could not write the file: ${wordsOf(error)}`, error);
export const isWriteFailure = (error: unknown): boolean => error instanceof DownloadError && error.fault === 'write';
const refused = (message: string): DownloadError => new DownloadError('refused', message);

/** How Faber names itself to every host. The release host's API refuses a request with no name (2026-11-27). */
export const userAgent = (version: string): string => `Faber/${version} (https://github.com/startRED/faber)`;

export interface Reach {
  /** Names Faber's version to the host. */
  readonly version: string;
  /** For tests: the one origin that answers for every host. */
  readonly loopback?: string | null;
  readonly idle?: number;
  readonly signal?: AbortSignal;
  /** For tests. */
  readonly request?: (url: string, ask: PublicAsk) => Promise<Response>;
}
/** How a host is asked: through the person's proxy, but for the server of a test, which is this computer. */
export const requestOf = ({ request, loopback }: Reach): NonNullable<Reach['request']> => request ?? (loopback ? fetch : publicFetch);

/** The answer to a GET, whose body is read through `next`: it fails after `idle` of silence. */
interface Answer {
  readonly status: number;
  readonly length: number | null;
  /** The next piece, or null at the end. */
  next(): Promise<Uint8Array | null>;
  close(): void;
}

async function get(url: string, reach: Reach, range?: string): Promise<Answer> {
  const idle = reach.idle ?? IDLE_TIMEOUT;
  const stop = new AbortController();
  const signal = reach.signal ? AbortSignal.any([reach.signal, stop.signal]) : stop.signal;
  /** One wait on the network, with its own limit. */
  const heard = async <T>(work: Promise<T>): Promise<T> => {
    const timer = setTimeout(() => stop.abort(), idle);
    try {
      return await work;
    } catch (error) {
      if (reach.signal?.aborted) throw error;
      if (stop.signal.aborted) throw new DownloadError('timeout', `no answer for ${idle / 1000} s: ${url}`, error);
      throw new DownloadError('connection', `${wordsOf(error)} (${url})`, error);
    } finally {
      clearTimeout(timer);
    }
  };
  // No compression on the way: what is hashed is what the host published.
  const headers = { 'user-agent': userAgent(reach.version), 'accept-encoding': 'identity', ...(range === undefined ? {} : { range: `bytes=${range}` }) };
  let at = url;
  for (let hops = 0; ; hops++) {
    try {
      allowedUrl(at, [], reach.loopback ?? null);
    } catch (error) {
      throw refused(wordsOf(error));
    }
    const response = await heard(requestOf(reach)(at, { headers, redirect: 'manual', signal }));
    const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (next === null) return answered(response, heard, stop);
    await response.body?.cancel().catch(() => {});
    if (hops >= REDIRECTS) throw refused(`Too many redirects: ${url}`);
    if (!URL.canParse(next, at)) throw refused(`Invalid redirect from ${at}`);
    at = new URL(next, at).href;
  }
}
async function answered(response: Response, heard: <T>(work: Promise<T>) => Promise<T>, stop: AbortController): Promise<Answer> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw refused(`HTTP error ${response.status} ${response.statusText}`.trimEnd());
  }
  const reader = response.body?.getReader();
  const length = response.headers.get('content-length');
  return {
    status: response.status,
    length: length === null || !/^\d+$/.test(length) ? null : Number(length),
    next: async () => (reader ? ((await heard(reader.read())).value ?? null) : null),
    close: () => {
      reader?.cancel().catch(() => {});
      stop.abort();
    },
  };
}

// ---- Small documents, held in memory ----

async function bodyOf(answer: Answer, limit: number, url: string): Promise<Buffer> {
  const tooBig = (): DownloadError => refused(`The document is larger than ${limit} bytes: ${url}`);
  try {
    if (answer.length !== null && answer.length > limit) throw tooBig();
    const pieces: Uint8Array[] = [];
    let size = 0;
    for (let piece = await answer.next(); piece; piece = await answer.next()) {
      size += piece.length;
      if (size > limit) throw tooBig();
      pieces.push(piece);
    }
    return Buffer.concat(pieces);
  } finally {
    answer.close();
  }
}

/**
 * A metadata document. A request that never reached the host is tried once more a second later: a fresh PC's first connection
 * can fail once and work right after (2026-11-27). An answer from the host, even an error, is final, and a full silence is not
 * waited twice.
 */
export async function defaultFetch(url: string, reach: Reach): Promise<Buffer> {
  const answer = await get(url, reach).catch(async (error: unknown) => {
    if (!(error instanceof DownloadError) || error.fault !== 'connection') throw error;
    await sleep(1000, undefined, reach.signal ? { signal: reach.signal } : {});
    return get(url, reach);
  });
  return bodyOf(answer, METADATA_LIMIT, url);
}

/** The first `length` bytes of a file, however long it is. */
export async function fetchHead(url: string, length: number, reach: Reach): Promise<Buffer> {
  const answer = await get(url, reach, `0-${Math.max(length - 1, 0)}`);
  try {
    const pieces: Uint8Array[] = [];
    let size = 0;
    for (let piece = await answer.next(); piece && size < length; piece = size < length ? await answer.next() : null) {
      pieces.push(piece);
      size += piece.length;
    }
    return Buffer.concat(pieces).subarray(0, length);
  } finally {
    answer.close();
  }
}

// ---- Long files, on the disk ----

/** Where a download is written. */
export interface Writer {
  write(bytes: Uint8Array): Promise<unknown>;
  close(): Promise<void>;
}
const onDisk = async (path: string, flags: string): Promise<Writer> => {
  const file = await open(path, flags);
  return { write: (bytes) => file.writeFile(bytes), close: () => file.close() };
};
const wrote = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (error) {
    throw writeFailure(error);
  }
};

/** Writes what is left of `answer`, hashing as it goes. The file is closed when this returns or throws. */
async function stream(answer: Answer, create: () => Promise<Writer>, hash: Hash, came: (piece: Uint8Array) => void = () => {}, landed: () => void = () => {}): Promise<void> {
  let out: Writer | null = null;
  try {
    out = await wrote(create());
    for (let piece = await answer.next(); piece; piece = await answer.next()) {
      came(piece);
      hash.update(piece);
      await wrote(out.write(piece));
      landed();
    }
    const done = out;
    out = null;
    await wrote(done.close());
  } finally {
    answer.close();
    await out?.close().catch(() => {});
  }
}

/** Brings a file to `dest` and answers its SHA-256 in lower case. The file is closed by then, so it can be renamed, run or
 * deleted, and a failure deletes it. */
export async function downloadWith(url: string, dest: string, reach: Reach, create: (path: string) => Promise<Writer> = (path) => onDisk(path, 'w')): Promise<string> {
  const hash = createHash('sha256');
  try {
    await stream(await get(url, reach), () => create(dest), hash);
  } catch (error) {
    await rm(dest, { force: true }).catch(() => {});
    throw error;
  }
  return hash.digest('hex');
}
export const defaultDownload = (url: string, dest: string, reach: Reach): Promise<string> => downloadWith(url, dest, reach);

/** The digest of a file on the disk, only reading it, a megabyte at a time. */
export async function hashWhole(path: string, algorithm: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash(algorithm);
  const file: FileHandle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) return hash.digest('hex');
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
}
/** Below this a digest takes a few milliseconds, less than a thread takes to start. */
const SMALL = 8 * 1024 * 1024;
/** The digest of a file. A large one, of gigabytes at times, is read in a thread of its own that ends with it or with `signal`:
 * the shared one would keep every other job waiting for a minute. */
export async function digestOf(path: string, signal?: AbortSignal, algorithm = 'sha256', thread: () => Workers = workers): Promise<string> {
  signal?.throwIfAborted();
  if (!isMainThread || (await stat(path)).size <= SMALL) return hashWhole(path, algorithm, signal);
  const own = thread();
  const stop = (): void => void own.close();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return await own.run('hashWhole', path, algorithm);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    await own.close();
  }
}

/**
 * Brings a long file of `size` bytes to `dest`, going on from what an earlier try left there, and answers the SHA-256 of the
 * whole. A failure keeps what came. `heard` gets the length on the disk while it grows; the last call, when the whole is read
 * again because a part of it was there before, says `false`.
 */
export async function continueDownload(url: string, dest: string, size: number, reach: Reach, heard: (length: number, growing: boolean) => void): Promise<string> {
  const lengthOf = async (): Promise<number> => (await stat(dest)).size;
  let have = await lengthOf().catch(() => 0);
  if (have > size) {
    await wrote(rm(dest));
    have = 0;
  }
  // What comes from the first byte on is hashed on its way.
  const hash = createHash('sha256');
  let from = have;
  if (have < size) {
    const answer = await get(url, reach, `${have}-`);
    if (answer.status !== 206 && have > 0) {
      // This server sends it all again.
      from = have = 0;
    }
    const came = (piece: Uint8Array): void => {
      if (have + piece.length > size) throw refused(`more than the ${size} bytes the page says: ${url}`);
      have += piece.length;
    };
    await stream(answer, () => onDisk(dest, from > 0 ? 'a' : 'w'), hash, came, () => heard(have, true));
    if (have < size) throw new DownloadError('connection', `the connection ended at ${have} of ${size} bytes: ${url}`);
  }
  // What was hashed came over the network: the disk has to hold as much.
  if ((await wrote(lengthOf())) !== size) throw refused(`another program changed ${dest}`);
  if (from === 0) return hash.digest('hex');
  heard(have, false);
  return digestOf(dest, reach.signal).catch((error: unknown) => {
    throw reach.signal?.aborted ? error : writeFailure(error);
  });
}
