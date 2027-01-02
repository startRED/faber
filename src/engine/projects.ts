// The projects of the person: their folders, what each allows, and what a session in one starts with. What is asked before a
// permission is decided (`asksToPublish`, `paused`, `neverTouch`) answers the stricter side when the record cannot be read.
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ModuleFactory, Projects, Services } from '../contract/ports.ts';
import { reasonKey } from '../core/project_guard.ts';
import { validId } from '../lib/ids.ts';
import { folderNow } from '../projects/project.ts';
import { Fail } from '../shared/failure.ts';
import type { Project } from '../shared/model.ts';
import { checked } from './library/folder.ts';
import { environment, forgetEnvironment } from '../store/recents.ts';
import { type Choice, choiceOf } from '../host/storage_choice.ts';
import { projectLimits } from './project_guard.ts';
import { answerPictures, projectRooms } from './projects/answers.ts';
import { projectAtlas } from './projects/atlas.ts';
import { cards } from './projects/card.ts';
import { folders } from './projects/folders.ts';
import { changeRecents, remember, rules as recentRules } from './projects/recents.ts';
import { changeProject, notFound, projectsFile, readable } from './projects/records.ts';
import { type Seeds, seedsOf } from './projects/seeds.ts';

const PAUSED = 'reason.project.paused';
const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false);

/** What the end of a project needs from modules without a port. */
export interface ProjectNeeds {
  /** Ends the apps Faber runs for the project (apps.ts). Throws the reason one cannot be ended. */
  stopApps(project: string): Promise<void>;
  /** Closes the terminals of its conversations, once the project left the list (terminals.ts). */
  endTerminals(project: string): void;
}
/** `Projects` with what only this folder and its tests ask. */
export interface ProjectsPlus extends Projects {
  /** Every project's folder is looked at again: at the start and whenever the window comes to the front. */
  refreshFolders(): Promise<void>;
  /** The build folders of new copies, for the module copies. Cut when the engine stops. */
  readonly seeds: Seeds;
}
const NONE: ProjectNeeds = { stopApps: async () => {}, endTerminals: () => {} };

const checkId = (id: string): string => {
  if (!validId(id)) throw new Fail('error.journal.badId');
  return id;
};
/** Opens each folder that can be opened, the first of the list ending up the most recent. Fails only when none can. */
export const openFolders = async (projects: Pick<Projects, 'openFolder'>, paths: readonly string[]): Promise<Project[]> => {
  const opened: Project[] = [];
  let failure: unknown = new Fail('error.environment.folders');
  for (const path of paths.toReversed()) {
    await projects.openFolder(path).then((project) => opened.unshift(project), (e: unknown) => {
      failure = e;
    });
  }
  if (opened.length === 0) throw failure;
  return opened;
};
/** Automation keeps private definitions in the project's record; dedicated commands authorize them apart. */
const hideAutomation = (project: Project): Project => {
  const out: Project & { schedules?: unknown; workflows?: unknown } = { ...project };
  delete out.schedules;
  delete out.workflows;
  return out;
};

/** The projects the person removed: adding the folder again brings the same project back, so its conversations, which name
 * it by id, show again. What they had allowed in it (its access level, running its app) is not kept: the folder may be another. */
const REMOVED = 'removed-projects.json';
const MAX_REMOVED = 50;
const removedIn = async (s: Services): Promise<Project[]> => {
  const kept = await s.store.readJson(REMOVED).catch(() => null);
  return Array.isArray(kept) ? (kept as Project[]).filter((p) => typeof p?.id === 'string' && typeof p.path === 'string') : [];
};

export const projectsWith = (more: (services: Services) => Partial<ProjectNeeds>): ModuleFactory<'projects'> => (s) => {
  let asked: ProjectNeeds | undefined;
  const needs = (): ProjectNeeds => (asked ??= { ...NONE, ...more(s) });
  /** The project's record or its folder's state moved: the list and whoever keeps something of it hear at once. */
  const said = (project: string, removed = false): void => {
    s.news.say('projects', { project, ...(removed && { removed }) });
    s.news.say('listed', {});
  };
  const states = folders(s, said);
  const rules = recentRules(s);
  const guard = projectLimits(s);
  const { card, changing, neverTouch, rulesFile, settled } = cards(s);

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
      for (const p of await removedIn(s)) if (!all.some((now) => now.id === p.id) && (await rules.samePlace(p.path, path))) made ??= { ...p, path };
      made ??= { id: s.newId(), name: basename(path) || path, path, separateCopies: true };
      return [...all, made];
    });
    if (known) return { ...known, ...(await states.look(known)) };
    const project = made as unknown as Project;
    states.keep(project.id, now);
    return { ...project, ...now };
  };

  /** Whether something works in it or waits for the person there. */
  const busy = (id: string): boolean => s.turns.running().items.some((item) => item.projectId === id) || [...s.conversations.loaded()].some((c) => c.projectId === id && s.turns.current(c.id) !== undefined);

  /** Its conversations stop first, by the person. The folder stays as it is, and so does what Faber keeps of the project. */
  const removeProject = async (id: string): Promise<void> => {
    if (!s.projects.get(id)) throw notFound();
    if (busy(id)) throw new Fail('error.project.busy');
    // Never inside the change of the list: an app that is starting writes there, and its end waits for that start.
    await needs().stopApps(id);
    await projectsFile(s).change(async (all) => {
      if (!all.some((p) => p.id === id)) throw notFound();
      const gone = all.filter((p) => p.id === id).map(({ name, path, separateCopies, disabledMcpServers, limits, paused }) => ({ id, name, path, separateCopies, ...(disabledMcpServers && { disabledMcpServers }), ...(limits && { limits }), ...(paused && { paused }) }));
      // Not worth refusing the removal over: without it the folder comes back as a new project.
      const before = (await removedIn(s)).filter((p) => p.id !== id);
      await s.store.writeJson(REMOVED, [...gone, ...before].slice(0, MAX_REMOVED)).catch(() => s.log('the removed project could not be remembered'));
      // Ending an app and writing that take a while: a turn may have started meanwhile. That entry is read only once it left the list.
      if (busy(id)) throw new Fail('error.project.busy');
      return all.filter((p) => p.id !== id);
    });
    // One that started between the two goes too.
    await needs().stopApps(id).catch(() => {});
    // Only once the removal is saved: a failed save leaves the project and its terminals as they were.
    needs().endTerminals(id);
    states.forget(id);
    said(id, true);
  };

  /** A moved or missing project gets its new folder, and keeps its id and conversations. */
  const repoint = async (id: string, path: string): Promise<Project> => {
    const real = await checked(s, path);
    if (real === undefined) throw new Fail('error.workingFolder');
    const now = await folderNow(path);
    if (now.state !== 'present') throw new Fail(`error.project.${now.state}`);
    let old = '';
    const { project } = await changeProject(s, id, async (before, all) => {
      for (const p of all) if (p.id !== id && (await rules.samePlace(p.path, real))) throw new Fail('error.project.changed');
      if (busy(id)) throw new Fail('error.project.busy');
      old = before.path;
      return { ...before, path: real, name: basename(real) || real };
    });
    await remember(s, (recents) => rules.replaceFolder(recents, old, real));
    // Their processes work in the old folder.
    for (const c of s.conversations.loaded()) if (c.projectId === id) s.sessions.retire(c.id, true);
    states.keep(id, now);
    said(id);
    return { ...project, ...now };
  };

  /** The folder of the dialog; null when it was closed. */
  const picked = async (): Promise<string | null> => {
    try {
      return (await s.shell('pickFolder', null)).path;
    } catch (e) {
      throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail('error.folder.notLocal');
    }
  };

  const seeds = seedsOf(s);
  let choice: Choice | undefined;
  const port: ProjectsPlus = {
    seeds,
    storage() {
      // Never the data folder by default: a copy would go to a drive the person did not choose.
      if (!choice) throw new Fail('error.storage.unreachable');
      return choice.configuration();
    },
    refreshFolders: states.refresh,
    get(id) {
      const project = s.store.projects.now().find((p) => p.id === id);
      return project && states.shown(project);
    },
    async edit(id, change) {
      const { project, changed } = await changeProject(s, id, change);
      if (changed) said(id);
      return project;
    },
    async openFolder(path) {
      const real = await checked(s, path);
      if (real === undefined) throw new Fail('error.workingFolder');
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
      const real = await checked(s, project.path);
      if (real === undefined) throw new Fail('error.workingFolder');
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
    rulesFile,
    changing,
  };
  const look = (): void => void states.refresh().catch(() => s.log('the folders of the projects were not read'));
  let quiet = (): void => {};
  return {
    port,
    handlers: {
      projects: () => s.store.projects.now().map((p) => hideAutomation(states.shown(p))),
      async add_project() {
        const path = await picked();
        return path === null ? null : port.openFolder(path);
      },
      async repoint_project({ id, path }) {
        checkId(id);
        if (typeof path !== 'string' && s.test) throw new Fail('error.project.missing');
        const folder = path ?? (await picked());
        return folder === null ? null : repoint(id, folder);
      },
      remove_project: ({ id }) => removeProject(id),
      recents: () => rules.view(s.store.recents.now()),
      forget_recent: ({ path }) => changeRecents(s, (now) => rules.forget(now, path)),
      save_environment: ({ name, folders: inside }) => changeRecents(s, (now) => rules.saveEnvironment(now, s.newId(), name, inside)),
      forget_environment: ({ id }) => changeRecents(s, (now) => forgetEnvironment(now, id)),
      async start_environment({ id }) {
        const saved = environment(s.store.recents.now(), id);
        if (!saved) throw new Fail('error.environment.gone');
        return openFolders(port, saved.folders);
      },
      answer_pictures: ({ id }) => answerPictures(s, id),
      project_rooms: ({ id }) => projectRooms(s, id),
      project_atlas: ({ projectId, conversation }) => projectAtlas(s, projectId, conversation ?? undefined),
      async project_starts({ projectId, starts }) {
        await port.edit(checkId(projectId), ({ starts: _before, ...project }) => (starts ? { ...project, starts } : project));
      },
      project_pause: ({ projectId, paused }) => guard.setPaused(checkId(projectId), paused),
      project_limits({ projectId, limits, rules: words }) {
        checkId(projectId);
        if (limits && typeof words !== 'string') return guard.setLimits(projectId, limits);
        if (!limits && typeof words === 'string') return guard.applyRules(projectId, words);
        throw new Fail('error.host.badArgs');
      },
    },
    start: async () => {
      // Before the copies start and before any message is sent.
      choice = await choiceOf(s);
      // The disk may take long to answer for a folder on a network: nobody waits for it.
      look();
      quiet = s.news.on('focused', look);
    },
    stop: async () => {
      quiet();
      await Promise.all([settled(), seeds.close()]);
    },
  };
};
export const projects: ModuleFactory<'projects'> = projectsWith((s) => ({
  stopApps: (project) => s.apps.end({ project }),
  endTerminals: (project) => s.terminals.endOf(project),
}));
