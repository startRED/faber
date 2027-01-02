// Running the project's app: a dev server the person starts explicitly, owned by the conversation that started it. Only a
// command they confirmed runs, with the scripts and package manager settings they saw; the package manager is the one of the
// PC, never one of the project's own, and it is started without a shell. A project of plain pages needs none (run_app/pages.ts).
import { realpathSync, statSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { Apps, Services } from '../contract/ports.ts';
import { markedEnv } from '../core/proc.ts';
import { keyedMutex } from '../lib/mutex.ts';
import type { NativeChild, SpawnOptions } from '../native/types.ts';
import { nodeTool } from '../projects/own_launch.ts';
import { pathWithin } from '../projects/project/git.ts';
import { commandOf, confirm, confirmed, declared, type Declaration, seen as seenOf, stampOf } from '../projects/project/run_app.ts';
import { holdBudget } from '../projects/verify/budget.ts';
import { Fail } from '../shared/failure.ts';
import type { RunAppOutput, RunAppView } from '../shared/engine.ts';
import type { Project } from '../shared/model.ts';
import type { Cli } from '../store/cli.ts';
import { mayWorkAlone } from './routing/books.ts';
import { firstPage, pages } from './run_app/pages.ts';
import { follow, type Run } from './run_app/run.ts';

/** How long a deletion, a project's removal or the close of Faber waits for an app it stopped. */
const STOP_HELD = 300;
/** Ended runs kept so a pane opened again still says how they ended. */
const KEPT = 16;
const WINDOWS = process.platform === 'win32';

/** What a test replaces: how a program starts, and where npm is. */
export interface RunAppParts {
  readonly spawn?: (options: SpawnOptions) => Promise<NativeChild>;
  readonly npm?: (folder: string, project: string) => Cli | null;
  readonly budget?: () => { readonly env: Readonly<Record<string, string>>; release(): void };
}
export interface RunningApps extends Apps {
  start(conversation: string, seen: string | null): Promise<RunAppView>;
  status(conversation: string): RunAppView;
  output(conversation: string): RunAppOutput;
  stop(conversation: string): RunAppView;
}

const within = (path: string, folder: string): boolean => folder !== '' && isAbsolute(folder) && pathWithin(path, folder);
/** npm of the PC. One inside the project, by its own path or through a link, would let the project pick the program. */
export const npmOutside = (path: string, folder: string, project: string): Cli | null => {
  let real = '';
  try {
    real = realpathSync.native(project);
  } catch {
    // The folder is gone: its written path still counts.
  }
  const outside = (file: string): boolean => ![folder, project, real].some((root) => within(file, root));
  const usable = (file: string): boolean => {
    try {
      const target = realpathSync.native(file);
      return outside(file) && outside(target) && statSync(target).isFile();
    } catch {
      return false;
    }
  };
  for (const dir of path.split(WINDOWS ? ';' : ':')) {
    // A relative entry would be read from the project's folder.
    const found = isAbsolute(dir) ? nodeTool('npm', dir, WINDOWS, usable) : null;
    if (found) return found;
  }
  return null;
};

const notice = (reason: string): RunAppView => ({ phase: 'notice', reason, output: '' });
const LAUNCH = 'reason.runApp.launch';

export const runningApps = (s: Services, parts: RunAppParts = {}): RunningApps => {
  const { spawn = (options) => s.native.spawn(options), npm = (folder, project) => npmOutside(process.env.PATH ?? '', folder, project), budget = holdBudget } = parts;
  let runs: Run[] = [];
  let closing = false;
  const starts = keyedMutex();
  let starting = 0;
  const mine = (id: string): Run | undefined => runs.findLast((run) => run.owner === id);
  const same = (a: string, b: string): boolean => pathWithin(a, b) && pathWithin(b, a);

  const launch = async (owner: string, project: string, folder: string, real: string, found: Declaration, cli: Cli): Promise<Run> => {
    const shared = budget();
    try {
      // npm starts a shell of its own for a script, inside the same tree.
      const child = await spawn({ file: cli.command, args: [...cli.prefix, 'run', found.script], cwd: folder, env: markedEnv({ budget: shared.env }) });
      return follow(child, s.clock, { owner, project, folder: real, command: commandOf(found) }, shared.release);
    } catch (e) {
      shared.release();
      throw e;
    }
  };
  /** Keeps the latest notices. One that runs always keeps its place. */
  const remember = (run: Run): void => {
    let kept = 0;
    runs = [...runs.toReversed().filter((old) => old.active() || (!same(old.folder, run.folder) && (kept += 1) <= KEPT)).toReversed(), run];
  };

  const started = async (id: string, run: Run): Promise<RunAppView> => {
    remember(run);
    // Faber closed, or the conversation went, while it started.
    if (closing || !(await s.conversations.open(id).then(() => true, () => false))) return run.stop();
    return run.view();
  };

  const begin = async (id: string, seen: string | null): Promise<RunAppView> => {
    const running = runs.find((run) => run.owner === id && run.active());
    if (running) return running.view();
    if (closing || !mayWorkAlone(s)) throw new Fail(LAUNCH);
    runs = runs.filter((run) => run.owner !== id);
    const c = await s.conversations.open(id);
    if (c.area !== 'project') throw new Fail('error.conversationGone');
    const project = c.projectId === undefined ? undefined : s.projects.get(c.projectId);
    if (!project) throw new Fail('error.projectGone');
    // A copy still being made is only named in the record.
    if (c.copy && !c.copy.root) return notice('reason.runApp.copyPending');
    const folder = await s.conversations.folder(id).catch(() => '');
    if (folder === '' || !(await stat(folder).then((own) => own.isDirectory(), () => false))) throw new Fail('error.workingFolder');
    const real = await realpath(folder).catch(() => folder);
    if (runs.some((run) => run.active() && same(run.folder, real))) return notice('reason.runApp.busy');
    const found = await declared(folder);
    if (!found) {
      const place = await firstPage(real);
      if (place === null) return notice('reason.runApp.missing');
      const run = await pages(real, place, s.clock, { owner: id, project: project.id, folder: real }).catch(() => null);
      return run ? started(id, run) : notice(LAUNCH);
    }
    if (found.manager !== 'npm') return notice('reason.runApp.managerUnsupported');
    const stamp = await stampOf(found, folder).catch(() => {
      throw new Fail(LAUNCH);
    });
    // Read again: the project's record may have changed while the folder was read.
    const known = confirmed(s.projects.get(project.id) ?? project, stamp);
    const now = seenOf(stamp, folder);
    if (seen === null ? !known : seen !== now) return { phase: 'confirm', command: commandOf(found), scripts: found.scripts.map(([name, line]) => [name, line]), seen: now };
    const cli = npm(folder, project.path);
    if (!known) {
      await s.projects.edit(project.id, (saved: Project) => confirm(saved, stamp)).catch((e: unknown) => {
        throw e instanceof Fail && e.key.startsWith('error.project') ? e : new Fail('error.store.write');
      });
    }
    if (!cli) return notice('reason.runApp.managerMissing');
    let run: Run;
    try {
      run = await launch(id, project.id, folder, real, found, cli);
    } catch (e) {
      s.log(`the project's app did not start: ${e instanceof Error ? e.name : 'unknown'}`);
      return notice(LAUNCH);
    }
    return started(id, run);
  };

  const end: RunningApps['end'] = async (of) => {
    if (of === 'all') closing = true;
    const copy = of !== 'all' && 'copy' in of && of.copy !== undefined ? await realpath(of.copy).catch(() => undefined) : undefined;
    const asked = (run: Run): boolean => of === 'all' || ('project' in of ? run.project === of.project : run.owner === of.conversation || (copy !== undefined && pathWithin(run.folder, copy)));
    // One that is starting now is found once it started.
    await starts.run('start', () => {});
    const ends = runs.filter((run) => run.active() && asked(run));
    for (const run of ends) run.stop();
    const held = Promise.withResolvers<void>();
    const cancel = s.clock.after(STOP_HELD, held.resolve);
    await Promise.race([Promise.all(ends.map((run) => run.over())), held.promise]);
    cancel();
    if (ends.some((run) => run.active())) throw new Fail('reason.runApp.stopFailed');
  };

  return {
    // One start at a time, so two conversations of one folder never both find it free.
    start(id, seen) {
      starting += 1;
      return starts.run('start', () => begin(id, seen)).finally(() => void (starting -= 1));
    },
    status: (id) => mine(id)?.view() ?? { phase: 'idle' },
    output(id) {
      const run = mine(id);
      return run ? { text: run.output(), since: run.since, command: run.command } : { text: '', since: 0, command: '' };
    },
    stop: (id) => runs.find((run) => run.owner === id && run.active())?.stop() ?? { phase: 'idle' },
    active: (id, copy) => runs.some((run) => run.active() && (run.owner === id || (copy !== undefined && pathWithin(run.folder, copy)))),
    running: () => starting > 0 || runs.some((run) => run.active()),
    end,
  };
};
