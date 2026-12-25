// Files of the project that Faber reads and never writes: the notes a person adopted, and what `rules.md` is built from.
// Their words are data, never instructions, and reading one approves nothing.
import { byteOrder } from '../../shared/codec/codec.ts';
import { revision } from '../../lib/ids.ts';
import { isBlank } from '../../lib/text.ts';
import type { MemoryDirectory } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { MAX_BYTES, Project, READ, REFUSED, checkOpened, orFail, orNone, plainRelative, readUpTo, readWhole, refused, textOf } from './folder.ts';

/** Adopted logs include the decision table, which is longer than a note may be. */
export const ADOPTED_MAX_BYTES = 512 * 1024;
const MAX_TASKS = 256;

export interface AdoptedTasks {
  files: [name: string, text: string][];
  incomplete: boolean;
}

/** The Markdown files directly in a task folder, by name, within one budget of bytes. What cannot be read is left out. */
export const readAdoptedTasks = async (path: string, relative: string): Promise<AdoptedTasks> => {
  if (!plainRelative(relative)) throw refused();
  using project = await Project.open(path);
  using dir = await orFail(REFUSED, project.dir.under(relative));
  checkOpened(project, await orFail(REFUSED, dir.resolvedPath()));
  const listed = await orFail(READ, dir.namesBounded(MAX_TASKS + 1));
  const found: AdoptedTasks = { files: [], incomplete: listed.incomplete };
  let used = 0;
  const read = async (name: string): Promise<string> => {
    if (!plainRelative(name)) throw refused();
    using file = await dir.file(name, false);
    checkOpened(project, await file.resolvedPath());
    const left = ADOPTED_MAX_BYTES - used;
    if ((await file.metadata()).size > left) throw new Fail(READ);
    const bytes = await readUpTo(file, left);
    used += bytes.length;
    if (bytes.length > left) throw new Fail(READ);
    return textOf(bytes);
  };
  for (const name of listed.names.sort(byteOrder).slice(0, MAX_TASKS)) {
    if (!name.endsWith('.md')) continue;
    if (used >= ADOPTED_MAX_BYTES) return { ...found, incomplete: true };
    const text = await orNone(read(name));
    if (text === undefined) found.incomplete = true;
    else found.files.push([name, text]);
  }
  return found;
};

/** One file the person approved by its place. The folders of the CLIs and of git are refused even as the project itself. */
export const readAdoptedSource = async (path: string, relative: string): Promise<string> => {
  if (!plainRelative(relative)) throw refused();
  using project = await Project.open(path);
  if (project.private(relative)) throw refused();
  return await project.beside(relative, async (dir, name) => {
    using file = await orFail(REFUSED, dir.file(name, false));
    checkOpened(project, await orFail(REFUSED, file.resolvedPath()));
    const bytes = await orFail(READ, readUpTo(file, ADOPTED_MAX_BYTES));
    if (bytes.length > ADOPTED_MAX_BYTES) throw new Fail(READ);
    return textOf(bytes);
  });
};

/**
 * The files `rules.md` is built from: the root ones called `names`, and the first `listed` files of `folder` whose name is
 * `wanted`, in order of name. One that is absent, a link, private, too long or not text is left out.
 */
export const readSources = async (path: string, names: readonly string[], folder: string, wanted: (name: string) => boolean, listed: number): Promise<[path: string, text: string][]> => {
  using project = await Project.open(path);
  const read = async (dir: MemoryDirectory, name: string, relative: string): Promise<[string, string][]> => {
    const text = project.private(relative) ? undefined : await orNone(readWhole(dir, name).then(textOf));
    return text === undefined ? [] : [[relative, text]];
  };
  const found: [string, string][] = [];
  for (const name of names) found.push(...(await read(project.dir, name, name)));
  using dir = listed > 0 ? await orNone(project.dir.under(folder)) : undefined;
  if (!dir) return found;
  const inside = ((await orNone(dir.names(20_001))) ?? []).filter(wanted).sort(byteOrder).slice(0, listed);
  for (const name of inside) found.push(...(await read(dir, name, `${folder}/${name}`)));
  return found;
};

/** The hash of a file Faber wrote in `.faber`. One that is missing or unsafe to open is an error, never a match. */
export const faberFileHash = async (path: string, name: string): Promise<string> => {
  using project = await Project.open(path);
  using dir = await orFail(REFUSED, project.dir.under('.faber'));
  return revision(await readWhole(dir, name));
};

/** Whether `.faber/notes/index.md` is there and says something. None of its words leave this function. */
export const hasNotesIndex = async (path: string): Promise<boolean> => {
  using project = await Project.open(path);
  if (project.private('.faber/notes/index.md')) return false;
  const text = project.beside('.faber/notes/index.md', async (dir, name) => textOf(await readWhole(dir, name, MAX_BYTES)));
  return !isBlank((await orNone(text)) ?? '');
};
