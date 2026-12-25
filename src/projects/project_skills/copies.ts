// Checked copies of a project's skills in use, as one plugin folder in Faber's data, for the tool that does not read
// `.agents/skills` itself.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { missing, retryBusy } from '../../lib/files.ts';
import { plain, plainFile, plainFolder } from '../tool_inventory.ts';
import { type Files, filesWithin, sameFiles, SKILL_LIMITS } from './files.ts';

/** The plugin's name is the prefix its skills are listed under. */
const PLUGIN = `{"name":"project-skills","description":"This project's own skills, from its .agents/skills folder.","version":"1.0.0"}`;
const COPIES = 'project-skills';
const MANIFEST = '.claude-plugin/plugin.json';
const USED = '.used';
const KEEP_FOR_MS = 30 * 24 * 60 * 60 * 1000;

type Skills = readonly (readonly [string, Files])[];

/** A folder of Faber's own that is what it looks like: not a link, and holding these entries and no other. */
async function holdsOnly(dir: string, names: readonly string[]): Promise<boolean> {
  if (!(await plainFolder(dir))) return false;
  const found = await readdir(dir).catch(() => undefined);
  return found?.length === names.length && names.every((name) => found.includes(name));
}

/** The CLI loads whatever a plugin folder holds (hooks, commands, servers): a copy is used only when it holds the skills that
 * were hashed and nothing else, at every level, with no link anywhere. */
async function whole(root: string, skills: Skills): Promise<boolean> {
  const shape = (await holdsOnly(root, ['.claude-plugin', 'skills', USED])) && (await holdsOnly(join(root, '.claude-plugin'), ['plugin.json']))
    && (await plainFile(join(root, MANIFEST))) && (await plainFile(join(root, USED)))
    && (await readFile(join(root, MANIFEST), 'utf8').then((text) => text === PLUGIN, () => false))
    && (await holdsOnly(join(root, 'skills'), skills.map(([name]) => name)));
  if (!shape) return false;
  for (const [name, kept] of skills) {
    const dir = join(root, 'skills', name);
    if (!(await plainFolder(dir)) || !(await filesWithin(dir, SKILL_LIMITS).then((now) => sameFiles(now, kept), () => false))) return false;
  }
  return true;
}

async function make(root: string, part: string, skills: Skills): Promise<void> {
  await mkdir(join(part, '.claude-plugin'), { recursive: true });
  await writeFile(join(part, MANIFEST), PLUGIN);
  await writeFile(join(part, USED), '');
  for (const [name, files] of skills) {
    for (const [rel, bytes] of files) {
      const file = join(part, 'skills', name, rel);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
  }
  // A folder that is not exactly this set (someone changed it, or a start was cut short) is replaced whole.
  const there = await lstat(root).then(() => true, (e: unknown) => {
    if (missing(e)) return false;
    throw e;
  });
  if (there && !(await plainFolder(root))) throw new Error("the copy's place is not a folder");
  // Another Faber may have made it meanwhile, and a session of its may read it already.
  if (there && (await whole(root, skills))) return rm(part, { recursive: true });
  if (there) await rm(root, { recursive: true });
  await retryBusy(() => rename(part, root));
}

/** Removes the copies no session asked for in a month. A live session reads its folder when a skill is opened, so each start
 * marks the one it uses. Only Faber's own names are looked at, and never through a link. */
async function sweep(home: string, current: string, now: number): Promise<void> {
  const names = (await readdir(home).catch(() => [])).filter((name) => join(home, name) !== current);
  for (const name of names.slice(0, 256)) {
    const path = join(home, name);
    if (!/^(?:\.part-.*|[0-9a-fA-F]{32})$/s.test(name) || !(await plainFolder(path))) continue;
    const mark = (await plain(join(path, USED))) ?? (await plain(path));
    if (mark && now - mark.mtimeMs > KEEP_FOR_MS) await rm(path, { recursive: true, force: true }).catch(() => {});
  }
}

/** The folders being looked at or made now. Two starts of one project ask for the same one at the same moment: were each to make
 * it, the second would take away the folder the first was just given. */
const making = new Map<string, Promise<boolean>>();
/** Whether the folder holds exactly these skills in the end. */
async function made(home: string, root: string, skills: Skills): Promise<boolean> {
  if (await whole(root, skills)) {
    await writeFile(join(root, USED), '').catch(() => {});
    return true;
  }
  const part = join(home, `.part-${randomUUID().replaceAll('-', '')}`);
  try {
    await make(root, part, skills);
    return true;
  } catch {
    await rm(part, { recursive: true, force: true }).catch(() => {});
    return whole(root, skills);
  }
}

/** One folder per set of skills, named by the exact bytes it holds, so sessions with the same set share it and a changed set
 * never rewrites a folder a live session reads. Nothing when a checked copy cannot be made. */
export async function copies(data: string, skills: Skills): Promise<string | undefined> {
  const hash = createHash('sha256');
  for (const [name, files] of skills) {
    hash.update(`${name}\0${files.length}\0`);
    for (const [rel, bytes] of files) hash.update(`${rel}\0${bytes.length}\0`).update(bytes);
  }
  const home = join(data, COPIES);
  const root = join(home, hash.digest('hex').slice(0, 32));
  await mkdir(home, { recursive: true }).catch(() => {});
  if (!(await plainFolder(home))) return undefined;
  let ready = making.get(root);
  if (!ready) {
    ready = made(home, root, skills).finally(() => making.delete(root));
    making.set(root, ready);
  }
  if (!(await ready)) return undefined;
  await sweep(home, root, Date.now());
  return root;
}
