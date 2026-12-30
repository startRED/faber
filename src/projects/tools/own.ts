// The person's own skills: the ones they wrote and their versions of catalog ones. Each version is a folder nobody writes in
// again, since the copies sessions read are hard links to it; saving makes another. An own version stands in for the catalog's
// under the same id, and the original stays as it was, so a new original never overwrites what the person wrote.
import { mkdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Clock } from '../../lib/clock.ts';
import { missing, realDisk, replaceFile, retryBusy } from '../../lib/files.ts';
import { byteLength, isBlank, words } from '../../lib/text.ts';
import { def, list, map, opt, req, str, struct, u64 } from '../../shared/codec/codec.ts';
import { decode, encodePretty } from '../../shared/codec/json.ts';
import { Fail } from '../../shared/failure.ts';
import type { SkillEdit } from '../../shared/host.ts';
import type { ToolItem } from '../../shared/projects.ts';
import { frontValue, standaloneSkill } from '../project_skills/front.ts';
import type { Files } from '../project_skills/files.ts';
import { copyChecked, filesUnder, folderDigest, smallFile, temporaryCopy } from './kits/files.ts';
import type { ToolStore } from './kits/store.ts';
import { portablePath } from './names.ts';

/** A skill the person wrote; a catalog id never starts so (`tests/node/projects/own_skills.test.ts`). */
export const OWN_PREFIX = 'my-';
/** Versions kept for going back, the one in use included. */
const KEPT = 10;
const FOLDER = /^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/i;
const DIGEST = /^[a-z0-9]+$/i;
/** How long a removed one can be brought back. */
const REMOVED_FOR = 30 * 24 * 60 * 60 * 1000;
export const USE_CHARS = 1024;
/** The instructions, in bytes: with its front matter it stays far below the largest text a session's copy reads. */
export const BODY_BYTES = 256 * 1024;
const FILE_BYTES = 1024 * 1024;
const MAX_FILES = 200;
const MAIN = 'SKILL.md';

export interface OwnVersion {
  digest: string;
  at: number;
  /** When to use it, in the person's words; missing while it is what the original says. */
  use?: string;
}
export interface OwnRecord {
  /** What the person calls it; empty for a version of a catalog skill, which keeps its name. */
  name: string;
  /** The pin of the original the person last had before them, for a version of a catalog skill. */
  from?: string;
  /** Newest first: the first is in use. */
  versions: OwnVersion[];
  removedAt?: number;
}
interface Ledger {
  skills: Record<string, OwnRecord>;
}
const ledgerFile = struct<Ledger>({
  skills: def(map(struct<OwnRecord>({
    name: def(str, () => ''),
    from: opt(str),
    versions: req(list(struct<OwnVersion>({ digest: req(str), at: req(u64), use: opt(str) }))),
    removedAt: opt(u64),
  })) as never, () => ({})),
});

export interface FileRow {
  path: string;
  size: number;
}
export interface OwnSkills {
  /** The catalog without the person's changes. */
  readonly base: ToolStore;
  /** What the kits read: the same with the person's own in it. */
  readonly store: ToolStore;
  records(): Promise<ReadonlyMap<string, OwnRecord>>;
  /** Where the files of one version are; `original` for the catalog's own, nothing for what is in use now. */
  folder(id: string, version?: string): Promise<string>;
  /** Each of these answers after the change is on the disk; the caller then tells the kits. */
  save(edit: SkillEdit): Promise<string>;
  /** A skill that came as files, such as a folder of the person's. */
  bring(name: string, files: Files): Promise<string>;
  remove(id: string): Promise<void>;
  /** Brings back a removed one, or puts an earlier version in use. */
  restore(id: string, version?: string): Promise<void>;
  /** The person saw what changed in the original and stays with theirs. */
  keepMine(id: string): Promise<void>;
  /** Forgets what was removed long ago. */
  tidy(): Promise<void>;
}

// ---- SKILL.md ----

export interface SkillText {
  /** The lines of the front matter, without its marks. */
  readonly front: readonly string[];
  readonly body: string;
}
export function splitSkill(text: string): SkillText {
  const all = text.replace(/^\ufeff+/, '').replace(/\r\n?/g, '\n').split('\n');
  const end = /^---\s*$/.test(all[0] ?? '') ? all.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line)) : -1;
  return end < 0 ? { front: [], body: all.join('\n') } : { front: all.slice(1, end), body: all.slice(end + 1).join('\n').replace(/^\n+/, '') };
}
/** The front matter with this key set, whatever form its value had before, and everything else as it was. */
function withKey(front: readonly string[], key: string, value: string): string[] {
  const line = `${key}: ${JSON.stringify(value)}`;
  const at = front.findIndex((one) => new RegExp(`^["']?${key}["']?[ \\t]*:`, 'i').test(one));
  if (at < 0) return [...front, line];
  let end = at + 1;
  while (end < front.length && (front[end] === '' || /^\s/.test(front[end]!))) end += 1;
  return [...front.slice(0, at), line, ...front.slice(end)];
}
const joinSkill = ({ front, body }: SkillText): string => `---\n${front.join('\n')}\n---\n\n${body.replace(/^\n+/, '').trimEnd()}\n`;

// ---- The store ----

const slug = (name: string): string =>
  name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-').slice(0, 48).replace(/-$/, '') || 'skill';
const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();
/** One line without what could end or restyle it. */
const oneLine = (text: string): string => words(text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ')).join(' ');

export function ownSkills(base: ToolStore, clock: Pick<Clock, 'now'>): OwnSkills {
  const home = join(base.root, 'own');
  const file = join(home, 'skills.json');
  let known: ReadonlyMap<string, OwnRecord> = new Map();
  let reading: Promise<ReadonlyMap<string, OwnRecord>> | undefined;
  const readNow = async (): Promise<ReadonlyMap<string, OwnRecord>> => {
    const bytes = await smallFile(file);
    if (!bytes) {
      if (await stat(file).then(() => true, (e: unknown) => !missing(e))) throw new Fail('error.tools.own.read');
      return new Map();
    }
    try {
      const found = Object.entries(decode(ledgerFile, bytes.toString('utf8')).skills).filter(([, { versions }]) => versions.length > 0);
      // Both name folders that are read and deleted: nothing that could lead outside this one.
      if (found.some(([id, { versions }]) => !FOLDER.test(id) || versions.some(({ digest }) => !DIGEST.test(digest)))) throw new Error('Not a name Faber gives');
      return new Map(found);
    } catch {
      throw new Fail('error.tools.own.read');
    }
  };
  /** One reading for all who ask at once. A list that cannot be read gives none of them to a session and is never written over. */
  const records = (): Promise<ReadonlyMap<string, OwnRecord>> =>
    (reading ??= readNow().then((found) => (known = found), (e: unknown) => {
      known = new Map();
      throw e;
    }).finally(() => (reading = undefined)));
  /** `gone` takes the folders the new list no longer names: they leave only after it is written. */
  const change = (work: (all: Map<string, OwnRecord>, gone: string[]) => Promise<void> | void): Promise<void> =>
    base.locked(async () => {
      await reading?.catch(() => {});
      const all = new Map(await records());
      const gone: string[] = [];
      await work(all, gone);
      await mkdir(home, { recursive: true });
      await replaceFile(realDisk, file, encodePretty(ledgerFile, { skills: Object.fromEntries(all) }));
      known = all;
      for (const folder of gone) await rm(folder, { recursive: true, force: true }).catch(() => {});
    });
  const live = (id: string): OwnRecord | undefined => {
    const own = known.get(id);
    return own?.removedAt === undefined ? own : undefined;
  };
  const versionAt = (id: string, digest: string): string => join(home, id, digest);
  const need = (all: ReadonlyMap<string, OwnRecord>, id: string): OwnRecord => {
    const own = all.get(id);
    if (!own) throw new Fail('error.tools.own.gone');
    return own;
  };
  const originalOf = (id: string): ToolItem | undefined => base.items.find((item) => item.id === id && !item.server && !item.runtime && !base.plugins.some((plugin) => plugin.id === id));

  const itemOf = (id: string, { versions }: OwnRecord): ToolItem => {
    const { digest, use } = versions[0]!;
    const { earlier: _, ...was } = originalOf(id) ?? { id, job: 'own', license: '', repo: '', path: '', chatSafe: false };
    // Its content is its pin, so every change of it is another tool to the kits.
    return { ...was, tier: 'more', commit: digest, digest, ...(use === undefined ? {} : { own: use }) };
  };
  /** Made once for each reading of the list: the kits look an item up many times. */
  const mixes = new Map<readonly ToolItem[], readonly [ReadonlyMap<string, OwnRecord>, readonly ToolItem[]]>();
  const mixed = (items: readonly ToolItem[]): readonly ToolItem[] => {
    const made = mixes.get(items);
    if (made?.[0] === known) return made[1];
    const now = mix(items);
    mixes.set(items, [known, now]);
    return now;
  };
  const mix = (items: readonly ToolItem[]): ToolItem[] => [
    ...items.map((item) => {
      const own = live(item.id);
      return own ? itemOf(item.id, own) : item;
    }),
    ...[...known].filter(([id, own]) => own.removedAt === undefined && !items.some((item) => item.id === id)).map(([id, own]) => itemOf(id, own)),
  ];

  /** Puts files that stand ready in a folder of their own in place as the version in use. */
  const publish = async (all: Map<string, OwnRecord>, gone: string[], id: string, staged: string, over: Pick<OwnRecord, 'name' | 'from'> & Pick<OwnVersion, 'use'>): Promise<void> => {
    const digest = await folderDigest(staged);
    const target = versionAt(id, digest);
    await mkdir(dirname(target), { recursive: true });
    // The same words again are the same version: its folder is already there.
    if ((await folderDigest(target).catch(() => undefined)) !== digest) {
      await rm(target, { recursive: true, force: true });
      await retryBusy(() => rename(staged, target));
    }
    const before = (all.get(id)?.versions ?? []).filter((one) => one.digest !== digest);
    const versions = [{ digest, at: clock.now(), ...(over.use === undefined ? {} : { use: over.use }) }, ...before].slice(0, KEPT);
    all.set(id, { name: over.name, versions, ...(over.from === undefined ? {} : { from: over.from }) });
    gone.push(...before.slice(KEPT - 1).map((old) => versionAt(id, old.digest)));
  };
  const freeName = (all: ReadonlyMap<string, OwnRecord>, name: string, id?: string): string => {
    const said = oneLine(name);
    if (said === '' || said.length > 80) throw new Fail('error.tools.own.name');
    if ([...all].some(([other, own]) => other !== id && own.removedAt === undefined && sameName(own.name, said))) throw new Fail('error.tools.own.nameTaken');
    return said;
  };
  const freeId = (all: ReadonlyMap<string, OwnRecord>, name: string): string => {
    const first = `${OWN_PREFIX}${slug(name)}`;
    let id = first;
    for (let n = 2; all.has(id); n++) id = `${first}-${n}`;
    return id;
  };
  const staged = async <T>(work: (folder: string) => Promise<T>): Promise<T> => {
    await mkdir(base.root, { recursive: true });
    const copy = await temporaryCopy(base.root, '.staging-');
    try {
      return await work(copy.path);
    } finally {
      await copy.done();
    }
  };
  const folder = async (id: string, version?: string): Promise<string> => {
    const own = (await records()).get(id);
    // One taken out of use is read by its version only: what is in use there is the original again.
    if (version !== 'original' && own && (version !== undefined || own.removedAt === undefined)) {
      const digest = version ?? own.versions[0]!.digest;
      if (own.versions.some((one) => one.digest === digest)) return versionAt(id, digest);
    }
    const item = originalOf(id);
    if (!item || (version !== undefined && version !== 'original') || !(await base.installed()).has(id)) throw new Fail('error.tools.own.gone');
    // One that is off may stand in the folder of switched-off copies.
    return (await base.switchedOff(id)) ? join(await base.sourceRoot(id), 'disabled', id) : base.source(item);
  };

  const store: ToolStore = {
    ...base,
    get items() {
      return mixed(base.items);
    },
    get resources() {
      return mixed(base.resources);
    },
    async installed() {
      const [there] = await Promise.all([base.installed(), records().catch(() => {})]);
      const all = new Map(there);
      for (const [id, own] of known) if (own.removedAt === undefined) all.set(id, own.versions[0]!.digest);
      return all;
    },
    switchedOff: async (id) => !live(id) && base.switchedOff(id),
    sourceRoot: async (id) => (live(id) ? base.root : base.sourceRoot(id)),
    async source(item) {
      const own = live(item.id);
      return own ? versionAt(item.id, own.versions[0]!.digest) : base.source(item);
    },
  };

  return {
    base,
    store,
    records,
    folder,
    async save({ id: asked, base: opened, name, use: said, body, files = {} }) {
      const use = oneLine(said);
      if (use === '' || use.length > USE_CHARS) throw new Fail('error.tools.own.use');
      if (isBlank(body)) throw new Fail('error.tools.own.body');
      const others = Object.entries(files).filter(([path]) => path !== MAIN);
      if (byteLength(body) > BODY_BYTES || others.some(([, text]) => text !== null && byteLength(text) > FILE_BYTES)) throw new Fail('error.tools.own.size');
      if (others.some(([path]) => !portablePath(path) || path.toLowerCase() === MAIN.toLowerCase())) throw new Fail('error.tools.own.file');
      let id = asked;
      await staged((copy) => change(async (all, gone) => {
        const had = id === undefined ? undefined : all.get(id);
        // A version of a catalog skill they went back from starts at the original again, and its older versions stay to go back to.
        const before = had?.removedAt === undefined ? had : undefined;
        const original = id === undefined ? undefined : originalOf(id);
        if (id !== undefined && !before && !original) throw new Fail('error.tools.own.gone');
        if (id !== undefined && opened !== undefined && opened !== (before?.versions[0]!.digest ?? null)) throw new Fail('error.tools.own.changed');
        const called = original ? '' : freeName(all, name, id);
        const own = (id ??= freeId(all, called));
        let front: readonly string[] = [`name: ${own}`];
        const spelled = new Map<string, string>();
        if (before || original) {
          const from = await folder(own);
          // What was changed behind the saved version never enters the next one, which sessions would trust.
          if (before && (await folderDigest(from).catch(() => undefined)) !== before.versions[0]!.digest) throw new Fail('error.tools.own.damaged');
          await copyChecked(from, copy, { left: Number.MAX_SAFE_INTEGER }, true);
          for (const path of await filesUnder(copy)) spelled.set(path.toLowerCase(), path);
          front = splitSkill(await readFile(join(copy, MAIN), 'utf8')).front;
        } else await mkdir(copy);
        // Windows holds one file for two names that differ only in case: the second would take the place of the first.
        for (const [path] of others) if ((spelled.get(path.toLowerCase()) ?? path) !== path) throw new Fail('error.tools.own.file');
          else spelled.set(path.toLowerCase(), path);
        const asIs = original && before?.versions[0]!.use === undefined && use === frontValue(`---\n${front.join('\n')}\n---\n`, 'description');
        const text = joinSkill({ front: asIs ? front : withKey(front, 'description', use), body });
        for (const [path, content] of [...others, [MAIN, text] as const]) {
          const target = join(copy, path);
          // The copy shares its files with the version it came from: a changed one gets a file of its own.
          await unlink(target).catch((e: unknown) => {
            if (!missing(e)) throw e;
          });
          if (content === null) continue;
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, content);
        }
        if ((await filesUnder(copy)).length > MAX_FILES) throw new Fail('error.tools.own.size');
        const pin = before?.from ?? (original && (await base.installed()).get(own));
        await publish(all, gone, own, copy, { name: called, ...(asIs ? {} : { use }), ...(pin === undefined ? {} : { from: pin }) });
      }));
      return id!;
    },
    async bring(name, files) {
      const main = files.find(([path]) => path === MAIN);
      if (!main) throw new Fail('error.tools.own.noSkill');
      const text = Buffer.from(main[1]).toString('utf8');
      if (files.some(([path]) => !portablePath(path)) || new Set(files.map(([path]) => path.toLowerCase())).size < files.length) throw new Fail('error.tools.own.file');
      if (byteLength(text) > BODY_BYTES) throw new Fail('error.tools.own.size');
      try {
        standaloneSkill(text);
      } catch {
        throw new Fail('error.tools.own.front');
      }
      const use = frontValue(text, 'description');
      const { front, body } = splitSkill(text);
      if (use === undefined || isBlank(body)) throw new Fail('error.tools.own.noSkill');
      let id = '';
      await staged((copy) => change(async (all, gone) => {
        const taken = (one: string): boolean => [...all.values()].some((own) => own.removedAt === undefined && sameName(own.name, one));
        const said = oneLine(name).slice(0, 72) || 'Skill';
        let called = said;
        for (let n = 2; taken(called); n++) called = `${said} ${n}`;
        id = freeId(all, called);
        for (const [path, bytes] of files) {
          await mkdir(dirname(join(copy, path)), { recursive: true });
          await writeFile(join(copy, path), path === MAIN ? joinSkill({ front: withKey(withKey(front, 'name', id), 'description', use.slice(0, USE_CHARS)), body }) : bytes);
        }
        await publish(all, gone, id, copy, { name: called, use: use.slice(0, USE_CHARS) });
      }));
      return id;
    },
    remove: (id) =>
      change((all) => {
        const own = need(all, id);
        if (own.removedAt === undefined) all.set(id, { ...own, removedAt: clock.now() });
      }),
    restore: (id, version) =>
      change(async (all) => {
        const { removedAt, ...own } = need(all, id);
        const at = version === undefined ? own.versions[0]! : own.versions.find((one) => one.digest === version);
        if (!at || (await folderDigest(versionAt(id, at.digest)).catch(() => undefined)) !== at.digest) throw new Fail('error.tools.own.gone');
        if (removedAt !== undefined && own.name !== '') freeName(all, own.name, id);
        all.set(id, { ...own, versions: version === undefined ? own.versions : [{ ...at, at: clock.now() }, ...own.versions.filter((one) => one !== at)] });
      }),
    keepMine: (id) =>
      change(async (all) => {
        const own = need(all, id);
        const pin = (await base.installed()).get(id);
        all.set(id, { ...own, ...(pin === undefined ? {} : { from: pin }) });
      }),
    async tidy() {
      const old = ({ removedAt }: OwnRecord): boolean => removedAt !== undefined && removedAt < clock.now() - REMOVED_FOR;
      if (![...(await records()).values()].some(old)) return;
      // Asked again inside the lock: one brought back meanwhile stays.
      await change((all, gone) => {
        for (const [id, own] of [...all]) if (old(own)) {
          gone.push(join(home, id));
          all.delete(id);
        }
      });
    },
  };
}

/** Every file of a skill with its size, its instructions first. */
export async function fileRows(folder: string): Promise<FileRow[]> {
  const rows = await Promise.all((await filesUnder(folder)).map(async (path) => ({ path, size: (await stat(join(folder, path))).size })));
  return rows.sort((a, b) => Number(b.path === MAIN) - Number(a.path === MAIN));
}
/** One of those files as text; nothing for what is not text or is too large to read here. */
export async function textOf(folder: string, path: string): Promise<string | undefined> {
  if (!(await filesUnder(folder)).includes(path)) throw new Fail('error.tools.own.gone');
  const bytes = await smallFile(join(folder, path));
  if (!bytes || bytes.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
