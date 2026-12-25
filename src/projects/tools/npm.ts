// A server's npm packages, pinned ahead of time: the install never resolves a version and never runs a package's script. Each
// package is brought from the registry itself, checked against its SHA-512 and unpacked where the pinned tree says.
import { mkdir, open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Fail } from '../../shared/failure.ts';
import type { NpmPackage, ToolServer } from '../../shared/projects.ts';
import { DownloadError, digestOf, IDLE_TIMEOUT, type Reach, requestOf, userAgent, validVersion } from '../../store/install.ts';
import { type TemporaryCopy, temporaryCopy } from './kits/files.ts';
import { portableName, portablePath } from './names.ts';
import { parsedJson } from './npm/file.ts';
import { ARCHIVE_LIMIT, extractPackage, SERVER_LIMIT } from './unpack.ts';

const REGISTRY = 'https://registry.npmjs.org';
const PACKAGES = 512;
const fail = (what: 'host' | 'integrity' | 'size' | 'tree'): Fail => new Fail(`error.tools.${what}`);

function packageName(name: string): boolean {
  const word = (part: string): boolean => portableName(part) && /^[a-z0-9_.-]+$/.test(part);
  if (!name.startsWith('@')) return word(name);
  const slash = name.indexOf('/');
  return slash > 0 && word(name.slice(1, slash)) && word(name.slice(slash + 1));
}
/** The address, only when it is the registry's own: no other host, port, user, query or fragment. */
function registryUrl(raw: string): URL {
  // What comes before the path is compared as written: a parser would forgive `:443` or `user@`.
  if (!raw.startsWith(`${REGISTRY}/`) || !URL.canParse(raw)) throw fail('host');
  const url = new URL(raw);
  if (url.origin !== REGISTRY || url.username !== '' || url.password !== '' || /[?#]/.test(raw)) throw fail('host');
  return url;
}
const sha512 = (integrity: string): boolean => {
  const text = integrity.startsWith('sha512-') ? integrity.slice(7) : '';
  const bytes = Buffer.from(text, 'base64');
  return bytes.length === 64 && bytes.toString('base64') === text;
};
/** `node_modules/a/node_modules/b`: every folder on the way is a package listed before, and the last is this one. */
function checkPlace({ path, package: name }: NpmPackage, before: ReadonlySet<string>): void {
  const parts = path.startsWith('node_modules/') ? path.slice('node_modules/'.length).split('/node_modules/') : [];
  if (parts.length === 0 || !parts.every(packageName) || parts.at(-1) !== name) throw fail('tree');
  const way = (count: number): string => `node_modules/${parts.slice(0, count).join('/node_modules/')}`.toLowerCase();
  for (let count = 1; count < parts.length; count++) if (!before.has(way(count))) throw fail('tree');
}
/** Throws unless the whole tree is pinned and stays in its folder. Nothing is asked of the network before this. */
function validate({ tree = [], entry, package: name, version }: ToolServer): void {
  if (tree.length === 0) return;
  if (!portablePath(entry)) throw fail('tree');
  if (tree.length > PACKAGES) throw fail('size');
  const [root] = tree;
  if (root!.path !== '' || root!.package !== name || root!.version !== version) throw fail('tree');
  const paths = new Set<string>();
  for (const one of tree) {
    registryUrl(one.url);
    if (!sha512(one.integrity)) throw fail('integrity');
    if (!packageName(one.package) || !validVersion(one.version) || paths.has(one.path.toLowerCase())) throw fail('tree');
    paths.add(one.path.toLowerCase());
    if (one.path !== '') checkPlace(one, paths);
  }
}

async function checkIntegrity({ integrity }: NpmPackage, archive: string): Promise<void> {
  if ((await stat(archive)).size > ARCHIVE_LIMIT) throw fail('size');
  const digest = await digestOf(archive, undefined, 'sha512');
  if (integrity !== `sha512-${Buffer.from(digest, 'hex').toString('base64')}`) throw fail('integrity');
}
/** Unpacks a server into `dest`: its one package, or every package of its pinned tree. */
export async function extractTree(server: ToolServer, root: string, packages: ReadonlyMap<string, string>, dest: string): Promise<void> {
  validate(server);
  if (!server.tree?.length) return extractPackage(root, dest);
  const budget = { files: 0, bytes: 0 };
  for (const one of server.tree) {
    const archive = one.path === '' ? root : packages.get(one.path);
    if (archive === undefined) throw fail('tree');
    await checkIntegrity(one, archive);
    const target = join(dest, one.path);
    await extractPackage(archive, target, { budget, pinnedTree: true });
    const said = await readFile(join(target, 'package.json')).then(parsedJson).catch(() => undefined) as { name?: unknown; version?: unknown } | null | undefined;
    if (said?.name !== one.package || said.version !== one.version) throw fail('tree');
  }
}

/** Downloads one package without following any redirect; answers the bytes that came. */
async function bring(url: string, path: string, reach: Reach, room: number): Promise<number> {
  const idle = reach.idle ?? IDLE_TIMEOUT;
  const silence = new AbortController();
  const signal = reach.signal ? AbortSignal.any([reach.signal, silence.signal]) : silence.signal;
  const heard = async <T>(work: Promise<T>): Promise<T> => {
    const timer = setTimeout(() => silence.abort(), idle);
    try {
      return await work;
    } catch (e) {
      if (silence.signal.aborted) throw new DownloadError('timeout', `no answer for ${idle / 1000} s: ${url}`, e);
      throw reach.signal?.aborted ? e : new DownloadError('connection', `${e instanceof Error ? e.message : String(e)} (${url})`, e);
    } finally {
      clearTimeout(timer);
    }
  };
  const response = await heard(requestOf(reach)(url, { headers: { 'user-agent': userAgent(reach.version), 'accept-encoding': 'identity' }, redirect: 'manual', signal }));
  const body = response.body?.getReader();
  try {
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) throw fail('host');
    if (!response.ok) throw new Error(`HTTP error ${response.status} ${response.statusText}`.trimEnd());
    const file = await open(path, 'wx');
    let came = 0;
    try {
      for (;;) {
        const piece = body ? (await heard(body.read())).value : undefined;
        if (piece === undefined) return came;
        if ((came += piece.length) > room) throw fail('size');
        await file.writeFile(piece);
      }
    } finally {
      await file.close();
    }
  } finally {
    void body?.cancel().catch(() => {});
  }
}
export interface TreeFiles {
  /** Every file made, so its caller deletes them whatever happens. */
  readonly files: TemporaryCopy[];
  readonly packages: Map<string, string>;
}
/** Downloads every package of the tree beside each other in `folder`. The first file is the server's own package. */
export async function downloadTree(server: ToolServer, folder: string, reach: Reach, { files, packages }: TreeFiles): Promise<void> {
  validate(server);
  await mkdir(folder, { recursive: true });
  let room = SERVER_LIMIT;
  for (const one of server.tree ?? []) {
    const { href, pathname } = registryUrl(one.url);
    const file = await temporaryCopy(folder, '.download-');
    files.push(file);
    room -= await bring(reach.loopback ? `${reach.loopback}${pathname}` : href, file.path, reach, room);
    if (one.path !== '') packages.set(one.path, file.path);
  }
}
/** Deletes downloaded files, as far as the system lets it. */
export const dropFiles = async (files: readonly TemporaryCopy[]): Promise<void> => {
  for (const file of files) await file.done();
};
