// The agent's plan with its parts, its status line and its closing box, what the job has cost against its estimate, and the
// size of what an action asks of the plan. Each call is written down where the screen reads it: the plan on the
// conversation, the other two on the reply under way.
import type { Built, CallAnswerer, ModuleFactory, Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { planCovers, spentCents } from '../core/model.ts';
import { passed, type Payload, PLAN_TOOL, Refused, status, STATUS_TOOL, WRAP_UP_TOOL } from '../drivers/progress.ts';
import type { Conversation, Message, PlanSize } from '../shared/model.ts';
import { note } from '../store/method_log.ts';
import { planDemand, sizeRank } from './approvals/boundary.ts';
import { unlessMissing } from './not_ported.ts';
import { conclusions, whyNotConcluded, wordsOf } from './plans/conclusion.ts';
import { offers } from './plans/follow_ups.ts';
import { doerOf, reopenBusySteps, shownPlan, tellPlan } from './plans/members.ts';
import { epochs, writePlan } from './plans/write.ts';
import { type PlansPlus, tried } from './verifying.ts';

/** What a goal may spend in a day, in US$. */
// contract-request: `DAILY_CAP_USD` of src/projects/project/goals.ts, of lane goals.
const DAILY_CAP_USD = 2;

/** contract-request: these belong in the port, with those of `PlansPlus`. */
export interface PlansMore extends PlansPlus {
  /**
   * The closing block of a reply, taken off its text by `Trailer`: `turns` hands it over when the CLI says the turn is done,
   * before anything reads how the reply ended. The box is on the reply when this returns, or why it was refused.
   */
  closed(turn: TurnRef, payload: Payload): void | Promise<void>;
  /** The person sends a task a conclusion left, or dismisses it. The command `follow_up` belongs to `turns`. */
  followUp(conversation: string, file: string, dismiss: boolean): Promise<void>;
}
type Plans = Omit<Built<'plans'>, 'port'> & { readonly port: PlansMore };

export const plans = ((s: Services): Plans => {
  const counts = epochs();
  const closing = conclusions(s);
  const tasks = offers(s);
  const counting = new Set<Promise<void>>();

  /** At the end of a turn, once: the job spent half again its estimate, so support work runs cheaper. It stops nothing. */
  const checkEstimate = (id: string): void => {
    const c = s.conversations.get(id);
    if (!c?.estimate || c.estimate.economy || !passed(c.estimate, spentCents(c as Conversation))) return;
    s.conversations.edit(id, 'plans', (r) => void (r.estimate &&= { ...r.estimate, economy: true }));
    tellPlan(s, id);
    s.news.say('work', { conversation: id });
  };
  const spend = (id: string, usd: number | null): void => {
    const c = s.conversations.get(id);
    if (!c) return;
    const { startedBy: lead, goalFix } = c;
    if (usd !== null && Number.isFinite(usd) && usd > 0) {
      const add = (to: string): void => void s.conversations.edit(to, 'plans', (r) => void (r.spentUsd = (r.spentUsd ?? 0) + usd));
      add(id);
      if (lead !== undefined) {
        if (s.conversations.get(lead)) add(lead);
        else void s.conversations.open(lead).then(() => add(lead), () => {});
      }
      // Helpers and conversations of a goal's fix count against the project's day too.
      if (goalFix !== undefined) unlessMissing(() => s.goals.spent(goalFix, usd), undefined);
    } else if (usd === null && goalFix !== undefined && hasTokens(c.messages.at(-1))) {
      // Work with no known price is not free: the day's money is unknown after it, so it counts as all of it.
      unlessMissing(() => s.goals.spent(goalFix, DAILY_CAP_USD), undefined);
    }
    checkEstimate(id);
  };
  const hasTokens = (m: Readonly<Message> | undefined): boolean => (m?.inputTokens ?? 0) + (m?.outputTokens ?? 0) > 0;

  /**
   * The size this action asks of the plan goes on it, and the answer is whether the action waits. It is asked only for one
   * that is not small: a reading that says otherwise here is of another folder, or of none, and counts as unknown.
   */
  const holds: PlansMore['holds'] = (id, { tool, input }) => {
    const c = s.conversations.get(id);
    if (!c) return true;
    if (c.area !== 'project' || s.sessions.live(id)?.vendor === 'local') return false;
    const read = planDemand(s, id, tool, input, s.sessions.live(id)?.folder ?? null);
    const [size, why]: readonly [PlanSize, string | null] = read[0] === 'small' ? ['risky', 'unknown'] : read;
    if (sizeRank(size) > sizeRank(c.plan?.size ?? 'small') || !c.plan) {
      s.conversations.edit(id, 'plans', (r) => {
        r.plan = { ...(r.plan ?? { steps: [], at: s.clock.now() }), size };
        if (why === null) delete r.plan.raisedBecause;
        else r.plan.raisedBecause = why as NonNullable<typeof r.plan.raisedBecause>;
      });
      tellPlan(s, id);
    }
    const plan = s.conversations.get(id)?.plan;
    return !plan || !planCovers(plan, size);
  };

  /** The plans whose steps name one of these: a step's state follows its conversation. */
  const moved = (ids: readonly string[]): void => {
    const changed = new Set(ids);
    const follow = (lead: string): void => {
      const steps = s.conversations.get(lead)?.plan?.steps ?? [];
      if (!steps.some((step) => changed.has(doerOf(step) ?? ''))) return;
      reopenBusySteps(s, lead);
      tellPlan(s, lead);
    };
    for (const { id } of s.conversations.loaded()) follow(id);
    // A lead left on the disk still has to hear that a step it marked done is at work again.
    for (const id of changed) {
      const lead = s.conversations.get(id)?.startedBy;
      if (lead !== undefined && !s.conversations.get(lead)) void s.conversations.open(lead).then(() => follow(lead), () => {});
    }
  };
  /** The person wrote right after a done conclusion: the result was not accepted as it stood. */
  const countCorrection = (id: string): void => {
    const c = s.conversations.get(id);
    const [closed, question, reply] = c?.messages.slice(-3) ?? [];
    if (c?.area !== 'project' || c.projectId === undefined || !closed || !question || !reply) return;
    if (closed.role !== 'assistant' || !closed.wrapUp?.done || question.role !== 'user' || question.wake || reply.role !== 'assistant') return;
    const work = note(s.dataDir, c.projectId, question.at, 'corrected', 0)
      .catch(() => s.log('a correction was not counted'))
      .finally(() => counting.delete(work));
    counting.add(work);
  };
  s.news.on('running', ({ moved: ids }) => moved(ids));
  s.news.on('turnStarted', ({ conversation }) => countCorrection(conversation));
  s.news.on('gone', ({ conversation }) => {
    counts.gone(conversation);
    closing.gone(conversation);
    tasks.gone(conversation);
  });

  const port: PlansMore = {
    shown: (id) => shownPlan(s, id),
    economy(id) {
      const on = (one: string | undefined): boolean => one !== undefined && s.conversations.get(one)?.estimate?.economy === true;
      // A conversation an agent started follows the job of the one that started it.
      return on(id) || on(s.conversations.get(id)?.startedBy);
    },
    spend,
    moved,
    holds,
    followUps: (id) => tasks.now(id),
    pictures(id, change) {
      if (!s.conversations.get(id)?.plan?.parts?.length) return;
      s.conversations.edit(id, 'plans', (c) => {
        for (const part of c.plan?.parts ?? []) part.pictures = change(part.pictures ?? [], part.id);
      });
    },
    whyNotConcluded: (id, box) => whyNotConcluded(s, id, box),
    partUnderWay(id) {
      const active = s.conversations.get(id)?.plan?.parts?.filter((p) => !p.removed && (p.state === 'now' || p.state === 'redo')) ?? [];
      const part = active.length === 1 ? active[0] : undefined;
      return part ? { id: part.id, epoch: counts.of(id, part.id) } : null;
    },
    tried(id, { id: part, epoch }, failed) {
      if (counts.of(id, part) !== epoch) return;
      const found = s.conversations.get(id)?.plan?.parts?.find((p) => p.id === part);
      if (!found || !tried({ ...found }, failed)) return;
      s.conversations.edit(id, 'plans', (c) => {
        const now = c.plan?.parts?.find((p) => p.id === part);
        if (now) tried(now, failed);
      });
      tellPlan(s, id);
    },
    refusedDone: (id) => closing.refused(id),
    conclude: (turn, input) => closing.closed(turn, { ok: true, value: input }),
    closed: (turn, payload) => closing.closed(turn, payload),
    followUp: (id, file, dismiss) => tasks.act(id, file, dismiss),
  };

  /** What a call answers, or its refusal in words the agent reads. */
  const answered =
    (work: (turn: TurnRef, input: unknown) => string | Promise<string>): CallAnswerer =>
    async (turn, call, answer) => {
      let said: string;
      try {
        said = await work(turn, call.input);
      } catch (e) {
        const why = wordsOf(e);
        if (why === null) throw e;
        return answer(false, why);
      }
      answer(true, said);
    };
  const say = (turn: TurnRef, input: unknown): string => {
    const now = status(input);
    if (!s.turns.stands(turn)) throw new Refused('No reply is under way.');
    s.conversations.message(turn.conversation, turn.reply, (m) => {
      m.now = now;
      m.nowAt = s.clock.now();
    });
    s.turns.show(turn.conversation, turn.reply, true);
    s.news.say('work', { conversation: turn.conversation });
    return 'The person sees it.';
  };
  return {
    port,
    tools: {
      [PLAN_TOOL]: answered((turn, input) => writePlan(s, turn, input, counts)),
      [STATUS_TOOL]: answered(say),
      [WRAP_UP_TOOL]: answered((turn, input) => closing.call(turn, input)),
    },
    stop: async () => {
      await closing.settled();
      await Promise.all(counting);
    },
  };
}) satisfies ModuleFactory<'plans'>;
