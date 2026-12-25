// What the copies need from lanes whose ports do not say it yet. Each has an answer for an engine without that lane.
// contract-request: these belong in src/contract/ports.ts; until then `copiesWith` receives them.
import type { Services } from '../../contract/ports.ts';
import type { WorkCopy } from '../../shared/model.ts';
import type { Erase, EraseWithin } from '../../projects/project/copy/tree.ts';
import type { GoalsPlus } from '../goals.ts';
import { appsOf } from '../apps.ts';
import { editWorkerStep } from '../plans/members.ts';
import type { ProjectsPlus } from '../projects.ts';
import { terminalsOf } from '../terminals.ts';
import { availableSpaceOf } from './space.ts';

export interface CopyNeeds {
  /** The folders on drives the person chose, and which of them gets new copies: null for the data folder (lane storage). */
  storage(): { readonly fresh: string | null; readonly roots: readonly string[] };
  /** The commit a conversation starts at: the build that crashed, for a standing goal's fix (lane goals). */
  startAt(conversation: string): string | undefined;
  /** The copy of a plan step's conversation is there: the step records its branch and the leader's commit (lane plans). */
  stepStarted(conversation: string, copy: { readonly branch: string; readonly base: string }): void;
  /** Something outside the conversation's own work is in this folder: a rewind point being closed, an app, the person's shell,
   * a question on the side, a check (lanes changes, apps, terminals, checks). Null while nobody can tell: then no stopped copy
   * gives its build folders up, since a server the person left running there would lose its packages. */
  readonly inUse: ((conversation: string, folder: string) => boolean) | null;
  /** No check runs. */
  quiet(): boolean;
  /** A game is in front: the sweep waits for another time. */
  playing(): Promise<boolean>;
  /** A standing goal runs somewhere (lane goals). */
  goalRunning(): boolean;
  /** Build folders copied into a new copy from the project's (`project/seed.ts`, lane projects). */
  readonly seed: {
    begin(data: string, conversation: string, copy: WorkCopy): void;
    seeding(folder: string): boolean;
    sweepLeftovers(data: string, erase?: Erase): Promise<void>;
  };
  /** What deletes the folders of a sweep, when not a quiet removal. */
  readonly erase?: Erase;
  readonly eraseWithin?: EraseWithin;
  /** Bytes free where the folder is; null when nobody can say. */
  room(folder: string): Promise<number | null>;
}
export const NONE: CopyNeeds = {
  storage: () => ({ fresh: null, roots: [] }), startAt: () => undefined, stepStarted: () => {}, inUse: null, quiet: () => true, playing: async () => false, goalRunning: () => false,
  seed: { begin: () => {}, seeding: () => false, sweepLeftovers: async () => {} }, room: availableSpaceOf,
};
/** What the running engine gives. The goals are built after the copies, so their port is read when it is asked. */
export const given = (s: Services): Partial<CopyNeeds> => ({
  startAt: (conversation) => (s.goals as GoalsPlus).startAt(conversation),
  goalRunning: () => (s.goals as GoalsPlus).goalRunning(),
  seed: (s.projects as ProjectsPlus).seeds,
  storage: () => (s.projects as ProjectsPlus).storage(),
  stepStarted(conversation, { branch, base }) {
    const lead = s.conversations.get(conversation)?.startedBy;
    // What the step started from stays: a copy made again after it retired starts elsewhere.
    if (lead !== undefined) editWorkerStep(s, lead, conversation, ({ worker }) => void (worker && !worker.branch && Object.assign(worker, { branch, base })));
  },
  // contract-request: `Helpers.asking(conversation)`, a question on the side whose process works in this folder.
  inUse: (conversation, folder) =>
    (appsOf(s)?.active(conversation, folder) ?? false) || (terminalsOf(s)?.holds(conversation) ?? false) || (s.checks.verifier?.activeIn(folder) ?? false) ||
    ((s.helpers as { asking?(conversation: string): boolean }).asking?.(conversation) ?? false),
  quiet: () => s.checks.verifier?.idle() ?? true,
  playing: async () => (await s.checks.verifier?.gameInFront()) ?? false,
});
