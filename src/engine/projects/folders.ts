// What each project's folder last said: there, gone, or on a disk that is away. Kept in memory and never stored.
import type { Services } from '../../contract/ports.ts';
import type { Project } from '../../shared/model.ts';
import { folderNow, type FolderNow } from '../../projects/project.ts';

export interface Folders {
  /** The project with what is known of its folder. */
  shown(project: Project): Project;
  /** Asks the disk now and keeps the answer. */
  look(project: Project): Promise<FolderNow>;
  keep(id: string, now: FolderNow): void;
  forget(id: string): void;
  /** Reads every folder again; one read at a time, and the last one asked for counts. */
  refresh(): Promise<void>;
}
const same = (a: FolderNow | undefined, b: FolderNow): boolean => a?.state === b.state && a.repository === b.repository;

export function folders(s: Pick<Services, 'store'>, moved: (project: string) => void, ask: (path: string) => Promise<FolderNow> = folderNow): Folders {
  const states = new Map<string, FolderNow>();
  const keep = (id: string, now: FolderNow): void => {
    const before = states.get(id);
    states.set(id, now);
    if (!same(before, now)) moved(id);
  };
  let asked = 0;
  let reading: Promise<void> | undefined;
  const readAll = async (): Promise<void> => {
    for (let mine = 0; mine !== asked; ) {
      mine = asked;
      const before = new Map(states);
      const read = await Promise.all(s.store.projects.now().map(async ({ id, path }) => ({ id, path, now: await ask(path) })));
      if (mine !== asked) continue;
      const current = s.store.projects.now();
      // A turn or a new folder may have said something newer meanwhile.
      for (const { id, path, now } of read) if (states.get(id) === before.get(id) && current.some((p) => p.id === id && p.path === path)) keep(id, now);
      for (const id of states.keys()) if (!current.some((p) => p.id === id)) states.delete(id);
    }
  };
  return {
    shown: (project) => ({ ...project, ...states.get(project.id) }),
    async look({ id, path }) {
      const now = await ask(path);
      // It may have been pointed elsewhere, or have gone, while the disk answered.
      if (s.store.projects.now().some((p) => p.id === id && p.path === path)) keep(id, now);
      return now;
    },
    keep,
    forget: (id) => void states.delete(id),
    refresh() {
      asked += 1;
      return (reading ??= readAll().finally(() => (reading = undefined)));
    },
  };
}
