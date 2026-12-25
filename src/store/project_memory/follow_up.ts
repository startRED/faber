// Tasks a conversation leaves for later, one file each in `.faber/tasks`.
import type { FollowUpTask } from '../../shared/model.ts';
import { missing, retryBusy } from '../../lib/files.ts';
import { revision } from '../../lib/ids.ts';
import { byteLength, isBlank, lines, takeChars, trim, withoutEnds } from '../../lib/text.ts';
import type { MemoryDirectory } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { MAX_ENTRIES } from './entries.ts';
import { CHANGED, Project, READ, REFUSED, WRITE, orFail, orNone, readUpTo, refused, textOf } from './folder.ts';
import { childFolder, createNote, writing } from './write.ts';

/** A task found while closing a project conversation. Its complete text is kept, never shortened. */
// contract-request: `project_memory::FollowUp`, what the agent's tool sends, is missing from src/shared.
export interface FollowUp {
  title: string;
  area?: string;
  files?: string;
  depends?: string[];
  size?: string;
  done: string;
}
const MAX_TASK = 6000;

/** The whole brief of a task; one that is too long or whose fields do not fit on a line is refused, and says why. */
export const taskFile = ({ title, area = '', files = '', depends = [], size = '', done }: FollowUp): string => {
  const line = (s: string): boolean => !isBlank(s) && !/[\r\n]/.test(s);
  if (!line(title) || isBlank(done) || [area, files, size].some((s) => s !== '' && !line(s)) || depends.some((s) => !line(s) || s.includes(',')))
    throw new Fail('A follow-up needs a title and what done looks like; its fields must each fit on one line.');
  const named = (name: string, value: string): string => (isBlank(value) ? '' : `${name}: ${trim(value)}\n`);
  const text =
    `# ${trim(title)}\n\n${named('Area', area)}${named('Files', files)}Depends: ${depends.map(trim).join(', ') || 'none'}\n` +
    `${named('Size', size)}\n${trim(done)}\n`;
  if (byteLength(text) > MAX_TASK) throw new Fail('The follow-up is over 6,000 bytes. Shorten it and try again; nothing was cut.');
  return text;
};

/** A task waits while a task it names is still in the folder. */
export const followUpReady = (text: string, files: readonly string[]): boolean => {
  const depends = lines(text).find((line) => line.startsWith('Depends:'))?.slice('Depends:'.length) ?? '';
  const stems = files.filter((file) => file.endsWith('.md')).map((file) => file.slice(0, -3));
  const there = (name: string): boolean =>
    stems.some((stem) => {
      const [, order, task] = /^([0-9]+)-([^]*)$/.exec(stem) ?? [];
      return stem === name.replace(/(?<!\.md)(?:\.md)+$/, '') || (order !== undefined && (task === name || order === name));
    });
  return !depends.split(',').map(trim).some((name) => name !== '' && name !== 'none' && there(name));
};

const tasksFolder = async (project: Project, open: (dir: MemoryDirectory, name: string) => Promise<MemoryDirectory>): Promise<MemoryDirectory> => {
  using faber = await open(project.dir, '.faber');
  return await open(faber, 'tasks');
};
const existing = (dir: MemoryDirectory, name: string): Promise<MemoryDirectory> => orFail(REFUSED, dir.under(name));
const namesOf = async (dir: MemoryDirectory): Promise<string[]> => {
  const { names, incomplete } = await orFail(READ, dir.namesBounded(MAX_ENTRIES));
  if (incomplete) throw refused();
  return names;
};
const LAST = 0xffff_ffff_ffff_ffffn;

/** Writes one task under the next number. A second one written meanwhile never replaces it. */
export const writeFollowUp = async (path: string, task: FollowUp): Promise<FollowUpTask> => {
  const text = taskFile(task);
  return writing(async () => {
    using project = await Project.open(path);
    using dir = await tasksFolder(project, childFolder);
    const orders = (await namesOf(dir)).map((name) => BigInt(/^\+?([0-9]+)-/.exec(name)?.[1] ?? 0)).filter((order) => order <= LAST);
    const slug = withoutEnds(takeChars(task.title, 64).replace(/[^A-Za-z0-9]/gu, '-'), '-').toLowerCase();
    let order = orders.reduce((a, b) => (a > b ? a : b), 0n);
    for (let tries = 0; tries < 32; tries++) {
      if (++order > LAST) throw refused();
      const name = `${String(order).padStart(3, '0')}-${slug}.md`;
      try {
        // Whole from its first moment: an empty task left by a crash would hold back every task that waits for it.
        await createNote(dir, name, Buffer.from(text));
      } catch (e) {
        if (e instanceof Fail && e.key === CHANGED) continue;
        throw new Fail(WRITE);
      }
      return { title: trim(task.title), file: `.faber/tasks/${name}`, revision: revision(text), sent: false, ready: false };
    }
    throw refused();
  });
};

const taskName = (task: FollowUpTask): string => {
  const name = task.file.startsWith('.faber/tasks/') ? task.file.slice('.faber/tasks/'.length) : '';
  if (!name.endsWith('.md') || /[/\\:\0]/.test(name)) throw refused();
  return name;
};

/** The offered tasks that nobody changed and that wait for nothing, as the folder is now. */
export const readyFollowUps = async (path: string, tasks: readonly FollowUpTask[]): Promise<FollowUpTask[]> => {
  using project = await Project.open(path);
  using dir = await tasksFolder(project, existing);
  const names = await namesOf(dir);
  const ready: FollowUpTask[] = [];
  for (const task of tasks) {
    if (task.sent) continue;
    using file = await orNone(dir.file(taskName(task), false));
    if (!file) continue;
    const bytes = await orFail(READ, readUpTo(file, MAX_TASK));
    const text = textOf(bytes);
    if (bytes.length <= MAX_TASK && revision(bytes) === task.revision && followUpReady(text, names)) ready.push({ ...task, ready: true });
  }
  return ready;
};

/** Removes the task that was offered, only while nobody changed it. */
export const removeFollowUp = (path: string, task: FollowUpTask): Promise<void> =>
  writing(async () => {
    using project = await Project.open(path);
    using dir = await tasksFolder(project, existing);
    const name = taskName(task);
    // Opening it to remove it is refused while someone reads it (a listing, an indexer): that passes.
    using file = await retryBusy(() => dir.removalFile(name)).catch((e: unknown) => {
      if (missing(e)) return undefined;
      throw refused();
    });
    if (!file) return;
    const bytes = await orFail(READ, readUpTo(file, MAX_TASK));
    if (bytes.length > MAX_TASK || revision(bytes) !== task.revision) throw new Fail(CHANGED);
    await orFail(WRITE, dir.discard(file));
  });
