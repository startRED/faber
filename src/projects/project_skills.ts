// A project's own skills: `SKILL.md` folders under `.agents/skills/`, the one place the makers of the three AIs agree on.
// Faber decides which of them a session may get. A folder whose files are the ones Faber recorded, because it wrote them or
// the person turned the skill on, is in use; one that came with the repository or changed outside Faber is listed and kept out
// of every session, as a project's own setup is. Reads are bounded and follow no link; the only writes are `write`, `remove`
// and the checked copies under Faber's own data folder.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { retryBusy } from '../lib/files.ts';
import { byteLength, trim } from '../lib/text.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { ProjectSkillList } from '../shared/projects.ts';
import { removeWithin } from '../store/removal.ts';
import { copies } from './project_skills/copies.ts';
import { digest, type Files, filesWithin, sameFiles, SKILL_LIMITS } from './project_skills/files.ts';
import { type Found, type Kept, look, oneLine, ROOT, validName } from './project_skills/found.ts';
import { linked, scoped } from './tool_inventory.ts';

export { digest, filesWithin } from './project_skills/files.ts';
export { DESCRIPTION_MAX, FABER_GUIDES_TARGET, type Kept, listingCost, LISTING_FLOOR, MAX_SKILLS, NAME_MAX, PROJECT_TARGET, ROOT, rootOf, validName } from './project_skills/found.ts';

/** What one session gets, decided once when it starts. */
export interface SkillSession {
  /** The skills in use, by name. */
  readonly inUse: readonly string[];
  /** Checked copies of the skills in use as one plugin, for the tool that does not read `.agents/skills` itself. */
  readonly plugin?: string;
  /** Every `SKILL.md` of a skill not in use, for the tool that is told by file what to skip. */
  readonly off: readonly string[];
  /** Their folders' names and the ones they give themselves, for the tool that is told by name. */
  readonly offNames: readonly string[];
  /** Faber could not see or name everything a tool might load from the folder. A tool that reads it itself is not started. */
  readonly uncovered: boolean;
}

/** The project's skills as the Memory screen lists them. */
export const list = async (folder: string, kept: Kept): Promise<ProjectSkillList> => (await look(folder, kept)).list;

const told = (found: Found): Pick<SkillSession, 'off' | 'offNames' | 'uncovered'> => ({
  off: [...found.offFiles].sort(byteOrder),
  offNames: [...found.offNames].sort(byteOrder),
  uncovered: found.uncovered,
});

/**
 * What a session that works in `folder` gets. `copiesIn` is Faber's data folder for the tool that needs the copies and nothing
 * for the tools that read the project themselves; a copy that cannot be made leaves the plugin out, never an unchecked folder
 * in. `native` says the tool also loads the project's `.claude/skills`: a skill it finds there is not copied a second time.
 */
export async function session(folder: string, kept: Kept, copiesIn: string | undefined, native: boolean): Promise<SkillSession> {
  const found = await look(folder, kept);
  const inUse: (readonly [string, Files])[] = [];
  for (const skill of found.inUse) {
    const twice = native && (await stat(join(folder, '.claude', 'skills', skill[0], 'SKILL.md')).then((at) => at.isFile(), () => false));
    if (!twice) inUse.push(skill);
  }
  const plugin = copiesIn !== undefined && inUse.length > 0 ? await copies(copiesIn, inUse) : undefined;
  return { inUse: inUse.map(([name]) => name), ...(plugin === undefined ? {} : { plugin }), ...told(found) };
}

/** All that `session` decides from, as one word: two that are the same give a session the same skills and tell the same off. */
export async function standing(folder: string, kept: Kept): Promise<string> {
  const found = await look(folder, kept);
  const { off, offNames, uncovered } = told(found);
  return JSON.stringify([found.list.skills.map(({ name, state, revision }) => [name, state, revision ?? null]), off, offNames, uncovered]);
}

/** Every skill folder told off by path, in use or not, with no file opened: for a side question, which needs no skill. */
export const skipAll = async (folder: string): Promise<SkillSession> => ({ inUse: [], ...told(await look(folder, undefined)) });

/** The `SKILL.md` that `write` writes for these three. The description is quoted, so no word of it reads as another key. */
const rendered = (name: string, description: string, text: string): string =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(trim(description))}\n---\n\n${trim(text)}\n`;
const asFiles = (body: string): Files => [['SKILL.md', Buffer.from(body)]];
/** The hash `write` answers for these three, with nothing written. */
export const writtenHash = (name: string, description: string, text: string): string => digest(asFiles(rendered(name, description, text)));

const refused = (): Fail => new Fail('error.skills.refused');
const unwritten = (): Fail => new Fail('error.skills.write');

/** The skill's own folder, made when it is missing; no part of the way there may be a link. */
async function folderFor(folder: string, name: string): Promise<string> {
  let dir = await realpath(folder).catch(() => {
    throw unwritten();
  });
  for (const part of ['.agents', 'skills', name]) {
    dir = join(dir, part);
    const own = await lstat(dir).catch(() => undefined);
    if (own === undefined) {
      await mkdir(dir).catch(() => {
        throw unwritten();
      });
    } else if (!own.isDirectory() || (await linked(dir, own).catch(() => true))) {
      throw refused();
    }
  }
  return dir;
}

/**
 * Faber writes a skill of one file: its name, the line that says when it loads, and its text. Answers the hash to record, which
 * is the hash of what was written and of nothing else; the caller records it, and decides beforehand whether a folder already
 * there may be replaced. A folder that holds anything but its `SKILL.md` is never written into.
 */
export async function write(folder: string, name: string, description: string, text: string): Promise<string> {
  if (!validName(name) || !oneLine(description) || byteLength(text) > SKILL_LIMITS.bytes / 2 || text.includes('\0')) throw refused();
  const dir = await folderFor(folder, name);
  const now = (): Promise<Files | undefined> => filesWithin(dir, SKILL_LIMITS).catch(() => undefined);
  if (!(await now())?.every(([rel]) => rel === 'SKILL.md')) throw refused();
  const wrote = asFiles(rendered(name, description, text));
  const part = join(dir, `.SKILL-${randomUUID().replaceAll('-', '')}`);
  try {
    await writeFile(part, wrote[0]![1], { flag: 'wx' });
    await retryBusy(() => rename(part, join(dir, 'SKILL.md')));
  } catch {
    await rm(part, { force: true }).catch(() => {});
    throw unwritten();
  }
  const read = await now();
  if (!read || !sameFiles(read, wrote)) throw refused();
  return digest(wrote);
}

/** Removes one skill's folder from the project. The caller takes its record away first, so a failed removal leaves a skill that
 * is not in use, never one in use without a record. */
export async function remove(folder: string, name: string): Promise<void> {
  if (name === '' || name.startsWith('.') || /[/\\]/.test(name)) throw refused();
  const dir = await scoped(folder, `${ROOT}/${name}`).catch(() => {
    throw refused();
  });
  if (dir === null) return;
  // A program at work in the project may put a link there after that check.
  await removeWithin(folder, `${ROOT}/${name}`).catch(() => {
    throw unwritten();
  });
}
