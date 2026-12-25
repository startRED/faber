// Where the conversations of a plan's steps stand, and the plan as the screen draws it with them.
import { type State, stateOf } from '../../core/conversation_state.ts';
import { shownPlan as drawn } from '../../core/model.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { Conversation, MemberState, Plan, PlanStep } from '../../shared/model.ts';
import { unlessMissing } from '../not_ported.ts';

const MEMBER: Readonly<Record<State, MemberState>> = {
  working: 'running',
  // A stuck run is still spending.
  stuck: 'running',
  waiting: 'waiting',
  concluded: 'done',
  failed: 'failed',
  // A turn that ended with no conclusion does not finish its step.
  unconcluded: 'stopped',
  stopped: 'stopped',
  // Cut off when Faber closed: not running, and a resume picks it up.
  interrupted: 'stopped',
};
/** The conversation that does a step. */
export const doerOf = (step: PlanStep): string | undefined => step.worker?.conversation ?? step.conversation;
export const exists = (s: Services, id: string): boolean => s.conversations.get(id) !== undefined || s.store.conversations.exists(id);

export const waitsForCommand = (s: Services, c: Read): boolean =>
  unlessMissing(() => s.waits.waitingCommand(c.id), null) !== null ||
  (!c.stopped && c.archivedAt === undefined && c.keepGoing?.waiting?.why === 'command' && !c.messages.at(-1)?.permissions?.length);
/** Where a conversation in memory stands: one that waits for its own background command is at work. */
export const liveState = (s: Services, c: Read): State => (waitsForCommand(s, c) ? 'working' : stateOf(s.turns.current(c.id) !== undefined, c as Conversation));
export const memberState = (s: Services, id: string): MemberState => {
  const c = s.conversations.get(id);
  if (c) return MEMBER[liveState(s, c)];
  const saved = s.store.conversations.list().find((row) => row.id === id)?.state;
  // Nothing runs a conversation that is not in memory.
  return saved === undefined || saved === 'working' ? 'stopped' : MEMBER[saved];
};
export const atWork = (state: MemberState): boolean => state === 'running' || state === 'waiting';

/** The plan with its estimate and where each step's conversation stands: a done step whose conversation works again is active. */
export const shownPlan = (s: Services, id: string): Plan | null => {
  const c = s.conversations.get(id);
  const plan = c && drawn(c as Conversation);
  if (!plan) return null;
  const steps = plan.steps.map((step): PlanStep => {
    const doer = doerOf(step);
    if (doer === undefined) return step;
    const member = memberState(s, doer);
    return { ...step, conversation: doer, member, ...(step.state === 'done' && atWork(member) ? { state: 'active' } : {}) };
  });
  return structuredClone({ ...plan, steps });
};
export const tellPlan = (s: Services, id: string): void => s.tell({ type: 'plan', conversationId: id, plan: shownPlan(s, id) });

/** Changes the step that conversation `child` works on, in the plan of the one that started it. */
export const editWorkerStep = (s: Services, lead: string, child: string, edit: (step: PlanStep) => void): boolean => {
  if (!s.conversations.get(lead)?.plan?.steps.some((step) => step.worker?.conversation === child)) return false;
  s.conversations.edit(lead, 'plans', (c) => {
    const step = c.plan?.steps.find((one) => one.worker?.conversation === child);
    if (step) edit(step);
  });
  tellPlan(s, lead);
  return true;
};
/** A step whose conversation was deleted is free again, so it keeps no files reserved. */
export const freeDeadWorkers = (s: Services, lead: string): void => {
  for (const { worker } of s.conversations.get(lead)?.plan?.steps ?? []) {
    if (!worker || exists(s, worker.conversation)) continue;
    editWorkerStep(s, lead, worker.conversation, (step) => {
      delete step.worker;
      if (step.state === 'active') step.state = 'pending';
    });
  }
};

/** Work resumed after a step was marked done: the agent confirms it again after that turn ends. */
export const reopenBusySteps = (s: Services, lead: string): void => {
  const busy = (step: PlanStep): boolean => {
    const doer = doerOf(step);
    return step.state === 'done' && doer !== undefined && atWork(memberState(s, doer));
  };
  const open = new Set(s.conversations.get(lead)?.plan?.steps.flatMap((step, i) => (busy(step) ? [i] : [])));
  if (open.size === 0) return;
  s.conversations.edit(lead, 'plans', (c) => {
    c.plan?.steps.forEach((step, i) => {
      if (open.has(i)) step.state = 'active';
    });
  });
};
