// The agent's plan, as its `plan` call sends it: checked whole against the conversations and pictures it names, then written
// down where the screen reads it. What only the disk knows is read first; from the first check to the change nothing waits.
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { TurnRef } from '../../contract/state.ts';
import { isPictureCall, pictureFile } from '../../core/browser.ts';
import { planCount, spentCents } from '../../core/model.ts';
import { BAD_BEFORE, BEHIND_MS, checkLinked, ECONOMY_LINE, estimate as estimated, keepWorkers, mapBehind, planNoted, Refused, RUNNING, waveWhere } from '../../drivers/progress.ts';
import { asText, field } from '../../lib/json.ts';
import { valueText } from '../../shared/codec/json.ts';
import type { Conversation, Plan, PlanPart } from '../../shared/model.ts';
import type { ApprovalsPlus } from '../approvals.ts';
import { type Batch, batchHolds, batchOf, type Ground, groundOf } from './batch.ts';
import { atWork, doerOf, freeDeadWorkers, memberState, tellPlan } from './members.ts';

export const GONE = 'The conversation is gone.';

/** How many times a part's tries started again. Only memory knows: no file and no screen has it. */
export interface Epochs {
  of(id: string, part: string): number;
  gone(id: string): void;
}
interface Counted extends Epochs {
  /** The plan with the counts on its parts, as the progress code reads it. */
  on(id: string, plan: Plan | undefined): Plan | undefined;
  /** Takes the counts off a plan and keeps them. */
  off(id: string, plan: Plan | undefined): void;
}
type CountedPart = PlanPart & { tries_epoch?: number };
export const epochs = (): Counted => {
  const known = new Map<string, Map<string, number>>();
  const of = (id: string, part: string): number => known.get(id)?.get(part) ?? 0;
  return {
    of,
    gone: (id) => void known.delete(id),
    on: (id, plan) => plan && { ...plan, ...(plan.parts ? { parts: plan.parts.map((p): CountedPart => ({ ...p, tries_epoch: of(id, p.id) })) } : {}) },
    off(id, plan) {
      const parts: readonly CountedPart[] = plan?.parts ?? [];
      known.set(id, new Map(parts.map((p) => [p.id, p.tries_epoch ?? 0])));
      for (const part of parts) delete part.tries_epoch;
    },
  };
};

/** The pictures the call names as a part's "before" and that this conversation does not have. */
const missingPictures = async (s: Services, id: string, input: unknown): Promise<boolean> => {
  const parts = field(input, 'parts');
  const named = Array.isArray(parts) ? parts.flatMap((part) => asText(field(part, 'before')) ?? []) : [];
  const dir = join(s.dataDir, 'attachments', id);
  for (const call of new Set(named)) if (!isPictureCall(call) || (await pictureFile(dir, call, false)) === null) return true;
  return false;
};
const startedBy = (s: Services, lead: string, id: string): boolean => {
  const c = s.conversations.get(id) ?? s.store.conversations.list().find((row) => row.id === id);
  return c?.startedBy === lead;
};

const checkConversations = (s: Services, id: string, plan: Plan, leads: boolean): void => {
  const batch = plan.contract?.batch;
  if (batch) {
    if (!leads) throw new Refused("Only the project's lead can declare a batch.");
    if (plan.steps.some((step) => step.id !== undefined && Object.hasOwn(batch.items, step.id) && step.conversation !== undefined && !step.worker)) {
      throw new Refused('Start batch conversations with their step ids before linking them.');
    }
  }
  for (const step of plan.steps.filter((one) => one.state === 'done')) {
    const doer = doerOf(step);
    if (doer !== undefined && atWork(memberState(s, doer))) throw new Refused(`${RUNNING}: ${step.id ?? ''} still has a conversation working or waiting`);
  }
  checkLinked(plan);
  // The plan never opens someone else's work.
  const other = plan.steps.find((step) => step.conversation !== undefined && !startedBy(s, id, step.conversation));
  if (other) throw new Refused(`No step was changed: ${other.conversation} is not a conversation you started. Give a step only the id that start answered.`);
};

const seen = (plan: Plan | undefined): string => {
  if (!plan) return 'The plan is cleared.';
  if (plan.steps.length === 0 && plan.parts?.length) return `The person sees the plan with ${plan.parts.length} parts.`;
  const { done, total } = planCount(plan);
  return `The person sees the plan: ${done} of ${total} steps done.`;
};
/** What the lead may start now. A serial batch gives one of its pieces at a time. */
const wave = (s: Services, id: string, plan: Plan, batch: Batch | null): string[] => {
  let serial = false;
  const free = (step: string): boolean => {
    if (!batch) return true;
    if (batchHolds(s, id, plan, step, batch) !== null) return false;
    if (batch.mode !== 'serial' || !batch.preflight.ready.some((item) => item.id === step)) return true;
    const first = !serial;
    serial = true;
    return first;
  };
  return waveWhere(plan, (step) => free(step.id ?? '')).map((step) => step.id ?? '');
};
const leaderWords = (s: Services, id: string, plan: Plan, ground: Ground): string[] => {
  const batch = batchOf(s, id, plan, ground);
  const ids = wave(s, id, plan, batch);
  return [
    ...(ids.length ? [`Steps that can start together now: ${ids.join(', ')}.`] : []),
    ...(batch ? [`Batch execution: ${valueText(batch.mode)}. Shared blockers: ${valueText(batch.preflight.sharedBlockers)}.`] : []),
  ];
};

/** Writes the plan down and answers what the agent should know of it. Throws `Refused`, with the plan left as it was. */
export const writePlan = async (s: Services, { conversation: id, reply }: TurnRef, input: unknown, counts: Counted): Promise<string> => {
  const [noPicture, ground] = [await missingPictures(s, id, input), await groundOf(s, id)];
  freeDeadWorkers(s, id);
  const c = s.conversations.get(id) as Conversation | undefined;
  if (!c) throw new Refused(GONE);
  const at = s.clock.now();
  const leads = c.area === 'project' && c.startedBy === undefined;
  const estimate = estimated(c.estimate, input, spentCents(c));
  const noted = planNoted(counts.on(id, c.plan), input, at);
  const plan = noted.plan as Plan | undefined;
  const stepsMoved = !isDeepStrictEqual(c.plan?.steps, plan?.steps);
  if (noPicture) throw new Refused(`${BAD_BEFORE}: use a browse call id with a saved picture in this conversation`);
  if (c.plan) keepWorkers(c.plan, plan);
  if (plan) checkConversations(s, id, plan, leads);

  const words = [seen(plan), ...(plan && leads ? leaderWords(s, id, plan, ground) : []), ...(estimate?.economy ? [ECONOMY_LINE] : []), ...noted.notes];
  counts.off(id, plan);
  s.conversations.edit(id, 'plans', (r) => {
    if (plan) r.plan = plan;
    else delete r.plan;
    if (estimate) r.estimate = estimate;
    else delete r.estimate;
  });
  // During a reply the answer says when what the person sees trails the work.
  const under = s.turns.current(id)?.reply === reply ? s.conversations.get(id)?.messages.findLast((m) => m.id === reply) : undefined;
  if (under) {
    const behind = plan && mapBehind(plan, stepsMoved);
    if (behind) words.push(behind);
    if (stepsMoved && under.nowAt !== undefined && at - under.nowAt > BEHIND_MS) words.push('Your status line is over 10 minutes old: send status with what you do now.');
  }
  // What waited for the plan is decided again, now that it may cover more.
  (s.approvals as ApprovalsPlus).again(id);
  tellPlan(s, id);
  s.news.say('work', { conversation: id });
  return words.join(' ');
};
