// One look at a goal: its confirmed check run by Faber's verifier, or the installed Faber's crash file read. It decides nothing;
// src/engine/goals.ts reads what came out.
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import { CRASHES, type Seen, since } from '../../projects/crash.ts';
import { view } from '../../projects/project/checks.ts';
import { resolveCommit } from '../../projects/project/copy.ts';
import { crashSignature, type Failure, faberRepo, handledOf, signature, sortCrashes } from '../../projects/project/goals.ts';
import { changed, ok, readLocal } from '../../projects/verify.ts';
import type { Project } from '../../shared/model.ts';
import type { CrashWatch, Goal, Handled } from '../../shared/projects.ts';
import type { Crashed } from './brief.ts';

/** What a look that ran found. */
export interface Looked {
  /** Null for a pass. */
  readonly failure: Failure | null;
  readonly crashed?: Crashed;
  /** Crashes a fix was started for before, now from another build: that fix did not work. */
  readonly again: readonly Handled[];
}
/**
 * `unconfirmed`: the check is no longer on the list the person confirmed, or the project is not one whose crashes are watched.
 * `skipped`: not now (a tree with changes, a run that was stopped, a file that could not be read).
 */
export type Look = 'unconfirmed' | 'skipped' | Looked;
const PASSED: Looked = { failure: null, again: [] };

export const ownerOf = (goal: Goal): string => `goal:${goal.id}`;

/** Runs the goal's check with Faber's verifier, on a clean tree and only while it is on the confirmed list. */
async function check(s: Services, project: Project, goal: Goal): Promise<Look> {
  const { path } = project;
  const { confirmed, commands, setup = [] } = await view(project);
  if (!confirmed || !commands.includes(goal.check)) return 'unconfirmed';
  const tree = await changed(s.git, path, 'HEAD');
  if (!tree || tree.files.length > 0 || !s.checks.verifier) return 'skipped';
  const local = await readLocal(path);
  const outcome = await s.checks.verifier.start({
    folder: path, owner: ownerOf(goal), level: 'full',
    request: async () => ({ folder: path, level: 'full', commands: [goal.check], setup, local, project: path }),
  });
  if (outcome.reason === 'reason.verify.stopped' || outcome.reason === 'reason.verify.noChecks') return 'skipped';
  const failure = signature(outcome);
  return failure ? { failure, again: [] } : ok(outcome) ? PASSED : 'skipped';
}

/** Runs nothing: it reads the file, never writes it, and asks git only which commit the newest line names. */
async function crashes(s: Services, { path }: Project, watch: CrashWatch, installed: string | null, now: number): Promise<Look> {
  if (installed === null || !(await faberRepo(path))) return 'unconfirmed';
  let lines: Seen[];
  try {
    lines = await since(join(installed, CRASHES), watch.since, now);
  } catch {
    return 'skipped';
  }
  const { fresh, again } = sortCrashes(watch, lines);
  // A crash that came back from another build is about the fix that failed: it comes before any new crash.
  const about = again.length > 0 ? again : fresh;
  const newest = about.at(-1);
  const failure = crashSignature(about);
  if (!failure || !newest) return PASSED;
  if (again.length > 0) return { failure, again: again.map(handledOf) };
  return { failure, again: [], crashed: { newest: newest.at, named: newest.commit, known: await resolveCommit(s.git, path, newest.commit), handled: fresh.map(handledOf) } };
}

/** Never rejects: a look that failed is one that did not happen. */
export const look = async (s: Services, project: Project, goal: Goal, installed: string | null): Promise<Look> => {
  try {
    return goal.crashes ? await crashes(s, project, goal.crashes, installed, s.clock.now()) : await check(s, project, goal);
  } catch {
    return 'skipped';
  }
};
