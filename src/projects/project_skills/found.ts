// What `.agents/skills` holds, read against what Faber recorded: the skills in use with their files, and everything a tool
// might still load from the folder, to be told off by path and by name.
import type { Stats } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { missing } from '../../lib/files.ts';
import { byteLength, charCount, isBlank, trim } from '../../lib/text.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import type { ProjectSkill, ProjectSkillList } from '../../shared/projects.ts';
import { nativePath } from '../project/git.ts';
import { linked, plainFile, scoped, startOf } from '../tool_inventory.ts';
import { digestPaced, type Files, filesWithin, isText, namesIn, SKILL_LIMITS } from './files.ts';
import { frontValue, standaloneSkill } from './front.ts';

export const ROOT = '.agents/skills';
/** The makers' own limits for a skill's name and description; a longer one is cut or refused by the tools. */
export const NAME_MAX = 64;
export const DESCRIPTION_MAX = 1024;
/** A project's listing is short by design: folders past this many are not read and stay out of use. */
export const MAX_SKILLS = 32;
/** How far Faber looks for what a tool might load from a folder that is not in use: this many folders in all, this deep, this
 * many entries listed. Past any of them the project is `uncovered`: no tool that reads the folder itself is started there. */
const SEEN_MAX = 4096;
const NESTED_DEPTH = 6;
const ENTRIES_MAX = 65_536;
/** The smallest listing the makers keep whole, what Faber's own guides may take of it, and what is left for a project's skills.
 * Passing the last one only warns: they are the person's. */
export const LISTING_FLOOR = 8_000;
export const FABER_GUIDES_TARGET = LISTING_FLOOR / 4;
export const PROJECT_TARGET = LISTING_FLOOR - FABER_GUIDES_TARGET;

/** What Faber recorded for one project: each skill's folder name and the hashes of the files it may load with. */
export type Kept = Readonly<Record<string, readonly string[]>>;
export interface Found {
  readonly list: ProjectSkillList;
  /** The files of each skill in use, exactly as they were hashed. */
  readonly inUse: [string, Files][];
  readonly offFiles: Set<string>;
  readonly offNames: Set<string>;
  uncovered: boolean;
}

/** The characters of names and descriptions a session carries for these skills. */
export const listingCost = (entries: Iterable<readonly [string, string]>): number => {
  let cost = 0;
  for (const [name, description] of entries) cost += charCount(name) + Math.min(charCount(description), DESCRIPTION_MAX);
  return cost;
};
/** A skill's name is its folder's: lowercase letters, digits and single dashes, as the format asks. */
export const validName = (name: string): boolean => name.length <= NAME_MAX && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
export const oneLine = (text: string): boolean => !isBlank(text) && charCount(text) <= DESCRIPTION_MAX && !/\p{Cc}/u.test(text);
/** The folder as the tools are given it: under the session's own working folder. */
export const rootOf = (folder: string): string => join(folder, '.agents', 'skills');

const isSkillFile = (name: string): boolean => name.toLowerCase() === 'skill.md';
/** Follows a link, as the tools do when they look for skills. */
const leadsToFolder = (path: string): Promise<boolean> => stat(path).then((at) => at.isDirectory(), () => false);
const real = (path: string): Promise<string | undefined> => realpath(path).catch(() => undefined);

/** The names a `SKILL.md` gives itself, with and without a trailing comment. Only a plain file is opened: a pipe would block. */
async function declared(file: string): Promise<string[]> {
  if (!(await stat(file).then((at) => at.isFile(), () => false))) return [];
  const head = await startOf(file, 8 * 1024 - 1).catch(() => undefined);
  const name = head && frontValue(head.toString('utf8'), 'name');
  if (!name) return [];
  return [name, trim(name.split(' #')[0]!)].filter((one) => one !== '' && byteLength(one) <= 255 && !/\p{Cc}/u.test(one));
}

interface Folder {
  readonly path: string;
  readonly rel: string;
  readonly depth: number;
}
/** One look at a project's folder. `kept` is the record of what may load; without one every folder is told off and none read. */
class Look {
  readonly out: Found = { list: { skills: [], cost: 0, target: PROJECT_TARGET, limited: false }, inUse: [], offFiles: new Set(), offNames: new Set(), uncovered: false };
  readonly kept: Kept | undefined;
  readonly lexical: string;
  folders = 0;
  entries = 0;
  constructor(folder: string, kept: Kept | undefined) {
    this.kept = kept;
    this.lexical = rootOf(folder);
  }

  #off(...places: readonly (string | undefined)[]): void {
    for (const place of places) if (place !== undefined) this.out.offFiles.add(nativePath(place));
  }

  /** Everything under a folder that is not in use is told off: its own `SKILL.md`, by each path a tool may know it by, and
   * those of the folders inside it. */
  async nested(path: string, name: string): Promise<void> {
    const pending: Folder[] = [{ path, rel: name, depth: 0 }];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      this.folders += 1;
      if (this.folders > SEEN_MAX) {
        this.out.uncovered = true;
        return;
      }
      await this.#folderOff(at);
      const names = await namesIn(at.path, ENTRIES_MAX - this.entries + 1).catch((e: unknown) => {
        if (!missing(e)) this.out.uncovered = true;
        return [];
      });
      for (const child of names) {
        this.entries += 1;
        if (this.entries > ENTRIES_MAX) {
          this.out.uncovered = true;
          return;
        }
        const inside = join(at.path, child);
        if (!(await leadsToFolder(inside))) continue;
        if (at.depth < NESTED_DEPTH && isText(child)) pending.push({ path: inside, rel: join(at.rel, child), depth: at.depth + 1 });
        else this.out.uncovered = true;
      }
    }
  }
  /** Told off whether or not the file is there now: one written after the session starts is skipped all the same. By name: the
   * folder itself, and one inside it only when it holds a skill now (`scripts` is no name to take from the person's own). */
  async #folderOff({ path, rel, depth }: Folder): Promise<void> {
    const file = join(path, 'SKILL.md');
    const leads = await real(path);
    this.#off(join(this.lexical, rel, 'SKILL.md'), file, leads && join(leads, 'SKILL.md'));
    // A tool that is told paths alone needs no name, so no file is opened for it.
    const named = this.kept ? await declared(file) : [];
    if (depth === 0 || named.length > 0 || (await lstat(file).then(() => true, () => false))) this.out.offNames.add(basename(rel));
    for (const one of named) this.out.offNames.add(one);
  }

  /** The folders straight under `dir`, and whether each is a link. A `SKILL.md` there is no skill; it is told off. */
  async #top(dir: string): Promise<{ name: string; link: boolean }[]> {
    const names = await namesIn(dir, ENTRIES_MAX + 1);
    const out: { name: string; link: boolean }[] = [];
    if (names.length > ENTRIES_MAX) {
      names.length = ENTRIES_MAX;
      this.out.uncovered = true;
    }
    this.entries += names.length;
    for (const name of names) {
      const path = join(dir, name);
      let own: Stats;
      let link: boolean;
      try {
        own = await lstat(path);
        link = await linked(path, own);
      } catch {
        this.out.uncovered = true;
        continue;
      }
      if (link ? await leadsToFolder(path) : own.isDirectory()) {
        // A folder whose name is not text cannot be named to a tool.
        if (isText(name)) out.push({ name, link });
        else this.out.uncovered = true;
      } else if (isSkillFile(name)) {
        this.#off(join(this.lexical, name), path, await real(path));
        if (this.kept) for (const one of await declared(path)) this.out.offNames.add(one);
      }
    }
    return out;
  }

  /** The skill of one folder and its files, when no tool would refuse it as it is. */
  async #read(path: string, name: string): Promise<{ description: string; files?: Files }> {
    const files = (await plainFile(join(path, 'SKILL.md'))) ? await filesWithin(path, SKILL_LIMITS).catch(() => undefined) : undefined;
    const body = files?.find(([rel]) => rel === 'SKILL.md')?.[1];
    if (!files || !body) return { description: '' };
    const text = Buffer.from(body).toString('utf8');
    const description = frontValue(text, 'description') ?? '';
    // One folder is one skill: a second `SKILL.md` inside it would load unlisted and unchecked.
    const alone = files.filter(([rel]) => isSkillFile(basename(rel))).length === 1;
    return simple(text) && alone && frontValue(text, 'name') === name && oneLine(description) ? { description, files } : { description };
  }

  async #one(dir: string, name: string, link: boolean, trusted: boolean, kept: Kept): Promise<void> {
    const { list } = this.out;
    const path = join(dir, name);
    const listed = list.skills.length < MAX_SKILLS;
    list.limited ||= !listed;
    const { description, files } = trusted && !link && listed && validName(name) ? await this.#read(path, name) : { description: '' };
    const skill: ProjectSkill = { name, description, state: 'refused' };
    if (files) {
      const hash = await digestPaced(files);
      const hashes = Object.hasOwn(kept, name) ? kept[name]! : [];
      skill.state = hashes.includes(hash) ? 'inUse' : hashes.length === 0 ? 'off' : 'changed';
      skill.revision = hash;
    }
    if (files && skill.state === 'inUse') this.out.inUse.push([name, files]);
    else await this.nested(path, name);
    if (listed) list.skills.push(skill);
  }

  async run(folder: string): Promise<Found> {
    const { kept, out } = this;
    // A linked `.agents` or `skills` is still read by the tools: nothing under it is in use, and all of it is told off.
    const dir = await scoped(folder, ROOT).catch(() => undefined);
    if (dir === null) return out;
    const at = dir ?? this.lexical;
    let top: { name: string; link: boolean }[];
    try {
      top = await this.#top(at);
    } catch {
      // The folder is there and Faber cannot read it; a tool may.
      out.uncovered = true;
      return out;
    }
    // What is recorded comes first, so folders a repository adds never push a skill in use past the limit.
    const later = (name: string): number => (kept && Object.hasOwn(kept, name) ? 0 : 1);
    top.sort((a, b) => later(a.name) - later(b.name) || byteOrder(a.name, b.name));
    for (const { name, link } of top) {
      // A hidden folder is not a skill and is not listed; whatever a tool might still read in it is told off.
      if (kept && !name.startsWith('.')) await this.#one(at, name, link, dir !== undefined, kept);
      else await this.nested(join(at, name), name);
    }
    out.list.skills.sort((a, b) => byteOrder(a.name, b.name));
    out.inUse.sort(([a], [b]) => byteOrder(a, b));
    out.list.cost = listingCost(out.list.skills.filter((skill) => skill.state === 'inUse').map((skill) => [skill.name, skill.description]));
    return out;
  }
}

/** The catalog's allowlist of front-matter keys, in a block that opens on the first line: a file that opens any other way is
 * not a skill here. */
function simple(body: string): boolean {
  try {
    standaloneSkill(body);
    return /^---\r?\n/.test(body);
  } catch {
    return false;
  }
}

export const look = (folder: string, kept: Kept | undefined): Promise<Found> => new Look(folder, kept).run(folder);
