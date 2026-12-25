// Public catalog discovery. Directory records are data and never become trusted catalog items.
import type { Net } from '../contract/ports.ts';
import type { Clock } from '../lib/clock.ts';
import { asciiLower, byteLength, charCount, cutUnits, equalsIgnoringAsciiCase, withoutEnds, withoutLast, words } from '../lib/text.ts';
import { byteOrder, def, list, opt, parseJson, req, str, struct, u64, type Codec } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { OpenHit } from '../shared/host.ts';
import type { ToolItem } from '../shared/projects.ts';

const SHELF_LIMIT = 8;
/** Sixteen rows take 3 KB. Reading more than this would hold the main loop. */
const BODY_LIMIT = 128 * 1024;
const QUERY_BYTES = 256;
const QUERY_WORDS = 8;
/** What is looked at to find those words: an AI may send a megabyte. */
const QUERY_LOOK = 4096;
const CACHE_LIMIT = 16;
const KEPT = 600_000;
/** An answer with one directory down or slow is kept this short, so that a struggling directory is not asked by every search. */
export const PARTLY_KEPT = 60_000;
const ANSWER_TIME = 4_000;
const AT_ONCE = 2;
const SKILLS = 'https://skills.sh/api/search';
const SERVERS = 'https://registry.modelcontextprotocol.io/v0.1/servers';

/** The tools Faber already checked: a public record that is one of them, or takes its name, is not shown. */
// contract-request: the curated catalog, the plugins' resources and their English names come from the tools lane.
export interface CheckedTools {
  readonly items: readonly ToolItem[];
  /** The English name on the screen of an item, by its id. */
  nameOf(id: string): string | undefined;
}
export interface OpenSearch {
  /** The best public hits, at most 8. Only the search words and a fixed limit go to the directories. The caller grants live
   * access. Rejects with `error.tools.searchUnavailable` when neither answers. */
  search(query: string): Promise<OpenHit[]>;
}
export interface OpenSearchNeeds {
  readonly net: Net;
  readonly clock: Clock;
  checked(): CheckedTools;
}

/** One search word as the directories may see it: trimmed of sentence punctuation, keeping inner `+`, `#`, `-` and `_` and a
 * `.js` suffix (Node.js, C++, C#). Paths, dotfiles, domains, file names, e-mails, numbers that look like a PIN, phone,
 * account or document number, and token-shaped words (long, or mixing letters, digits and separators) never leave the PC.
 * Words a person may consider private but that look like plain words cannot be told apart; the tool description asks the AI
 * to send public job words only. */
export function plainWord(raw: string): string | null {
  const word = withoutLast(withoutEnds(raw, `,;:!?"'()[]“”‘’`), '.');
  const count = (of: RegExp): number => word.match(of)?.length ?? 0;
  const [size, digits, letters, separators] = [charCount(word), count(/\p{N}/gu), count(/\p{Alphabetic}/gu), count(/[-_]/g)];
  const dot = word.lastIndexOf('.');
  const plain = /^[\p{Alphabetic}\p{N}][\p{Alphabetic}\p{N}.+#_-]*$/u.test(word) && size <= 20 && !word.includes('..') &&
    // A dot only before `js` (Node.js, Vue.js), never a domain or file name.
    (dot < 0 || equalsIgnoringAsciiCase(word.slice(dot + 1), 'js')) &&
    digits < 4 && !(letters > 0 && digits > 0 && separators > 0) && !(size >= 16 && digits > 0);
  return plain ? word : null;
}

interface SkillRow {
  id: string;
  source: string;
  installs: number;
}
interface ServerRow {
  name: string;
  installs: number;
  repository?: { url: string };
  packages: { registryType: string; identifier: string }[];
}
const skillRows: Codec<{ skills: SkillRow[] }> = struct({ skills: req(list(struct<SkillRow>({ id: req(str), source: req(str), installs: req(u64) }))) });
const serverRow: Codec<ServerRow> = struct<ServerRow>({
  name: req(str), installs: def(u64, () => 0), repository: opt(struct({ url: req(str) })),
  packages: def(list(struct({ registryType: req(str), identifier: req(str) })), () => []),
});
const serverRows: Codec<{ servers: { server: ServerRow }[] }> = struct({ servers: req(list(struct({ server: req(serverRow) }))) });

/** A name of `parts` pieces between slashes, plain enough to show. */
const identifier = (raw: string, parts: number): boolean =>
  byteLength(raw) <= 192 && raw.split('/').length === parts && raw.split('/').every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part));
function githubRepo(url: string): string | null {
  const host = 'https://github.com/';
  if (!url.startsWith(host)) return null;
  const repo = withoutLast(url.slice(host.length), '/').replace(/\.git$/, '');
  return identifier(repo, 2) ? repo : null;
}
const bareName = (name: string): string => name.replace(/[-_\s]/g, '').toLowerCase();
const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

function shelf(skills: readonly SkillRow[], servers: readonly ServerRow[], { items, nameOf }: CheckedTools): OpenHit[] {
  const taken = new Set(items.flatMap((item) => [item.id, item.cliName, lastPart(item.path), nameOf(item.id)]).filter((name) => name !== undefined).map(bareName));
  const hits: OpenHit[] = [];
  for (const { id, source, installs } of skills) {
    if (!identifier(id, 3) || !identifier(source, 2)) continue;
    const at = id.lastIndexOf('/');
    if (equalsIgnoringAsciiCase(id.slice(0, at), source) && !taken.has(bareName(id.slice(at + 1)))) hits.push({ id, source, installs, server: false });
  }
  for (const { name, installs, repository, packages } of servers) {
    if (!identifier(name, 2)) continue;
    const repo = repository ? githubRepo(repository.url) : null;
    const short = lastPart(name);
    const ours = (item: ToolItem): boolean => item.server !== undefined && (
      packages.some((one) => one.registryType === 'npm' && one.identifier === item.server?.package) ||
      (repo !== null && equalsIgnoringAsciiCase(item.repo, repo) && equalsIgnoringAsciiCase(lastPart(repo), short)));
    if (!taken.has(bareName(short)) && !items.some(ours)) hits.push({ id: name, source: repo ?? '', installs, server: true });
  }
  const seen = new Set<string>();
  const first = (hit: OpenHit): boolean => {
    const key = `${hit.server} ${asciiLower(hit.id)}`;
    return !seen.has(key) && seen.add(key) !== null;
  };
  return hits.sort((a, b) => b.installs - a.installs || byteOrder(a.id, b.id)).filter(first).slice(0, SHELF_LIMIT);
}

const unavailable = (): Fail => new Fail('error.tools.searchUnavailable');
interface Kept {
  readonly until: number;
  readonly hits: readonly OpenHit[];
}

export function openSearch({ net, clock, checked }: OpenSearchNeeds): OpenSearch {
  /** The oldest answer first. */
  const cache = new Map<string, Kept>();
  let searching = 0;

  /** One directory's rows; null when it is slow, down or says something else. */
  async function directory<T>(address: URL, rows: Codec<T>): Promise<T | null> {
    const stop = new AbortController();
    const late = Promise.withResolvers<null>();
    const cancel = clock.after(ANSWER_TIME, () => {
      stop.abort();
      late.resolve(null);
    });
    const asked = net.fetch(address.href, { hosts: [address.host], limit: BODY_LIMIT, stop: stop.signal })
      .then((bytes) => rows.read(parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), '')).catch(() => null);
    try {
      return await Promise.race([asked, late.promise]);
    } finally {
      cancel();
    }
  }
  async function ask(query: string): Promise<{ hits: OpenHit[]; complete: boolean }> {
    if (searching >= AT_ONCE) throw unavailable();
    searching++;
    try {
      const skills = new URL(SKILLS);
      skills.search = new URLSearchParams({ q: query, limit: '16' }).toString();
      const servers = new URL(SERVERS);
      servers.search = new URLSearchParams({ search: query, limit: String(SHELF_LIMIT) }).toString();
      const [found, listed] = await Promise.all([directory(skills, skillRows), directory(servers, serverRows)]);
      if (!found && !listed) throw unavailable();
      return { hits: shelf(found?.skills ?? [], listed?.servers.map(({ server }) => server) ?? [], checked()), complete: found !== null && listed !== null };
    } finally {
      searching--;
    }
  }
  const kept = (query: string): OpenHit[] | null => {
    const now = clock.steady();
    for (const [key, { until }] of cache) if (until <= now) cache.delete(key);
    const hits = cache.get(query)?.hits;
    return hits ? [...hits] : null;
  };

  return {
    search: async (raw) => {
      const query = words(cutUnits(raw, QUERY_LOOK)).map(plainWord).filter((word) => word !== null).slice(0, QUERY_WORDS).join(' ');
      if (query === '') return [];
      if (byteLength(query) > QUERY_BYTES) throw unavailable();
      const before = kept(query);
      if (before) return before;
      const { hits, complete } = await ask(query);
      // A search running at the same time may have kept a complete answer; a partial one never replaces it.
      const meanwhile = complete ? null : kept(query);
      if (meanwhile) return meanwhile;
      cache.delete(query);
      const oldest = cache.size >= CACHE_LIMIT ? cache.keys().next().value : undefined;
      if (oldest !== undefined) cache.delete(oldest);
      cache.set(query, { until: clock.steady() + (complete ? KEPT : PARTLY_KEPT), hits });
      return [...hits];
    },
  };
}
