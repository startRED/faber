// Models on Hugging Face: what a search finds and the versions of one, with how well each fits in this PC. It asks only
// what the person typed, without an account, and nothing before they press the button. The network is injected.

import { byCodePoint, takeChars as take, trim } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalFit, LocalOffer, LocalPc, LocalVersion, RemoteFile } from '../../shared/store.ts';
import { read as readHeader } from './gguf.ts';
import { fit } from './pc.ts';

export const SITE = 'https://huggingface.co';
const SHOWN = 20;
/** Enough of a file for the names of a model's last part. */
const HEAD = 4096;

export interface Network {
  /** One metadata document, whole and bounded. */
  get(url: string): Promise<Uint8Array>;
  /** At most the first `length` bytes of a file. */
  head(url: string, length: number): Promise<Uint8Array>;
  log(text: string): void;
  /** Another site than Hugging Face, for tests. */
  readonly site?: string;
}

export type Version = LocalVersion & { files: RemoteFile[] };

/** Which part of how many a model's file is: `name-00001-of-00002.gguf`. */
export function partsOf(name: string): [part: number, total: number] | undefined {
  const found = /-(\d{5})-of-(\d{5})\.gguf$/.exec(name);
  return found === null ? undefined : [Number(found[1]), Number(found[2])];
}

/** `owner/name` in what the person typed: the model's address, or the name alone. */
export function repository(text: string): string | undefined {
  let bare = trim(text);
  bare = bare.replace(/^https?:\/\//, '').replace(/^www\./, '');
  const linked = /^(?:huggingface\.co|hf\.co)\//.exec(bare);
  const parts = bare.slice(linked?.[0].length ?? 0).split(/[/?#]/).filter((part) => part !== '');
  const [owner, name] = parts;
  if (owner === undefined || name === undefined) return undefined;
  const plain = (s: string) => /^(?!\.)[A-Za-z0-9._-]{0,96}$/.test(s);
  // Typed without the site it is exactly these two; a search may hold a slash too.
  return (linked !== null || parts.length === 2) && plain(owner) && plain(name) ? `${owner}/${name}` : undefined;
}

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const string = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const whole = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);

async function ask(network: Network, url: string): Promise<unknown> {
  let body: Uint8Array;
  try {
    body = await network.get(url);
  } catch (error) {
    network.log(`faber: the model site did not answer: ${String(error)}`);
    throw new Fail('error.localModel.search');
  }
  try {
    return JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    throw new Fail('error.localModel.search');
  }
}

/** The most downloaded models that answer to `words`; without words, the ones people talk about now. */
export async function search(typed: string, network: Network): Promise<LocalOffer[]> {
  const repo = repository(typed);
  if (repo !== undefined) return [{ repo, downloads: 0, likes: 0 }];
  const words = take(trim(typed), 120);
  let url: URL;
  try {
    url = new URL(`${network.site ?? SITE}/api/models`);
  } catch {
    throw new Fail('error.localModel.search');
  }
  // Without words the list would start with models that draw or listen.
  const kind: [string, string] = words === '' ? ['pipeline_tag', 'text-generation'] : ['search', words];
  url.search = new URLSearchParams([
    kind,
    ['filter', 'gguf'],
    ['sort', words === '' ? 'trendingScore' : 'downloads'],
    ['direction', '-1'],
    ['limit', String(SHOWN)],
    ['expand[]', 'downloads'],
    ['expand[]', 'likes'],
    ['expand[]', 'gated'],
  ]).toString();
  return offers(await ask(network, url.href));
}

export function offers(found: unknown): LocalOffer[] {
  return list(found).flatMap((entry) => {
    const model = object(entry);
    // A model behind a form needs the person's account on the site.
    if (model['gated'] === true || typeof model['gated'] === 'string') return [];
    const repo = repository(string(model['id']) ?? '');
    if (repo === undefined) return [];
    return [{ repo, downloads: whole(model['downloads']) ?? 0, likes: whole(model['likes']) ?? 0 }];
  });
}

/** The versions of `repo`, the best for this PC marked, the others from the largest. */
export async function versions(typed: string, pc: LocalPc, network: Network): Promise<Version[]> {
  const repo = repository(typed);
  if (repo === undefined) throw new Fail('error.localModel.search');
  const site = network.site ?? SITE;
  const page = object(await ask(network, `${site}/api/models/${repo}?blobs=true`));
  if (page['gated'] !== undefined && page['gated'] !== null && page['gated'] !== false) throw new Fail('error.localModel.gated');
  const groups = grouped(page, repo, site);
  // A table the engine leaves on the disk may be half of a model. The last part's own header says so.
  const tables = new Map<string, boolean>();
  for (const files of groups.values()) {
    const last = files.at(-1);
    if (last === undefined || files.length <= 1 || tables.size >= 4 || tables.has(last.sha256)) continue;
    let lone: string | undefined;
    try {
      lone = readHeader(await network.head(last.url, HEAD)).lone;
    } catch {
      lone = undefined;
    }
    tables.set(last.sha256, lone?.startsWith('per_layer_token_embd') ?? false);
  }
  const experts = mixture(repo, page);
  const found: Version[] = [...groups].map(([name, files]) => {
    const kept = files.reduce((sum, file) => (tables.get(file.sha256) === true ? sum : sum + file.size), 0);
    const size = files.reduce((sum, file) => sum + file.size, 0);
    return { name, size, fit: fit(Math.floor(kept / (1024 * 1024)), experts, pc), best: false, files };
  });
  found.sort((a, b) => b.size - a.size || byCodePoint(a.name, b.name));
  const chosen = best(found);
  if (chosen !== undefined) (found[chosen] as Version).best = true;
  if (found.length === 0) throw new Fail('error.localModel.noVersions');
  return found;
}

/** The largest that fits well; when none does, the smallest that still answers well and may run. */
export function best(found: readonly { name: string; size: number; fit: LocalFit }[]): number | undefined {
  const sized = (wanted: LocalFit) =>
    found
      .map((version, at) => ({ ...version, at }))
      .filter((version) => version.fit === wanted && !['F16', 'F32', 'BF16'].some((raw) => version.name.includes(raw)));
  // Of equals, the last is the largest and the first the smallest.
  const good = sized('good').reduce<{ size: number; at: number } | undefined>(
    (most, v) => (most === undefined || v.size >= most.size ? v : most),
    undefined,
  );
  if (good !== undefined) return good.at;
  return sized('tight')
    .filter((v) => !['Q1', 'Q2', 'Q3'].some((low) => v.name.includes(low)))
    .reduce<{ size: number; at: number } | undefined>((least, v) => (least === undefined || v.size < least.size ? v : least), undefined)
    ?.at;
}

/** A path of the page that stays under the folder it is brought to. */
const safe = (file: string): boolean => {
  const parts = file.split('/');
  return !/[:\\]/.test(file) && !file.startsWith('/') && !parts.includes('..') && parts.some((part) => part !== '' && part !== '.');
};

function address(site: string, segments: readonly string[]): string | undefined {
  try {
    const url = new URL(site);
    const extra = segments.filter((s) => s !== '.' && s !== '..').map((s) => s.replaceAll('%', '%25').replaceAll('\\', '%5C'));
    url.pathname = [url.pathname.replace(/\/$/, ''), ...extra].join('/');
    return url.href;
  } catch {
    return undefined;
  }
}

/** The model files of a page, one group per version under the name the person sees, each in the order of its parts. */
export function grouped(page: unknown, repo: string, site: string): Map<string, RemoteFile[]> {
  const sha = string(object(page)['sha']);
  const revision = sha !== undefined && /^[0-9a-fA-F]{40}$/.test(sha) ? sha : 'main';
  const groups = new Map<string, RemoteFile[]>();
  const missing = new Set<string>();
  for (const entry of list(object(page)['siblings'])) {
    const file = object(entry);
    const full = string(file['rfilename']);
    if (full === undefined) continue;
    const name = full.slice(full.lastIndexOf('/') + 1);
    const lower = name.toLowerCase();
    if (!lower.endsWith('.gguf') || lower.includes('mmproj') || lower.includes('imatrix')) continue;
    const stem = name.slice(0, -'.gguf'.length);
    const model = partsOf(lower) === undefined ? stem : stem.slice(0, -'-00001-of-00002'.length);
    const version = full.slice(0, full.length - name.length + model.length);
    const size = whole(file['size']);
    const digest = string(object(file['lfs'])['sha256']);
    const url = address(site, [...repo.split('/'), 'resolve', revision, ...full.split('/')]);
    // Without its digest a file cannot be checked, and a version without a part cannot run.
    if (size === undefined || size === 0 || digest === undefined || !/^[0-9a-fA-F]{64}$/.test(digest) || url === undefined || !safe(full)) {
      missing.add(version);
      continue;
    }
    const found = groups.get(version) ?? [];
    found.push({ path: full, url, size, sha256: digest.toLowerCase() });
    groups.set(version, found);
  }
  const kept = [...groups]
    .map(([version, files]): [string, RemoteFile[]] => [version, files.sort((a, b) => byCodePoint(a.path, b.path))])
    .filter(([version, files]) => !missing.has(version) && complete(files))
    .sort(([a], [b]) => byCodePoint(a, b));
  // Two models of one repository may share a compression: then each keeps its whole name.
  const names = kept.map(([version]) => compression(version.slice(version.lastIndexOf('/') + 1)));
  const alone = (name: string) => names.filter((other) => other === name).length === 1;
  const shown = kept.map(([version, files], at): [string, RemoteFile[]] => {
    const short = names[at];
    return [short !== undefined && alone(short) ? short : version, files];
  });
  return new Map(shown.sort(([a], [b]) => byCodePoint(a, b)));
}

/** One file, or every part of one model and nothing else. */
function complete(files: readonly RemoteFile[]): boolean {
  const parts = files.map((file) => partsOf(file.path.toLowerCase()));
  if (parts.length === 1 && parts[0] === undefined) return true;
  return parts.every((part, at) => part !== undefined && part[0] === at + 1 && part[1] === files.length);
}

/** How a file was compressed, from its name: `UD-Q4_K_S` in `Model-35B-UD-Q4_K_S`. */
export function compression(stem: string): string | undefined {
  const marks = (word: string) => /^(?:IQ|TQ|BF|Q|F)[0-9]/.test(word.toUpperCase());
  const delimiter = (end: number) => Math.max(stem.lastIndexOf('-', end - 1), stem.lastIndexOf('.', end - 1));
  for (let at = delimiter(stem.length); at >= 0; at = at === 0 ? -1 : delimiter(at)) {
    if (!marks(stem.slice(at + 1))) continue;
    const before = at === 0 ? -1 : delimiter(at);
    const own = before >= 0 && stem.slice(before + 1, at).toLowerCase() === 'ud' ? before : at;
    return stem.slice(own + 1);
  }
  return undefined;
}

/** Whether a model is a mixture of experts, from its names: `35B-A3B`, `8x7B`, or a family that says so. */
export function mixture(repo: string, page: unknown): boolean {
  const kind = (string(object(object(page)['gguf'])['architecture']) ?? '').toLowerCase();
  const name = repo.toLowerCase();
  const sized = name.split(/[-_/]/).filter((word) => word.endsWith('b')).map((word) => word.slice(0, -1));
  return kind.includes('moe') || name.includes('moe') || sized.some((word) => /^a[0-9]+$|^[0-9]+x[0-9]+$/.test(word));
}
