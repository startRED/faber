// A project's agent starts another conversation: whether it may, on which AI, and its brief as the first message. The new one
// never has more access than the one that starts it, and it counts as nobody's own choice of an AI: billing and quota stop it
// as they stop a helper. Everything that refuses is asked in the same breath as the conversation is made.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { ownAccess } from '../../core/model.ts';
import { message } from '../../core/project_guard.ts';
import { PROFILES } from '../../core/route.ts';
import { pinned } from '../../core/router.ts';
import { validateSkillNames } from '../../drivers/helper.ts';
import { refuse } from '../../drivers/progress/common.ts';
import { canStart } from '../../drivers/progress.ts';
import { type Ai, askedOf, failed, MAX_OPEN, MAX_RUNNING, prompt, type Work } from '../../drivers/sibling.ts';
import { isBlank } from '../../lib/text.ts';
import type { Choice, Effort, Vendor } from '../../shared/model.ts';
import type { ApprovalsPlus } from '../approvals.ts';
import { narrowDelegatedSkills } from '../kits.ts';
import { batchHolds, batchOf, type Ground, groundOf } from '../plans/batch.ts';
import { editWorkerStep, freeDeadWorkers, liveState, tellPlan, waitsForCommand } from '../plans/members.ts';
import { childKind, comingIn, projectLimits } from '../project_guard.ts';
import { available } from '../turns/pick.ts';
import { allowed, onlyHelpers, withMoney } from './rules.ts';

export interface NewConversation {
  readonly title: string;
  readonly brief: string;
  readonly ai: Ai;
  /** Of the AI named, or of the starter's own; with `auto` its AI is found from it. */
  readonly model: string | null;
  /** `low`, `medium` or `high`; with `auto` and no model it says how hard the work is. */
  readonly effort: string | null;
  readonly work: Work | null;
  readonly keepGoing: boolean;
  readonly step: string | null;
  readonly skills: readonly string[];
}
// contract-request: `Waits.keepOn(conversation)`: "Keep going" turned on by the agent that starts it, with the chip's own rules.
type KeepOn = { keepOn?(conversation: string): Promise<void> };

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high'];
const effortOf = (name: string): Effort => EFFORTS.find((one) => one === name) ?? refuse('effort must be low, medium or high');
const AUTO: Choice = { vendor: 'auto' };

export const starting = (s: Services) => {
  /** Conversations whose first turn is being made: whoever asked for them hears how that goes, not a report. */
  const launching = new Set<string>();
  const coming = comingIn(s);
  const limits = projectLimits(s);
  const defaultModel = (vendor: Vendor): string | undefined => available(s, { vendor, model: null, effort: 'medium', reason: '', pace: null }).model ?? undefined;

  /** The models of this AI that an agent may name. Only the person puts work on the model of this PC. */
  const modelsOf = (vendor: Vendor): readonly string[] => {
    if (vendor === 'local') return [];
    return vendor === 'codex' ? s.routing.codexModels().map((m) => m.id) : [...new Set(PROFILES.filter((p) => p.vendor === vendor).map((p) => p.model))];
  };
  const runs = (vendor: Vendor, model: string): boolean => modelsOf(vendor).includes(vendor === 'codex' ? model : pinned(vendor, model));

  interface Chosen {
    readonly choice: Choice;
    readonly work: Work | null;
    /** What answers for its quota; none while Auto has still to pick. */
    readonly on: { readonly vendor: Vendor; readonly model: string | undefined } | null;
  }
  /** Which AI runs it. An AI named here is for this conversation alone, never for the one that asks. */
  const choose = (parent: Read, { ai, model, effort: asked, work: stated }: NewConversation): Chosen => {
    let effort = asked;
    let work = stated;
    const live = s.sessions.live(parent.id);
    let choice: Choice;
    if (ai === 'auto') choice = AUTO;
    else if (ai === 'same') choice = parent.choice ?? refuse('this conversation has no model chosen');
    else choice = s.routing.vendors().includes(ai.named) ? { vendor: ai.named, effort: 'medium' } : refuse('that AI is not connected on this computer; choose another, or leave ai out');
    // The person may have picked the model on this PC while another AI still answers: that choice is for this conversation alone.
    if (choice.vendor === 'local') choice = AUTO;
    if (ai === 'same' && choice.vendor === 'auto' && (model !== null || effort !== null)) {
      const vendor = live?.vendor ?? refuse('the current AI is not known yet');
      // A model the lead's own AI does not run names its AI below.
      if (model === null || runs(vendor, model)) choice = { ...choice, vendor };
    }
    // Auto never refuses a model or an effort: a model names its AI, and an effort alone says how hard the work is.
    if (choice.vendor === 'auto' && model !== null) {
      choice = { ...choice, vendor: s.routing.vendors().find((v) => runs(v, model)) ?? refuse('unknown model; choose a model of a connected AI') };
    } else if (choice.vendor === 'auto' && effort !== null) {
      const difficulty = ({ low: 'easy', medium: 'medium', high: 'hard' } as const)[effortOf(effort) as 'low' | 'medium' | 'high'];
      work ??= { kind: 'code', difficulty, scope: 'tight' };
      effort = null;
    }
    const named = typeof ai === 'object' ? ai.named : undefined;
    // With the work stated, a named AI runs the table's row for it, not its everyday model.
    if (named !== undefined && work && model === null && effort === null) {
      const picked = s.routing.pickFor(askedOf(work), { only: named, project: true });
      if (picked) choice = { vendor: choice.vendor, ...(picked.model === null ? {} : { model: picked.model }), effort: picked.effort };
    }
    const selected = model ?? (named === undefined ? undefined : choice.model);
    if (model !== null) {
      if (!runs(choice.vendor as Vendor, model)) refuse('unknown model; choose a model available for this AI');
      choice = { ...choice, model };
    }
    if (effort !== null) choice = { ...choice, effort: effortOf(effort) };
    return { choice, work, on: answering(ai, choice, live, selected) };
  };
  const answering = (ai: Ai, { vendor }: Choice, live: { readonly vendor: Vendor; readonly model?: string } | undefined, selected: string | undefined): Chosen['on'] => {
    const held = ai === 'same' ? live?.vendor : undefined;
    // The AI that really runs it answers for its quota: one named under Auto, or by an Auto lead, chose its own.
    const on = vendor === 'auto' ? held : vendor;
    if (on === undefined) return null;
    if (selected !== undefined) return { vendor: on, model: pinned(on, selected) };
    return { vendor: on, model: held === on ? live?.model : defaultModel(on) };
  };

  /**
   * The cap is on what agents start: a conversation counts from the call on, its copy still being made, routing and waiting for
   * quota included. One waiting for the person frees a working place and stays open.
   */
  const room = (project: string): void => {
    let [working, open] = [0, 0];
    for (const c of s.conversations.loaded()) {
      if (c.startedBy === undefined || c.projectId !== project) continue;
      if (!s.turns.current(c.id) && !waitsForCommand(s, c) && !c.queued?.length && c.messages.length > 0 && c.messages.at(-1)?.status !== 'streaming') continue;
      open += 1;
      if (liveState(s, c) !== 'waiting') working += 1;
    }
    if (working >= MAX_RUNNING) refuse('three conversations started by agents are already working in this project; wait for one to finish');
    if (open >= MAX_OPEN) {
      refuse(
        'five conversations started by agents are already open in this project, and some wait for the person to answer them; ' +
          'tell the person once with the faber-wrap-up block, then wait for an answer or for one to finish',
      );
    }
  };
  /** A step starts only when it is ready and shares no file with one that runs; a piece of a batch only when its turn came. */
  const mayTakeStep = ({ plan }: Read, step: string | null): void => {
    if (step === null) return;
    const why = canStart(plan ?? refuse('there is no plan: send the plan with its steps first'), step);
    if (why !== undefined) refuse(why);
  };
  const mayJoinBatch = (parent: Read, step: string | null, ground: Ground): void => {
    const batch = parent.plan && batchOf(s, parent.id, parent.plan, ground);
    if (!parent.plan || !batch) return;
    const why = batchHolds(s, parent.id, parent.plan, step ?? refuse('name a plan step when starting a conversation alongside a batch'), batch);
    if (why !== null) refuse(why);
  };

  /** Makes it, linked to the one that starts it. Nothing here waits, so two calls never take the same place or step. */
  const make = (by: string, asked: NewConversation, skills: readonly string[], ground: Ground, approved: boolean): { readonly id: string; readonly project: string; readonly choice: Choice } => {
    if (!approved) onlyHelpers(s, by);
    withMoney(s, by);
    freeDeadWorkers(s, by);
    const parent = s.conversations.get(by) ?? refuse('the conversation is gone');
    if (parent.area !== 'project' || parent.startedBy !== undefined) refuse("only a project's own agent can start conversations");
    if (s.plans.economy(by)) refuse('the job has passed its estimate by half, so no new conversation starts; keep to the plan');
    mayTakeStep(parent, asked.step);
    const project = parent.projectId ?? refuse('this conversation has no project');
    const full = limits.admit(project, childKind(approved));
    if (full) refuse(message(full));
    mayJoinBatch(parent, asked.step, ground);
    const { choice, work, on } = choose(parent, asked);
    room(project);
    if (on) allowed(s, on.vendor, on.model);
    const delegated = narrowDelegatedSkills(parent.delegatedSkills ?? [], skills.length === 0 ? undefined : skills);
    if (delegated?.length === 0) refuse("requested skills are outside this conversation's delegated skills");
    const { id } = s.conversations.create({
      area: 'project',
      projectId: project,
      title: asked.title,
      startedBy: by,
      // A level of its own carries over, so a later default never reaches the child alone.
      ...(parent.access === undefined ? {} : { access: ownAccess(s.approvals.mode(by)) }),
      ...(delegated === undefined ? {} : { delegatedSkills: [...delegated] }),
      ...(parent.goalFix === undefined ? {} : { goalFix: parent.goalFix }),
    });
    if (work && choice.vendor === 'auto') s.routing.given(id, askedOf(work));
    // Linked before the first message, so the copy it waits for starts from the leader's latest work.
    if (asked.step !== null) {
      s.conversations.edit(by, 'plans', (c) => {
        const step = c.plan?.steps.find((one) => one.id === asked.step);
        if (step) Object.assign(step, { state: 'active', worker: { conversation: id } });
      });
      tellPlan(s, by);
    }
    return { id, project, choice };
  };

  /** Resolves once the message is on the disk and nothing refused its turn at once: what is left is the copy it works in. */
  const underWay = (id: string): { readonly now: Promise<void>; readonly cancel: () => void } => {
    let cancel = (): void => {};
    const now = new Promise<void>((resolve) => {
      cancel = s.news.on('listed', ({ conversation }) => {
        if (conversation === id && s.conversations.get(id)?.messages.length) setImmediate(resolve);
      });
    });
    return { now, cancel };
  };
  /**
   * Sends the brief as its first message. contract-request: `turns` (and routing/paid.ts `byHand`) must not take that message for
   * the person's own when `startedBy` is set: billing stops it as it stops a helper.
   */
  const launch = async ({ id, project, choice }: ReturnType<typeof make>, { title, brief }: NewConversation): Promise<void> => {
    launching.add(id);
    coming.add(id);
    const early = underWay(id);
    try {
      const sent = s.turns.send({ conversationId: id, area: 'project', projectId: project, text: prompt(title, brief), images: [], files: [], choice });
      // A copy of the project may take a while: what fails from there on is told as the end of its turn.
      await (s.projects.get(project)?.separateCopies ? Promise.race([sent, early.now]) : sent);
      sent.catch(() => {});
    } finally {
      early.cancel();
      launching.delete(id);
      coming.delete(id);
    }
  };

  /** Answers the new conversation's id. */
  const start = async (by: string, asked: NewConversation, approved: boolean): Promise<string> => {
    const skills = validateSkillNames(asked.skills);
    await s.conversations.open(by);
    const ground = await groundOf(s, by);
    const made = make(by, asked, skills, ground, approved);
    const { id } = made;
    try {
      await launch(made, asked);
    } catch {
      // Its step is free to start again, whatever becomes of the conversation.
      freeStep(by, id);
      // Saved with its first message before it failed: it stays, with the error in its reply.
      if (s.conversations.get(id)?.messages.length) return refuse(failed(asked.title, id));
      await s.conversations.remove(id).catch(() => s.log('a conversation that did not start was not removed'));
      return refuse('the conversation could not start');
    }
    // Turned on while its first turn runs, it acts when that turn ends.
    if (asked.keepGoing) await (s.waits as KeepOn).keepOn?.(id).catch(() => s.log('Keep going was not turned on for a new conversation'));
    return id;
  };
  const freeStep = (lead: string, child: string): boolean =>
    editWorkerStep(s, lead, child, (step) => {
      step.state = 'pending';
      delete step.worker;
    });

  /** A model that does not exist is refused with those that do, before anything is asked of the person. */
  const known = (by: string, { ai, model }: NewConversation): void => {
    if (model === null || ai === 'auto') return;
    const vendor = ai === 'same' ? s.conversations.get(by)?.choice?.vendor : ai.named;
    if (vendor === undefined || vendor === 'auto') return;
    const valid = modelsOf(vendor);
    if (!valid.includes(pinned(vendor, model))) refuse(`unknown model; valid models are: ${valid.join(', ')}`);
  };
  return {
    launching: (id: string): boolean => launching.has(id),
    freeStep,
    /** Starts it, or asks the person first in a project that wants to be asked. Answers the id; a refusal is thrown. */
    async asked(by: string, wanted: NewConversation): Promise<string> {
      if (isBlank(wanted.title) || isBlank(wanted.brief)) refuse('start needs a title and a brief');
      const c = await s.conversations.open(by);
      onlyHelpers(s, by);
      known(by, wanted);
      const first = c.projectId !== undefined && s.projects.get(c.projectId)?.limits?.proposeBeforeStart === true;
      if (!first || c.startedBy !== undefined) return start(by, wanted, false);
      const { title, brief } = wanted;
      return refuse((s.approvals as ApprovalsPlus).proposals.propose(by, { title, brief, start: async () => `Started the approved conversation: ${await start(by, wanted, true)}.` }));
    },
  };
};
export type Starting = ReturnType<typeof starting>;
