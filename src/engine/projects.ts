// The projects of the person: their folders, what each allows, and what a session in one starts with. What is asked before a
// permission is decided (`asksToPublish`, `paused`, `neverTouch`) answers the stricter side when the record cannot be read.
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ModuleFactory, Projects, Services } from '../contract/ports.ts';
import { reasonKey } from '../core/project_guard.ts';
import { folderNow } from '../projects/project.ts';
import { Fail } from '../shared/failure.ts';
import type { Project } from '../shared/model.ts';
import { checkedFolder } from '../store/permissions.ts';
import { projectLimits } from './project_guard.ts';
import { cards } from './projects/card.ts';
import { folders } from './projects/folders.ts';
import { remember, rules } from './projects/recents.ts';
import { changeProject, projectsFile, readable } from './projects/records.ts';

const PAUSED = 'reason.project.paused';
const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false);

export const projects: ModuleFactory<'projects'> = (s: Services) => {
  /** The project's record or its folder's state moved: the list and whoever keeps something of it hear at once. */
  const said = (project: string, removed = false): void => {
    s.news.say('projects', { project, ...(removed && { removed }) });
    s.news.say('listed', {});
  };
  const states = folders(s, said);
  const guard = projectLimits(s);
  const { card, neverTouch, settled } = cards(s);

  /** The folder's project: the one already there, or a new one at the end of the list. */
  const add = async (path: string): Promise<Project> => {
    // A list that cannot be read is an error, never an empty one: writing it back would lose every grant and confirmed check.
    await projectsFile(s).checked();
    await remember(s, (now) => rules.used(now, path));
    const now = await folderNow(path);
    let made: Project | undefined;
    let known: Project | undefined;
    await projectsFile(s).change(async (all) => {
      for (const p of all) if (await rules.samePlace(p.path, path)) return (known = p) && all;
      made = { id: s.newId(), name: basename(path) || path, path, separateCopies: true };
      return [...all, made];
    });
    if (known) return { ...known, ...(await folderNow(known.path)) };
    const project = made as unknown as Project;
    states.keep(project.id, now);
    return { ...project, ...now };
  };

  const port: Projects = {
    get(id) {
      const project = s.store.projects.now().find((p) => p.id === id);
      return project && states.shown(project);
    },
    async edit(id, change) {
      const { project, changed } = await changeProject(s, id, change);
      if (changed) said(id);
      return states.shown(project);
    },
    async openFolder(path) {
      const real = await checkedFolder(path);
      if (real === null) throw new Fail('error.workingFolder');
      if (!(await isFolder(real))) throw new Fail('error.recents.gone');
      return add(real);
    },
    workIn(conversation, folder) {
      s.conversations.edit(conversation, 'projects', (c) => {
        if (folder === null) delete c.workingFolder;
        else c.workingFolder = folder;
      });
    },
    async folder(id) {
      const project = s.store.projects.now().find((p) => p.id === id);
      if (!project) throw new Fail('error.projectGone');
      const { state } = await states.look(project);
      if (state !== 'present') throw new Fail(`error.project.${state}`);
      // Checked at every start: a link put there since may lead somewhere that is not allowed.
      const real = await checkedFolder(project.path);
      if (real === null) throw new Fail('error.workingFolder');
      return real;
    },
    whyRefused(project, work) {
      if (readable(s) === null) return PAUSED;
      const refusal = guard.admit(project, work);
      return refusal && reasonKey(refusal);
    },
    paused: (id) => readable(s)?.some((p) => p.id === id && p.paused === true) ?? true,
    asksToPublish: (id) => readable(s)?.some((p) => p.id === id && p.limits?.requirePublishApproval === true) ?? true,
    startCard: card,
    neverTouch,
  };
  return {
    port,
    start: async () => {
      // The disk may take long to answer for a folder on a network: nobody waits for it.
      void states.refresh().catch(() => s.log('the folders of the projects were not read'));
    },
    stop: async () => void (await settled()),
  };
};
