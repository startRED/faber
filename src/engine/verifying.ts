// The project's checks of one conversation: what a run of them needs, the agent's `verify` and `map` tools, and the tries each
// one counts on the plan's part under way. Faber's own run at the end of a turn is in checks/gate.ts.
//
// The checks run code the agent may have written, so only a conversation in full access, where the agent already runs commands
// without asking, may start them.
import { TOOL } from '../core/nudge.ts';
import type { CallAnswerer, Plans, Services } from '../contract/ports.ts';
import type { Permissions } from '../contract/driver.ts';
import type { TurnRef } from '../contract/state.ts';
import { proving } from '../projects/project/checks.ts';
import { BAD_LEVEL, changed, levelOf, ok, readLocal, type Request, text, type Verifier } from '../projects/verify.ts';
import { nothing } from '../projects/verify/outcome.ts';
import type { Area, Message, PlanPart, VerifyChecks } from '../shared/model.ts';
import type { VerifyLevel, VerifyOutcome, VerifyVerdict } from '../shared/projects.ts';
import { Fail } from '../shared/failure.ts';

export const STOPPED = 'reason.verify.stopped';
export const NO_CHECKS = 'reason.verify.noChecks';

// contract-request: these on the `Plans` port, whose lane owns the plan's parts and the conclusion.
export interface PlansPlus extends Plans {
  /** The parts under way, each with a mark that changes when its tries start again: a check from before it counts on none. */
  partUnderWay(conversation: string): PartMark | null;
  /** Counts a run on that part (`tried` below), saves and tells `plan` when something changed. */
  tried(conversation: string, part: PartMark, failed: boolean): void;
  /** The done Faber refused on this reply, taken once: what the block said and how many calls the reply had by then. */
  refusedDone(conversation: string): RefusedDone | null;
  /** Weighs a closing block again, as when it came with the reply. */
  conclude(turn: TurnRef, input: unknown): void;
}
export const plansOf = (s: Services): Partial<PlansPlus> => s.plans as Partial<PlansPlus>;
export interface PartMark {
  readonly id: string;
  readonly epoch: number;
}
export interface RefusedDone {
  readonly reply: string;
  readonly tools: number;
  readonly input: unknown;
}

const PASSED: readonly VerifyVerdict[] = ['passed', 'unchanged'];
const FAILED: readonly VerifyVerdict[] = ['failed', 'notFinished'];
const commandsOf = (outcome: VerifyOutcome, verdicts: readonly VerifyVerdict[]): string[] => outcome.checks.filter((c) => verdicts.includes(c.verdict)).map((c) => c.command);
/** The checks of a finished run by how each ended; one left out is in neither list. */
export const verdictsOf = (outcome: VerifyOutcome): VerifyChecks => ({ passed: commandsOf(outcome, PASSED), failed: commandsOf(outcome, FAILED) });

/** What a run says of the part it was for: it failed, it passed, or nothing (stopped, no checks, or a check that did not finish). */
export const countsAs = (outcome: VerifyOutcome): 'failed' | 'passed' | null => {
  if (outcome.reason === STOPPED || outcome.reason === NO_CHECKS) return null;
  if (outcome.checks.some((c) => c.verdict === 'failed')) return 'failed';
  return ok(outcome) && commandsOf(outcome, PASSED).length > 0 ? 'passed' : null;
};
/** One more try for a failure; a pass after one ends the fixing message on the part. Answers whether the part changed. */
export const tried = (part: PlanPart, failed: boolean): boolean => {
  const tries = Math.min((part.tries ?? 0) + Number(failed), 0xffff_ffff);
  const passed = !failed && tries > 0;
  if (tries === (part.tries ?? 0) && passed === (part.tries_passed ?? false)) return false;
  if (tries > 0) part.tries = tries;
  if (passed) part.tries_passed = true;
  else delete part.tries_passed;
  return true;
};

/** Faber's own check did not finish: the reply says it is not verified, never a plain done. */
export const unverified = (m: Message): void => {
  delete m.checks;
  if (m.wrapUp) needsYou(m, {});
};
export const needsYou = (m: Message, more: { failed?: boolean }): void => {
  if (m.wrapUp) m.wrapUp = { ...m.wrapUp, done: false, outcome: 'needsYou', proof: { confirmed: 0, total: 0, ...m.wrapUp.proof, ...more, labelled: true } };
};

/** What a run needs, read before it starts. */
export interface Prepared {
  readonly folder: string;
  readonly level: VerifyLevel;
  readonly request: Omit<Request, 'changed'>;
  readonly base: string | undefined;
}
/** A run from the moment it is asked for: a stop that comes while the project is still being read counts too. */
export interface Job {
  readonly stop: AbortSignal;
  over(): void;
}
export interface Verifying {
  /** Whether the agent of such a conversation may start the project's checks. */
  offers(area: Area, permissions: Permissions): boolean;
  begin(conversation: string): Job;
  /** Throws a `Fail` or a `Refusal` when no check can run there. */
  prepare(conversation: string, level: VerifyLevel): Promise<Prepared>;
  run(conversation: string, prepared: Prepared, job: Job): Promise<VerifyOutcome>;
  /** The checks this conversation started end with their processes. Another's in the same folder go on. */
  stop(conversation: string): void;
  /** Faber closes: every check ends, the agent's own too, and none starts any more. Ends once the processes of all of them
   * are known to be gone, or after `CLOSING`. */
  close(): Promise<void>;
  readonly verifyCall: CallAnswerer;
  readonly mapCall: CallAnswerer;
}

/** How long a Faber that closes waits for the processes of its checks to end. */
const CLOSING = 10_000;
const ONLY_FULL = "Faber's checks run only in full access";
/** `null` for a module that cannot answer yet: nothing is lost but a count on the plan. */
export const orNull = <T>(ask: () => T): T | null => {
  try {
    return ask();
  } catch (e) {
    if (e instanceof Fail && e.key === 'error.host.notPorted') return null;
    throw e;
  }
};
/** Why no check can run there, in words the agent reads. */
export class Refusal extends Error {}
const wordsOf = (e: unknown): string | null => (e instanceof Fail ? e.key : e instanceof Refusal ? e.message : null);

export const verifying = (s: Services, verifier: Verifier | null): Verifying => {
  const jobs = new Map<string, Set<AbortController>>();
  /** Set once Faber closes: called when the last job is over. */
  let closing: (() => void) | undefined;
  const offers: Verifying['offers'] = (area, permissions) => area === 'project' && permissions === 'dontAsk' && verifier !== null;
  const begin: Verifying['begin'] = (conversation) => {
    const stop = new AbortController();
    if (closing) stop.abort();
    const mine = jobs.get(conversation) ?? new Set();
    jobs.set(conversation, mine.add(stop));
    const release = s.conversations.hold(conversation);
    return {
      stop: stop.signal,
      over() {
        if (!mine.delete(stop)) return;
        if (mine.size === 0 && jobs.get(conversation) === mine) jobs.delete(conversation);
        release();
        if (jobs.size === 0) closing?.();
      },
    };
  };
  const prepare: Verifying['prepare'] = async (conversation, level) => {
    if (orNull(() => s.changes.blocked(conversation))) throw new Fail('error.rewind.busy');
    const c = s.conversations.get(conversation);
    if (!c) throw new Refusal('the conversation is gone');
    const project = c.projectId === undefined ? undefined : s.projects.get(c.projectId);
    if (!project) throw new Refusal('this conversation has no project');
    const folder = await s.conversations.folder(conversation).catch(() => {
      throw new Refusal("the conversation's folder cannot be used");
    });
    // The project's own checks: those declared in this folder, and those the person confirmed.
    const [{ commands, setup }, local] = await Promise.all([proving(project, folder), readLocal(project.path)]);
    return { folder, level, base: c.copy?.base, request: { folder, level, commands, setup, local, project: project.path } };
  };
  const run: Verifying['run'] = async (conversation, { folder, level, request, base }, { stop }) => {
    if (!verifier || stop.aborted) return nothing(level, STOPPED);
    const ask = async (): Promise<Request['changed']> => (s.git.missing() ? undefined : changed(s.git, folder, base));
    const end = (): void => void verifier.stop(folder, conversation);
    stop.addEventListener('abort', end, { once: true });
    try {
      // The run counts from here: a stop while git is still asked what changed ends it before any check starts.
      return await verifier.start({ folder, owner: conversation, level, request: async () => ({ ...request, changed: await ask(), again: ask }) });
    } finally {
      stop.removeEventListener('abort', end);
    }
  };

  /** The session that asked, while it is still the conversation's own. */
  const asking = ({ conversation, sid }: TurnRef) => {
    const live = s.sessions.live(conversation);
    return live?.sid === sid ? live : undefined;
  };
  const count = (conversation: string, part: PartMark | null, outcome: VerifyOutcome): void => {
    const said = countsAs(outcome);
    if (part && said) orNull(() => plansOf(s).tried?.(conversation, part, said === 'failed'));
  };
  const verifyCall: CallAnswerer = async (turn, call, answer) => {
    const { conversation } = turn;
    const live = asking(turn);
    if (!live) return;
    const refuse = (why: string): void => answer(false, `No check ran: ${why}.`);
    const level = levelOf(call.input);
    if (!level) return refuse(BAD_LEVEL);
    if (s.switches.off('checks') || !offers(s.conversations.get(conversation)?.area ?? 'chat', live.permissions)) return refuse(ONLY_FULL);
    // The part the call started on: the plan may move on while the checks run.
    const part = orNull(() => plansOf(s).partUnderWay?.(conversation)) ?? null;
    const job = begin(conversation);
    try {
      const outcome = await run(conversation, await prepare(conversation, level), job);
      count(conversation, part, outcome);
      if ((outcome.checks.length > 0 || ok(outcome)) && asking(turn)) {
        s.conversations.tool(conversation, call.id, (tool) => {
          if (tool.name === TOOL) tool.verify_checks = verdictsOf(outcome);
        });
      }
      // A session that was stopped or replaced meanwhile no longer hears it.
      if (asking(turn)) answer(ok(outcome), text(outcome));
    } catch (e) {
      const why = wordsOf(e);
      if (why === null) throw e;
      refuse(why);
    } finally {
      job.over();
      orNull(() => s.changes.seal(conversation));
    }
  };
  /** The project's map is offered where the checks are. */
  const mapCall: CallAnswerer = async (turn, call, answer) => {
    const live = asking(turn);
    const c = s.conversations.get(turn.conversation);
    if (!live || !c) return;
    if (!offers(c.area, live.permissions)) return answer(false, "Faber's project map is offered only in full access.");
    const folder = await s.conversations.folder(c.id).catch(() => null);
    if (folder === null) return answer(false, "The conversation's folder cannot be read.");
    const said = await s.workers.run('projectMap', folder, call.input).catch((): [boolean, string] => [false, 'Faber could not read the folder.']);
    if (asking(turn)) answer(...said);
  };

  return {
    offers, begin, prepare, run, verifyCall, mapCall,
    stop: (conversation) => jobs.get(conversation)?.forEach((job) => job.abort()),
    async close() {
      const over = Promise.withResolvers<void>();
      closing = over.resolve;
      jobs.forEach((mine) => mine.forEach((job) => job.abort()));
      if (jobs.size === 0) return;
      const cancel = s.clock.after(CLOSING, over.resolve);
      await over.promise;
      cancel();
    },
  };
};
