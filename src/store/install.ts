// Installs the official AI CLIs on Windows, each the way its own installer does: the published file, checked against the
// published hash, run or unpacked with no shell in between. Nothing here reads or asks for a sign-in.
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { missing } from '../lib/files.ts';
import { withoutLast } from '../lib/text.ts';
import { NativeError, removeTree } from '../native/index.ts';
import { Fail } from '../shared/failure.ts';
import { utf8 } from './fault.ts';
import { extractTarGz, extractZip } from './install/archive.ts';
import { DownloadError, digestOf } from './install/download.ts';
import { AGY_MANIFEST_HOST, AGY_PAYLOAD_PATH, allowedUrl, loopbackOrigin, validVersion } from './install/hosts.ts';
import { place, putBackCut } from './install/place.ts';

export { extractTarGz, extractZip, sanitizeArchivePath } from './install/archive.ts';
export {
  DownloadError, IDLE_TIMEOUT, METADATA_LIMIT, type Reach, type Writer, continueDownload, defaultDownload, defaultFetch, digestOf, downloadWith, fetchHead,
  isWriteFailure, requestOf, userAgent, writeFailure,
} from './install/download.ts';
export { allowedUrl, loopbackOrigin, validVersion, validateUrl } from './install/hosts.ts';
export { type PathValue, type UserPath, pathWith, registerPath } from './install/user_path.ts';

export type Installable = 'claude' | 'codex' | 'gemini';
export interface InstallRequest {
  vendor: string;
  windows: boolean;
  /** `x86_64` or `arm64`, in either of their names. */
  arch?: string;
  dataDir: string;
  destination: string;
  /** The person's own folder, where Claude Code's installer puts its program. */
  userProfile?: string;
  sources?: { claudeBase?: string; codexRelease?: string; agyBase?: string; allowedHosts?: readonly string[]; loopback?: string };
}
export type Stage = 'prerequisite' | 'download' | 'verify' | 'install' | 'done' | 'failed';
export interface InstallProgress {
  stage: Stage;
  key: string | null;
  detail: string | null;
}
export type Installed = { command: string; prefix: string[] } | { alreadyRunning: true };

/** What an install needs from the rest of the program. */
export interface InstallPorts {
  /** A small document, held in memory. */
  fetch(url: string): Promise<Uint8Array>;
  /** Writes a file and answers its SHA-256 in hexadecimal; closed by then, and gone when it fails. */
  download(url: string, dest: string): Promise<string>;
  /** Adds a folder to the person's PATH. */
  register(dir: string): Promise<void>;
  /** Starts this very program, never through a shell, with no input to read, and answers when it ended. `signal` ends it and
   * everything it started. */
  run(program: string, args: readonly string[], cwd: string, signal?: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }>;
  progress(event: InstallProgress): void;
}

/** How long `agy install` (which only sets PATH and shell settings) may run before it is ended. */
export const AGY_SETUP_LIMIT = 60_000;
/** The same for `agy --version`, on a PC that is busy. */
const AGY_VERSION_LIMIT = 20_000;

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const REASONS = { write: 'reason.setup.write', timeout: 'reason.setup.timeout', connection: 'reason.setup.connection', refused: 'reason.setup.blocked' } as const;
const reasonOf = (error: unknown): string => REASONS[error instanceof DownloadError ? error.fault : 'refused'];
/** Does `work`; a failure gets the key and the words the screen shows. */
const or = async <T>(key: string | ((error: unknown) => string), what: string, work: () => Promise<T> | T): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw new Fail(typeof key === 'string' ? key : key(error), what ? `${what}: ${words(error)}` : words(error));
  }
};
const isFile = (path: string): Promise<boolean> => stat(path).then((s) => s.isFile(), () => false);

/** The staging folder, empty. A link, in it or in its place, goes by itself: what it leads to is not ours. */
async function emptied(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true }).catch(() => {});
  await removeTree(dir, { keepRoot: true }).catch(async (error: unknown) => {
    if (!(error instanceof NativeError && error.code === 'NotADirectory')) return;
    await removeTree(dir);
    await mkdir(dir);
  }).catch(() => {});
}

interface Work {
  readonly ports: InstallPorts;
  readonly request: InstallRequest;
  readonly arch: string;
  /** Throws for an address outside the official hosts, or outside the loopback source. */
  check(url: string): void;
  readonly tmp: string;
  /** Downloads never share a folder with what is unpacked: an archive must not be published as release content. */
  readonly downloads: string;
  stage(stage: Stage): void;
}

/** The staging folders of the installs running now. Two installs of one CLI would delete each other's files. */
const running = new Set<string>();

/** Installs one CLI. Throws a `Fail` with the key and the words the screen shows, already reported as the `failed` stage. */
export async function installWindows(request: InstallRequest, ports: InstallPorts): Promise<Installed> {
  const { vendor, sources = {} } = request;
  const say = (stage: Stage, key: string | null = null, detail: string | null = null): void => ports.progress({ stage, key, detail });
  const reported = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      const fail = error instanceof Fail ? error : new Fail('error.setup.install', words(error));
      say('failed', fail.key, fail.detail ?? fail.key);
      throw fail;
    }
  };
  return reported(async () => {
    if (!request.windows) throw new Fail('error.setup.unsupported', 'Only Windows installation is currently supported');
    const install = Object.hasOwn(INSTALL, vendor) ? INSTALL[vendor as Installable] : undefined;
    if (!install) throw new Fail('error.setup.unsupported', `Unsupported vendor: ${vendor}`);
    const loopback = sources.loopback === undefined ? null : loopbackOrigin(sources.loopback);
    // Tests point every download at one loopback server; then nothing else, official hosts included, is reachable.
    if (sources.loopback !== undefined && loopback === null) {
      throw new Fail('error.setup.download', `Only a loopback address may replace the official sources: ${sources.loopback}`);
    }
    // One staging folder per CLI, so installing both at once cannot clean up the other's files.
    const tmp = join(request.dataDir, 'install-tmp', vendor);
    // The same CLI is already being installed (its card was closed and opened again): that install reports its own progress.
    if (running.has(tmp)) return { alreadyRunning: true };
    running.add(tmp);
    try {
      await emptied(tmp);
      say('prerequisite');
      const command = await install({
        ports, request, tmp, arch: request.arch ?? 'x86_64', downloads: join(tmp, 'download'), stage: say,
        check: (url) => {
          try {
            allowedUrl(url, sources.allowedHosts ?? [], loopback);
          } catch (error) {
            throw new Fail('error.setup.download', words(error));
          }
        },
      });
      say('done');
      return { command, prefix: [] };
    } finally {
      await removeTree(tmp).catch(() => {});
      running.delete(tmp);
    }
  });
}

const makeFolders = async ({ request, downloads }: Work): Promise<void> => {
  await or('reason.setup.write', 'Failed to create destination directory', () => mkdir(request.destination, { recursive: true }));
  await or('reason.setup.write', 'Failed to create download directory', () => mkdir(downloads, { recursive: true }));
};
const fetched = (work: Work, url: string, what: string): Promise<Uint8Array> => {
  work.check(url);
  return or(reasonOf, `Failed to fetch ${what}`, () => work.ports.fetch(url));
};
const json = (bytes: Uint8Array, what: string): Promise<unknown> => or('error.setup.download', `Failed to parse ${what}`, () => JSON.parse(utf8(bytes)) as unknown);
/** What stands at the end of some fields; undefined when any is missing. */
const at = (value: unknown, ...fields: string[]): unknown =>
  fields.reduce<unknown>((inner, name) => (typeof inner === 'object' && inner !== null && Object.hasOwn(inner, name) ? (inner as Record<string, unknown>)[name] : undefined), value);

/** Brings a file and compares its hash with the published one. One that fails or does not match is deleted at once. */
async function verified(work: Work, url: string, part: string, expected: string, what: string, algorithm: 'sha256' | 'sha512' = 'sha256'): Promise<void> {
  work.check(url);
  const drop = (): Promise<void> => rm(part, { force: true }).catch(() => {});
  const digest = await or(reasonOf, `Failed to download ${what}`, () => work.ports.download(url, part)).catch(async (error: unknown) => {
    await drop();
    throw error;
  });
  work.stage('verify');
  let got = digest;
  if (algorithm !== 'sha256') {
    got = await digestOf(part, undefined, algorithm).catch(async (error: unknown) => {
      await drop();
      throw new Fail('reason.setup.write', `Failed to read the ${what} download: ${words(error)}`);
    });
  }
  if (got.toLowerCase() === expected.toLowerCase()) return;
  await drop();
  throw new Fail('reason.setup.checksum', `Checksum mismatch for ${what}: expected ${expected}, got ${got}`);
}

const PLATFORMS: Record<string, { claude: string; triple: string; agy: string }> = {
  x64: { claude: 'win32-x64', triple: 'x86_64-pc-windows-msvc', agy: 'windows_amd64' },
  arm64: { claude: 'win32-arm64', triple: 'aarch64-pc-windows-msvc', agy: 'windows_arm64' },
};
const platformOf = (arch: string) => {
  const name = arch === 'x86_64' ? 'x64' : arch === 'aarch64' ? 'arm64' : arch;
  const platform = Object.hasOwn(PLATFORMS, name) ? PLATFORMS[name] : undefined;
  if (!platform) throw new Fail('error.setup.unsupported', `Unsupported Windows architecture: ${arch}`);
  return platform;
};

async function installClaude(work: Work): Promise<string> {
  const { request, ports, tmp, downloads } = work;
  const base = withoutLast(request.sources?.claudeBase ?? 'https://downloads.claude.ai/claude-code-releases', '/');
  work.check(base);
  await makeFolders(work);
  work.stage('download');
  const latest = await fetched(work, `${base}/latest`, 'latest Claude version');
  const version = await or('error.setup.download', 'Unexpected version string returned for Claude', () => utf8(latest).trim());
  // The version names a file in the staging folder: `..\` or a drive's letter there would write outside it.
  if (!validVersion(version)) throw new Fail('error.setup.download', `Unexpected version string returned for Claude: ${JSON.stringify(version)}`);
  const manifest = await json(await fetched(work, `${base}/${version}/manifest.json`, 'Claude manifest'), 'Claude manifest JSON');
  const platform = platformOf(work.arch).claude;
  const checksum = at(manifest, 'platforms', platform, 'checksum');
  if (typeof checksum !== 'string') throw new Fail('error.setup.unsupported', `Platform ${platform} missing checksum in manifest`);
  const part = join(downloads, `claude-${version}-${platform}.exe.part`);
  await verified(work, `${base}/${version}/${platform}/claude.exe`, part, checksum, 'Claude executable');
  work.stage('install');
  const staged = join(tmp, `claude-${version}-${platform}.exe`);
  await or('error.setup.install', 'Failed to stage Claude executable', () => rename(part, staged));
  const { code, stdout, stderr } = await or('error.setup.install', 'Failed to run Claude installer', () => ports.run(staged, ['install'], request.dataDir));
  if (code !== null && code !== 0) {
    const said = stderr.trim() || stdout.trim();
    throw new Fail('error.setup.install', said ? `Claude installer failed with exit code ${code}: ${said}` : `Claude installer exited with exit code ${code}`);
  }
  // The installer decides where its program goes: the person's own folder, whatever destination was asked.
  const profile = request.userProfile ?? process.env.USERPROFILE ?? process.env.HOME;
  for (const program of [...(profile === undefined ? [] : [join(profile, '.local', 'bin', 'claude.exe')]), join(request.destination, 'claude.exe')]) {
    if (await isFile(program)) return registered(work, program);
  }
  throw new Fail('error.setup.install', 'Claude installer completed but claude.exe was not found in installed location');
}
const registered = async ({ ports }: Work, program: string): Promise<string> => {
  await or('error.setup.install', 'Failed to register PATH for destination', () => ports.register(dirname(program)));
  return program;
};

async function installCodex(work: Work): Promise<string> {
  const { request, tmp, downloads } = work;
  const source = request.sources?.codexRelease ?? 'https://api.github.com/repos/openai/codex/releases/latest';
  work.check(source);
  // Before the download, which may fail: a Codex an earlier Faber was killed over is there again either way.
  await putBackCut(request.destination);
  await makeFolders(work);
  work.stage('download');
  const release = await json(await fetched(work, source, 'Codex release metadata'), 'Codex release metadata');
  const assets = at(release, 'assets');
  if (!Array.isArray(assets)) throw new Fail('error.setup.download', 'Codex release metadata has no assets array');
  const { triple } = platformOf(work.arch);
  // By its whole name: the same release has helpers whose names contain this one.
  const names = [`codex-${triple}.exe.zip`, `codex-${triple}.zip`, `codex-${triple}.tar.gz`];
  const asset: unknown = assets.find((one) => names.includes(String(at(one, 'name') ?? '').toLowerCase()));
  if (asset === undefined) throw new Fail('error.setup.unsupported', `No matching official Codex release asset found for Windows ${work.arch}`);
  const [url, digest] = [at(asset, 'browser_download_url'), at(asset, 'digest')];
  if (typeof url !== 'string') throw new Fail('error.setup.download', 'Missing browser_download_url in Codex release asset');
  if (typeof digest !== 'string') throw new Fail('error.setup.download', 'Missing digest in Codex release asset');
  const part = join(downloads, `codex-${triple}.part`);
  await verified(work, url, part, digest.replace(/^sha256:/, ''), 'Codex archive');
  work.stage('install');
  const staging = join(tmp, 'codex-staging');
  return or('error.setup.install', '', async () => {
    // What an earlier install left there would be published with this one: while any of it stays, nothing is.
    await removeTree(staging).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
    await mkdir(staging, { recursive: true });
    await (url.endsWith('.zip') ? extractZip(part, staging) : extractTarGz(part, staging));
    const program = await promote(staging, triple);
    await publish(staging, request.destination);
    const installed = join(request.destination, program);
    if (!(await isFile(installed))) throw new Error(`Codex binary not found in destination at ${installed}`);
    return registered(work, installed);
  });
}

/** Finds the program in what was unpacked, under the name it is started by. */
async function promote(staging: string, triple: string): Promise<string> {
  for (const dir of ['', 'bin']) {
    const program = join(dir, 'codex.exe');
    const long = join(staging, dir, `codex-${triple}.exe`);
    if (await isFile(join(staging, program))) return program;
    if (!(await isFile(long))) continue;
    await rename(long, join(staging, program));
    return program;
  }
  throw new Error(`Official Codex binary (codex.exe or codex-${triple}.exe) not found in extracted archive`);
}
/** Puts what was unpacked over what is there, a Codex now running included: until every file is ready, the old one stays. */
async function publish(from: string, to: string): Promise<void> {
  const entries = await readdir(from, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  await place(files.map((file) => ({ from: file, to: join(to, relative(from, file)) })), { root: to, replace: true });
}

/** Antigravity's CLI, as its official installer does: the manifest of this platform, the program it names checked against the
 * manifest's SHA-512 and copied to `destination` as `agy.exe`, then `agy.exe install` for PATH and shell settings. As in the
 * official script, that last step failing does not fail the install: the program is in place and Faber finds it there. */
async function installAgy(work: Work): Promise<string> {
  const { request, ports, downloads } = work;
  const base = request.sources?.agyBase?.replace(/(?<!\/)\/+$/, '') ?? `https://${AGY_MANIFEST_HOST}`;
  const platform = platformOf(work.arch).agy;
  const source = `${base}/manifests/${platform}.json`;
  work.check(source);
  const program = join(request.destination, 'agy.exe');
  // An agy.exe already there updates itself, and may be running, so it is left alone, unless it is one an earlier Faber was cut
  // copying: that one has the name and does not start.
  const there = await isFile(program);
  if (there && (await starts(ports, program, request.destination))) return program;
  await makeFolders(work);
  work.stage('download');
  const manifest = await json(await fetched(work, source, 'the Antigravity manifest'), 'the Antigravity manifest');
  const [version, url, sha512] = ['version', 'url', 'sha512'].map((field) => at(manifest, field));
  if (typeof version !== 'string' || typeof url !== 'string' || typeof sha512 !== 'string') {
    throw new Fail('error.setup.download', `The Antigravity manifest lacks version, url or sha512: ${JSON.stringify(manifest)}`);
  }
  if (!validVersion(version) || !/^[0-9a-f]{128}$/i.test(sha512)) throw new Fail('error.setup.download', `Unexpected Antigravity manifest: ${JSON.stringify(manifest)}`);
  work.check(url);
  if (!new URL(url).pathname.startsWith(AGY_PAYLOAD_PATH)) throw new Fail('error.setup.download', `The Antigravity binary is outside ${AGY_PAYLOAD_PATH}: ${url}`);
  const part = join(downloads, `agy-${version}-${platform}.exe.part`);
  await verified(work, url, part, sha512, 'Antigravity CLI', 'sha512');
  work.stage('install');
  // Never over a good agy.exe that appeared meanwhile: it may be running.
  await or('error.setup.install', 'Failed to place agy.exe', () => place([{ from: part, to: program }], { root: request.destination, replace: there }));
  await runWithin(AGY_SETUP_LIMIT, ports, program, ['install'], request.destination).catch(() => {});
  if (!(await isFile(program))) throw new Fail('error.setup.install', `agy.exe was not found at ${program}`);
  return program;
}
/** Runs the program for `limit` at most; undefined when it takes longer, and it is ended. Rejects when it does not start. */
async function runWithin(limit: number, ports: InstallPorts, program: string, args: readonly string[], cwd: string): Promise<{ code: number | null } | undefined> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const over = new Promise<undefined>((done) => {
    timer = setTimeout(() => {
      stop.abort();
      done(undefined);
    }, limit);
  });
  return Promise.race([ports.run(program, args, cwd, stop.signal), over]).finally(() => clearTimeout(timer));
}
/** Whether it says its version. One that takes its time is not a broken one. */
const starts = (ports: InstallPorts, program: string, cwd: string): Promise<boolean> =>
  runWithin(AGY_VERSION_LIMIT, ports, program, ['--version'], cwd).then((ran) => ran === undefined || ran.code === 0, () => false);

const INSTALL: Record<Installable, (work: Work) => Promise<string>> = { claude: installClaude, codex: installCodex, gemini: installAgy };
