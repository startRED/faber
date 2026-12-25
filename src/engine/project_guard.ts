// The person's limits on a project (R615): a pause that lasts, how many work at once, proposals before a conversation starts
// another, and publishing that waits for them. This is the engine's side; the rules themselves are core/project_guard.ts.
import { admitWorker, applyPatch, type GuardRefusal, message, normalized, parseProjectRules, type WorkerKind } from '../core/project_guard.ts';
import type { OwnCard, Services } from '../contract/ports.ts';
import type { Read, TurnRef } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { Project, ProjectLimits } from '../shared/model.ts';
import { stale } from './approvals/cards.ts';
import { stopTurn } from './approvals/stop.ts';
import type { WithClose, WithWorkers } from './helpers.ts';

export { publicationMode } from './approvals/access.ts';

export const CHILD_PROPOSAL = 'faber.project.child';
export const childKind = (approved: boolean): WorkerKind => (approved ? 'approvedChildConversation' : 'childConversation');

const WAITING = "The proposal is waiting for the person's approval. Do not retry or start this work another way.";
const ALREADY = 'A child proposal is already waiting for the person.';
const DECLINED = 'The person declined the child conversation proposal.';

/** What an agent wants to start, or go on with, in another conversation. */
export interface ChildProposal {
  readonly title: string;
  readonly brief: string;
  /** Starts it as approved work and answers the words the agent hears. A refusal is thrown. */
  start(): Promise<string>;
}
/**
 * The card for a conversation an agent wants to start in a project that asks first. Answers what the agent hears now; how it
 * ended comes to it later, as a message Faber sends by itself.
 */
export const childProposals = (s: Services, own: (turn: TurnRef, card: OwnCard) => boolean) => {
  /** The one that waits, by the conversation that asked: its reply and project. */
  const asked = new Map<string, { readonly reply: string; readonly project: string }>();
  s.news.on('gone', ({ conversation }) => asked.delete(conversation));
  const refused = message({ kind: 'proposeBeforeStart' });
  return {
    propose(by: string, { title, brief, start }: ChildProposal): string {
      const turn = s.turns.current(by);
      const project = s.conversations.get(by)?.projectId;
      if (!turn || project === undefined) return refused;
      if (asked.get(by)?.reply === turn.reply) return ALREADY;
      const mine = { reply: turn.reply, project };
      const put = own(turn, {
        requestId: s.newId(),
        tool: CHILD_PROPOSAL,
        input: { title, brief },
        outlives: true,
        dropped: () => void (asked.get(by) === mine && asked.delete(by)),
        async answered({ allow }) {
          if (asked.get(by) === mine) asked.delete(by);
          const c = s.conversations.get(by);
          if (!c || c.projectId !== project) throw stale();
          const said = allow ? await start().catch((e: unknown) => `The approved conversation could not start: ${e instanceof Error ? e.message : 'error.driverStopped'}.`) : DECLINED;
          await s.turns.sendByItself(by, said, { why: 'wake.asked' }).catch(() => s.log('how a proposal ended could not be told to the conversation'));
        },
      });
      if (!put) return refused;
      asked.set(by, mine);
      return WAITING;
    },
  };
};

const taken = new WeakMap<Services, Set<string>>();
/**
 * Conversations let in whose turn is still being made: `admit` counts them from the same tick, so calls that come together
 * never share a place. Whoever adds one takes it out once its turn stands or could not start.
 */
export const comingIn = (s: Services): Set<string> => {
  const set = taken.get(s) ?? new Set<string>();
  taken.set(s, set);
  return set;
};

const PROTECTED = 'the person enabled publication approval for this project';
/**
 * The person's pause and limits, for the module that answers their commands. The disk comes first: what runs is stopped only
 * once a restart would find the project paused too.
 */
export const projectLimits = (s: Services) => {
  const coming = comingIn(s);
  const inProject = (project: string): Read[] => [...s.conversations.loaded()].filter((c) => c.projectId === project);
  const edit = (project: string, change: (project: Project) => Project): Promise<Project> => {
    if (!s.projects.get(project)) throw new Fail('error.project.notFound');
    return s.projects.edit(project, change);
  };
  const setLimits = async (project: string, limits: (now: ProjectLimits) => ProjectLimits): Promise<Project> => {
    const before = s.projects.get(project)?.limits?.requirePublishApproval ?? false;
    const updated = await edit(project, (p) => ({ ...p, limits: normalized(limits(p.limits ?? {})) }));
    // Turned off, an open process is replaced at its next turn: it runs another mode than the one wanted.
    if (!before && updated.limits?.requirePublishApproval) {
      for (const { id } of inProject(project)) {
        // Work is held as with Stop. A turn whose effect outside may already have happened is never played again.
        if (s.turns.busy(id)) {
          s.turns.interrupt(id, true);
          // At once: one that outlived its lead's reply still has the rights it was opened with.
          (s.helpers as unknown as WithClose).close(id, PROTECTED);
        }
        stopTurn(s, id);
        s.sessions.retire(id, true);
      }
    }
    return updated;
  };
  return {
    async setPaused(project: string, paused: boolean): Promise<Project> {
      const updated = await edit(project, (p) => {
        const next = { ...p, paused };
        if (!paused) delete (next as Project).paused;
        return next;
      });
      if (paused) for (const { id, compacting } of inProject(project)) {
        if (s.turns.current(id) || compacting || s.helpers.running(id).length > 0 || s.checks.running(id)) s.turns.interrupt(id, true);
      }
      return updated;
    },
    setLimits: (project: string, limits: ProjectLimits) => setLimits(project, () => limits),
    /** Rules in the person's words, over the limits kept now. */
    applyRules(project: string, rules: string): Promise<Project> {
      const patch = parseProjectRules(rules);
      if (!patch) throw new Fail('error.project.rules');
      return setLimits(project, (now) => applyPatch(now, patch));
    },
    /** The one gate for helpers, child conversations, schedules, goals and what wakes by itself. Null lets it in. */
    admit(project: string, kind: WorkerKind): GuardRefusal | null {
      const record = s.projects.get(project);
      if (!record) return null;
      const here = inProject(project).filter((c) => c.archivedAt === undefined);
      const works = (c: Read): boolean => s.turns.current(c.id) !== undefined || coming.has(c.id);
      const helpers = inProject(project).reduce((sum, c) => sum + (s.helpers as unknown as WithWorkers).workers(c.id), 0);
      const children = here.filter((c) => (c.startedBy !== undefined || c.goalFix !== undefined) && works(c)).length;
      // Finished children nobody opened yet.
      const pending = here.filter((c) => c.startedBy !== undefined && !works(c) && c.ended !== undefined).length;
      return admitWorker(record.paused ?? false, record.limits ?? {}, helpers + children, pending, kind);
    },
  };
};
