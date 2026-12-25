// The done gate: a project agent that edited code and says done, with no passing check after its last edit, waits while Faber
// runs the project's fast checks. They pass, and done stands; they fail, and the agent gets the failures to fix, at most
// `MAX_ASKS` times, after which the conclusion becomes the person's. Whatever did not run to its end leaves the reply marked as
// not verified, never as done.
//
// One smaller case comes first: a done refused only because a pipe or a `;` hid the exit of the checks it names. Faber runs
// those itself instead of sending the agent back for them.
import { TOOL_OUTPUT_CHARS } from '../../contract/driver.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read, TurnRef } from '../../contract/state.ts';
import { TOOL } from '../../core/nudge.ts';
import { hasCheckReceiptAfterLastEdit, hasPassingVerifyAfterLastEdit, hasSourceEdits, MAX_ASKS, OWN_RUN, REFUSED, refusals, rerun } from '../../core/proof.ts';
import { copyFolder } from '../../core/model.ts';
import { wrapUp } from '../../drivers/progress.ts';
import { takeChars, trimEnd } from '../../lib/text.ts';
import { commandTokens } from '../../projects/project/checks.ts';
import { ok, text } from '../../projects/verify.ts';
import { notOfTheWork } from '../../projects/verify/outcome.ts';
import { Fail } from '../../shared/failure.ts';
import type { Conversation, FailedCheck, Message, QueuedTurn, ToolUse } from '../../shared/model.ts';
import type { VerifyLevel, VerifyOutcome } from '../../shared/projects.ts';
import { type Job, needsYou, NO_CHECKS, orNull, plansOf, type Prepared, Refusal, type RefusedDone, STOPPED, unverified, type Verifying, verdictsOf } from '../verifying.ts';

const HALT = 'reason.keepGoing.checks';
/** The short failures of one check shown under the reply. */
const SHOWN = 6;

const failuresOf = (outcome: VerifyOutcome): FailedCheck[] =>
  outcome.checks
    .filter((c) => c.verdict === 'failed' || c.verdict === 'notFinished')
    .map(({ command, summary, failures = [] }) => ({ command, lines: [...(summary ? [summary] : []), ...failures.slice(0, SHOWN).map((f) => trimEnd(f))] }));
/** What the agent is asked to fix; not a check that cannot start here, or whose files never stood still. */
const repairText = (outcome: VerifyOutcome): string =>
  `${REFUSED}: Faber ran the project's checks and they failed.\n\n${text(outcome)}\n\nFix these failures, re-run the checks until they exit 0, then conclude again with the <|faber-wrap-up|> JSON block. After ${MAX_ASKS} failed attempts, Faber stops the task as needs_you (never done).`;
/** A message of the person's, or a report, that goes out by itself once the turn is over. */
const goesOut = (q: QueuedTurn): boolean => !q.held && (q.wake?.waitRestart === undefined || q.wake.waitRestart === 'resumed');
const proofOf = (m: Message, more: { noCheck: true }): void => {
  if (m.wrapUp) m.wrapUp = { ...m.wrapUp, proof: { confirmed: 0, total: 0, ...m.wrapUp.proof, ...more } };
};

export interface Gate {
  /** The checks started for the end of this turn: `turns.checked` is called when they are over. */
  holdsEnd(turn: TurnRef): boolean;
  /** Faber's own checks hold the end of this conversation's turn. */
  holds(conversation: string): boolean;
  /** Faber closes: a done still waiting for its checks is marked as not verified now, before the last save.
   * The caller ends the checks and waits for them. */
  close(): void;
}

export const doneGate = (s: Services, v: Verifying): Gate => {
  const holding = new Map<string, TurnRef>();
  let closed = false;
  const get = (id: string): Read | undefined => s.conversations.get(id);
  const change = ({ conversation, reply }: TurnRef, make: (m: Message) => void): void => {
    // What was marked when Faber closed is the last word: the record may be saved already.
    if (!closed) s.conversations.message(conversation, reply, make);
  };
  const show = ({ conversation, reply }: TurnRef): void => {
    s.turns.show(conversation, reply, true);
    s.news.say('work', { conversation });
  };

  /** The folder, when Faber may run checks by itself on the reply that just ended; null when it may not. */
  const mayRun = ({ conversation, reply }: TurnRef): string | null => {
    const c = get(conversation);
    if (!c || s.switches.off('checks') || !s.switches.automatic('checks') || orNull(() => s.waits.waitingCommand(conversation))) return null;
    if (c.stopped || c.archivedAt !== undefined || c.waitingOn || c.compacting || c.sendAfterStop !== undefined) return null;
    const live = s.sessions.live(conversation);
    if (!v.offers(c.area, live?.permissions ?? s.approvals.mode(conversation))) return null;
    const last = c.messages.at(-1);
    if (last?.id !== reply || last.role !== 'assistant' || last.status !== 'done') return null;
    return live?.folder ?? (c.copy ? copyFolder(c.copy) : (s.projects.get(c.projectId ?? '')?.path ?? ''));
  };
  /** Whether the reply the checks were for is still the end of the conversation, with nothing started since. */
  const closesStill = ({ conversation, reply }: TurnRef): boolean => {
    const c = get(conversation);
    const last = c?.messages.at(-1);
    return c !== undefined && !c.stopped && c.archivedAt === undefined && !s.turns.current(conversation) && last?.id === reply && last.role === 'assistant';
  };
  const unproven = (turn: TurnRef, root: string): boolean => {
    const c = get(turn.conversation) as Conversation;
    return (c.messages.at(-1)?.wrapUp?.done ?? false) && hasSourceEdits(c, root) && !hasPassingVerifyAfterLastEdit(c, root);
  };

  // contract-request: `Waits.roomRefusal(conversation)`, which src/engine/waits.ts already has inside.
  const noRoom = (c: Read): boolean => {
    const chosen = c.choice?.vendor;
    if (chosen === 'local') return false;
    const whys = s.routing.vendors().map((vendor) => s.waits.whyNoRoom(vendor));
    return !whys.some((why) => why === null || why === 'reason.keepGoing.account' || (why === 'reason.keepGoing.quota' && c.keepGoing));
  };
  /** Done does not stand: the reply waits for the person, and "Keep going" ends with why. */
  const halt = ({ conversation, reply }: TurnRef): void => {
    if (get(conversation)?.keepGoing) s.waits.halt(conversation, reply, HALT);
  };
  /** Nothing proved the done: it waits for the person, said to be not verified. */
  const doubt = (turn: TurnRef): void => {
    change(turn, unverified);
    halt(turn);
  };
  /** Sends the agent back with what failed. False when it could not: done is then the person's. */
  const repair = async (turn: TurnRef, outcome: VerifyOutcome, passed: number, failed: FailedCheck[]): Promise<boolean> => {
    const { conversation } = turn;
    const c = get(conversation);
    if (!c || refusals(c as Conversation) >= MAX_ASKS || c.queued?.some(goesOut) || noRoom(c)) return false;
    const words = repairText(outcome);
    const box = c.messages.at(-1)?.wrapUp;
    change(turn, (m) => {
      m.proofAsks = (m.proofAsks ?? 0) + 1;
      m.checks = { state: 'failed', passed, failed };
      m.conclusionError = words;
      delete m.wrapUp;
    });
    // "Keep going" reads the refusal on the reply and sends it itself: a message from here too would be a second turn.
    if (c.keepGoing) return true;
    try {
      await s.turns.sendByItself(conversation, words, { why: 'wake.checksFixing', checks: failed.map((f) => f.command) });
      return true;
    } catch (e) {
      s.log(`failed checks were not sent back: ${e instanceof Fail ? e.key : 'unknown'}`);
      if (box) change(turn, (m) => void (m.wrapUp = box));
      return false;
    }
  };
  const weigh = async (turn: TurnRef, outcome: VerifyOutcome): Promise<void> => {
    if (!closesStill(turn)) return change(turn, unverified);
    if (outcome.reason === STOPPED) return doubt(turn);
    if (outcome.reason === NO_CHECKS) {
      return change(turn, (m) => {
        delete m.checks;
        proofOf(m, { noCheck: true });
      });
    }
    const passed = verdictsOf(outcome).passed.length;
    if (ok(outcome)) return passed === 0 ? doubt(turn) : change(turn, (m) => void (m.checks = { state: 'passed', passed, failed: [] }));
    // What no work can fix stays out of what goes back to the agent: it would be sent to fix the same thing at every task.
    const ran = { ...outcome, checks: outcome.checks.filter((c) => !notOfTheWork(c)) };
    const broken = !ok(ran);
    if (broken && (await repair(turn, ran, passed, failuresOf(ran)))) return;
    change(turn, (m) => {
      m.checks = { state: 'needsYou', passed, failed: failuresOf(outcome) };
      needsYou(m, broken ? { failed: true } : {});
    });
    halt(turn);
  };

  const prepared = async ({ conversation }: TurnRef, level: VerifyLevel): Promise<Prepared | null> => {
    try {
      return await v.prepare(conversation, level);
    } catch (e) {
      if (e instanceof Fail || e instanceof Refusal) return null;
      throw e;
    }
  };
  const underWay = (turn: TurnRef): void => change(turn, (m) => void (m.checks = { state: 'running', passed: 0, failed: [] }));
  const run = (turn: TurnRef, ready: Prepared, job: Job): Promise<VerifyOutcome> => {
    underWay(turn);
    show(turn);
    return v.run(turn.conversation, ready, job);
  };
  const ownChecks = async (turn: TurnRef, root: string, job: Job): Promise<void> => {
    const ready = await prepared(turn, 'fast');
    if (job.stop.aborted) return change(turn, unverified);
    if (!ready) return doubt(turn);
    if (ready.request.commands.length > 0) {
      const outcome = await run(turn, ready, job);
      if (!ok(outcome) || verdictsOf(outcome).passed.length > 0) return weigh(turn, outcome);
      // Fast found nothing to check: no check reads what changed, or the work is already in the base. Every check runs.
      return weigh(turn, await run(turn, { ...ready, level: 'full', request: { ...ready.request, level: 'full' } }, job));
    }
    // Nothing to run, and the agent ran no check either: the conclusion says so.
    const checked = hasCheckReceiptAfterLastEdit(get(turn.conversation) as Conversation, root);
    change(turn, (m) => {
      delete m.checks;
      if (!checked) proofOf(m, { noCheck: true });
    });
  };

  /** The checks a refused done names, when Faber can run them itself and nothing came after the block. */
  const named = (turn: TurnRef, root: string): { commands: string[]; done: RefusedDone } | null => {
    const done = orNull(() => plansOf(s).refusedDone?.(turn.conversation)) ?? null;
    const c = get(turn.conversation) as Conversation;
    if (done?.reply !== turn.reply || (c.messages.at(-1)?.tools?.length ?? 0) !== done.tools) return null;
    let summary;
    try {
      ({ summary } = wrapUp(done.input));
    } catch {
      return null;
    }
    const commands = summary ? rerun(c, summary, root, (line) => commandTokens(line) !== null) : null;
    return commands && { commands, done };
  };
  /** Faber's own run, among the reply's calls: drawn with the work before the closing message, which stays its last words. */
  const ownCall = (m: Message, outcome: VerifyOutcome, started: number): ToolUse => {
    const at = (m.tools ?? []).flatMap((t) => t.at ?? []);
    // Only these commands ran, whatever the level: the report must not read as the project's whole list.
    const report = text(outcome).replace('the full checks of this folder', () => 'the checks this conclusion names');
    return {
      id: `${OWN_RUN}${s.newId()}`,
      name: TOOL,
      input: {},
      ok: ok(outcome),
      output: takeChars(report, TOOL_OUTPUT_CHARS),
      verify_checks: verdictsOf(outcome),
      started,
      ended: s.clock.now(),
      ...(at.length > 0 && { at: Math.max(...at) }),
    };
  };
  /** Weighs the done again with that run in the reply. Refused again, the agent is asked as before, with what failed. */
  const namedChecks = async (turn: TurnRef, { commands, done }: { commands: string[]; done: RefusedDone }, job: Job): Promise<void> => {
    const ready = await prepared(turn, 'full');
    if (!ready) return;
    const started = s.clock.now();
    const outcome = await run(turn, { ...ready, request: { ...ready.request, commands } }, job);
    if (!closesStill(turn)) return change(turn, unverified);
    const ran = outcome.checks.length > 0 && outcome.reason !== STOPPED;
    change(turn, (m) => {
      delete m.checks;
      if (ran) m.tools = [...(m.tools ?? []), ownCall(m, outcome, started)];
    });
    // Only a session still there takes the conclusion again; without one the agent is asked, on the refusal it had.
    if (!ran || !s.sessions.live(turn.conversation)) return;
    // The refusal that asked for this run never reached the agent, so it is not one of its tries.
    change(turn, (m) => void (m.proofAsks = Math.max(0, (m.proofAsks ?? 0) - 1)));
    plansOf(s).conclude?.(turn, done.input);
    orNull(() => plansOf(s).refusedDone?.(turn.conversation));
  };

  const settle = async (turn: TurnRef, root: string, asked: ReturnType<typeof named>, job: Job): Promise<void> => {
    await Promise.resolve();
    try {
      if (asked) await namedChecks(turn, asked, job);
      if (mayRun(turn) !== null && unproven(turn, root)) {
        underWay(turn);
        await ownChecks(turn, root, job);
      } else if (!asked) change(turn, unverified);
    } catch (e) {
      // Faber's own mistake is no proof.
      s.log(`the checks at the end of a turn broke: ${e instanceof Error ? (e.stack ?? e.message) : 'unknown'}`);
      change(turn, unverified);
    } finally {
      job.over();
      holding.delete(turn.conversation);
      if (!closed) s.turns.checked(turn);
    }
  };
  return {
    holds: (conversation) => holding.has(conversation),
    holdsEnd(turn) {
      const root = mayRun(turn);
      if (root === null || get(turn.conversation)?.messages.at(-1)?.checks) return false;
      const asked = named(turn, root);
      if (!asked && !unproven(turn, root)) return false;
      if (closed) {
        // No check starts any more, and what nothing proved is no plain done.
        s.conversations.message(turn.conversation, turn.reply, unverified);
        return false;
      }
      // From here on the record says so: a Faber that ends before the checks did never leaves a plain done behind.
      if (!asked) underWay(turn);
      holding.set(turn.conversation, turn);
      void settle(turn, root, asked, v.begin(turn.conversation));
      return true;
    },
    close() {
      for (const turn of holding.values()) change(turn, (m) => void (m.checks?.state === 'running' && unverified(m)));
      closed = true;
    },
  };
};
