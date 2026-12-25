// Where Faber may download from: official HTTPS hosts and nothing else, asked again for every redirect.
import { isIPv4 } from 'node:net';

const OFFICIAL_HOSTS: readonly string[] = [
  'downloads.claude.ai', 'antigravity-cli-auto-updater-974169037036.us-central1.run.app', 'api.github.com', 'github.com', 'codeload.github.com',
  'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'registry.npmjs.org', 'files.pythonhosted.org', 'download.pytorch.org',
  'download-r2.pytorch.org', 'pypi.nvidia.com', 'huggingface.co', 'cdn-lfs.huggingface.co', 'kenney.nl', 'ftp.osuosl.org',
];
/** The model site serves its files from hosts that change by region and over time, and asks for the whole domain to be allowed
 * (huggingface.co/docs/hub/models-downloading, read 2026-12-23). What comes from it is checked against a digest. */
const MODEL_FILES_DOMAIN = '.hf.co';
/** Antigravity's installer (antigravity.google/cli/install.ps1, read 2026-11-23) asks this host for a manifest per platform. */
export const AGY_MANIFEST_HOST = 'antigravity-cli-auto-updater-974169037036.us-central1.run.app';
/** The manifest's binary lives on a host shared by anyone's folders: only this folder of it is official, for every download and
 * every redirect. */
const AGY_PAYLOAD_HOST = 'storage.googleapis.com';
export const AGY_PAYLOAD_PATH = '/antigravity-public/antigravity-cli/';

const read = (url: string): URL => {
  try {
    return new URL(url);
  } catch (error) {
    throw new Error(`Invalid URL: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};

/** Throws unless the address uses HTTPS and points to an official host (and to one of `allowed`, when there are any). */
export function validateUrl(url: string, allowed: readonly string[] = []): void {
  // The parser that reads the address here is the one that sends the request: they cannot disagree about the host.
  const parsed = read(url);
  if (parsed.protocol !== 'https:') throw new Error(`URL must use HTTPS: ${url}`);
  const host = parsed.hostname;
  if (!host) throw new Error(`Empty host in URL: ${url}`);
  const official = OFFICIAL_HOSTS.includes(host) || host.endsWith(MODEL_FILES_DOMAIN) || (host === AGY_PAYLOAD_HOST && parsed.pathname.startsWith(AGY_PAYLOAD_PATH));
  if (!official) throw new Error(`Host '${host}' is not in official hosts list`);
  if (allowed.length > 0 && !allowed.some((one) => one.toLowerCase() === host)) throw new Error(`Host '${host}' is not in allowed hosts list`);
}

/** `http://127.0.0.1:<port>` (or `[::1]`) as an origin, for tests that serve every download themselves; null for any other. */
export function loopbackOrigin(raw: string): string | null {
  if (!URL.canParse(raw)) return null;
  const { protocol, hostname, port, origin } = new URL(raw);
  const local = hostname === '[::1]' || (isIPv4(hostname) && hostname.startsWith('127.'));
  return protocol === 'http:' && local && port !== '' ? origin : null;
}

/** An official HTTPS host, or, when a loopback origin replaces the sources, that exact origin and nothing else. */
export function allowedUrl(url: string, allowed: readonly string[], loopback: string | null): void {
  if (loopback === null) validateUrl(url, allowed);
  else if (!URL.canParse(url) || new URL(url).origin !== loopback) throw new Error(`URL is outside the loopback source ${loopback}: ${url}`);
}

/** A release version such as `2.1.80` or `2.1.80-beta+1`: nothing that could leave the folder it names a file in. */
export const validVersion = (version: string): boolean => /^[A-Za-z0-9.+-]{1,64}$/.test(version) && !version.includes('..');
