// The closing box: weighed against what the request's own calls show, written with its follow-ups, and answered to the agent.
//
// The box is on the reply at once, because the end of the turn reads it in the same breath. What needs the disk comes after,
// and takes it back when that fails: a conclusion nobody could save is not one.
import type { RefusedDone, Services } from '../../contract/ports.ts';
import type { TurnRef } from '../../contract/state.ts';
import { assess, MAX_ASKS, REFUSED, refusal, refusals, worthShowing } from '../../core/proof.ts';
import { tally } from '../../core/results.ts';
import { type Payload, Refused, wrapUp } from '../../drivers/progress.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { Fail } from '../../shared/failure.ts';
import type { Conversation, Estimate, WrapUp } from '../../shared/model.ts';
import { note } from '../../store/method_log.ts';
import { finishTasks, questionOf, sentTasks, writeTasks } from './follow_ups.ts';
import { tellPlan } from './members.ts';

const NO_REPLY = 'No reply is under way.';
/** The words the agent reads of a refusal; null for a break of Faber's own. */
export const wordsOf = (e: unknown): string | null => (e instanceof Refused ? e.message : e instanceof Fail ? e.key : null);

/**
 * Done only with proof: a done conclusion after edits to source is weighed against the request's own receipts and the plan's
 * checks. Unproven, it is refused up to `MAX_ASKS` times; then Faber no longer takes `done`, and the box says the person is
 * needed. Reads only stored calls. Answers why it is refused, and changes the box otherwise.
 */
export const whyNotConcluded = (s: Services, id: string, box: WrapUp): string | null => {
  const c = s.conversations.get(id) as Conversation | undefined;
  if (!box.done || c?.area !== 'project') return null;
  if (!box.summary) return c.plan?.contract?.batch ? 'A batch needs a done summary with proof for its combined work.' : null;
  const weighed = assess(c, box.summary, s.sessions.live(id)?.folder ?? '');
  if (!weighed) return null;
  const { proof, problems, requirements } = weighed;
  if (problems.length > 0) {
    const asks = s.switches.automatic('conclude');
    if (asks && refusals(c) < MAX_ASKS) {
      const reply = c.messages.findLast((m) => m.role === 'assistant');
      if (reply) s.conversations.message(id, reply.id, (m) => void (m.proofAsks = (m.proofAsks ?? 0) + 1));
      return refusal(problems);
    }
    // Left to the person, the conclusion stands and the screen says it is not proven.
    if (asks) {
      box.done = false;
      box.outcome = 'needsYou';
    }
    proof.labelled = true;
  }
  if (box.summary.requirements) box.summary = { ...box.summary, requirements: box.summary.requirements.map((r, i) => (i < requirements.length ? { ...r, confirmed: requirements[i] ?? false } : r)) };
  delete box.proof;
  if (worthShowing(proof)) box.proof = proof;
  return null;
};

export interface Conclusions {
  /** The agent's own call. Throws what it must read; answers where the work stands. */
  call(turn: TurnRef, input: unknown): Promise<string>;
  /** The closing block of a reply, which nobody answers: why it was refused stays on the reply. */
  closed(turn: TurnRef, payload: Payload, signal?: AbortSignal): void | Promise<void>;
  /** The done that was refused last, taken once. */
  refused(id: string): RefusedDone | null;
  gone(id: string): void;
  /** Lines of the project's count still being written. */
  settled(): Promise<void>;
}

export const conclusions = (s: Services): Conclusions => {
  const refusedDones = new Map<string, RefusedDone>();
  const oneByOne = keyedMutex();
  const counting = new Set<Promise<void>>();

  /** One line in the project's own count: a request was closed, or its result was not accepted as it stood. */
  const countClose = (id: string): void => {
    const c = s.conversations.get(id);
    const asked = c?.messages.findLast((m) => m.role === 'user')?.at;
    if (c?.area !== 'project' || c.projectId === undefined || asked === undefined) return;
    const at = s.clock.now();
    const work = note(s.dataDir, c.projectId, at, 'closed', Math.floor(Math.max(0, at - asked) / 1000))
      .catch(() => s.log('a conclusion was not counted'))
      .finally(() => counting.delete(work));
    counting.add(work);
  };

  /** Weighs the box and puts it on the reply now. The answer is what the disk still has to do. */
  const conclude = (turn: TurnRef, input: unknown, signal?: AbortSignal, saved?: () => void): (() => Promise<string>) => {
    const { conversation: id, reply } = turn;
    const box = wrapUp(input) as WrapUp;
    if (!s.turns.stands(turn)) throw new Refused(NO_REPLY);
    const why = whyNotConcluded(s, id, box);
    if (why !== null) throw new Refused(why);
    const tasks = sentTasks(input);
    const question = questionOf(s.conversations.get(id));
    const { done, outcome } = box;
    let before: WrapUp | undefined;
    let estimate: Estimate | undefined;
    s.conversations.message(id, reply, (m) => {
      before = m.wrapUp;
      m.wrapUp = box;
    });
    // The job is over only when the agent says so: its estimate goes, with the economy it asked for. The spend stays.
    if (done) {
      estimate = s.conversations.get(id)?.estimate;
      if (estimate) s.conversations.edit(id, 'plans', (c) => void delete c.estimate);
    }
    const takeBack = (): void => {
      s.conversations.message(id, reply, (m) => {
        // A check may have written on the box meanwhile: it is still this one's.
        if (before) m.wrapUp = before;
        else delete m.wrapUp;
      });
      if (estimate) s.conversations.edit(id, 'plans', (c) => void (c.estimate ??= estimate));
    };
    signal?.addEventListener('abort', takeBack, { once: true });
    const release = s.conversations.hold(id);
    return () =>
      oneByOne.run(id, async () => {
        try {
          signal?.throwIfAborted();
          await writeTasks(s, id, tasks, done === true, question, signal);
          signal?.throwIfAborted();
          // On the disk before any task file goes, which may be on another drive.
          await s.conversations.saved(id);
        } catch (e) {
          if (signal?.aborted) throw e;
          takeBack();
          s.turns.show(id, reply, true);
          throw e;
        } finally {
          signal?.removeEventListener('abort', takeBack);
        }
        signal?.throwIfAborted();
        saved?.();
        let notice = '';
        if (done) {
          countClose(id);
          notice = await finishTasks(s, id, question);
        }
        if (estimate) tellPlan(s, id);
        s.turns.show(id, reply, true);
        return answerOf(id, outcome !== undefined, notice);
      }).finally(release);
  };
  const answerOf = (id: string, concluded: boolean, notice: string): string => {
    const c = s.conversations.get(id);
    if (!c) throw new Refused('The conversation is gone.');
    const { delivered: d, cost } = tally(c as Conversation);
    // Old defect kept as it is: the wide gap in the sentence is Rust's.
    const lead = concluded
      ? `Concluded. Now write your closing message to the person in your own words: what you did, the result, what is not${' '.repeat(22)}done and what you checked. Then end your turn.`
      : 'The person sees the box. End your turn now, without repeating the recap.';
    return (
      `${lead}\n${notice}\nResults: ${d.files} files, ${d.checksPassed}/${d.checksRun} checks passed, ${d.commits} commits, ${d.prs} pull requests, ${d.artifacts} artifacts, ${d.answers} answers; ` +
      `cost: ${cost.unpriced > 0 ? 'at least ' : ''}$${cost.usd} API value, ${cost.inputTokens} input and ${cost.outputTokens} output tokens, ${cost.workMs} ms work (current turn may be incomplete).`
    );
  };

  const wrongWith = (e: unknown): string => {
    const words = wordsOf(e);
    if (words === null) s.log(`a conclusion broke: ${e instanceof Error ? e.stack : 'unknown'}`);
    return words ?? 'Faber could not read the closing block.';
  };
  /** What was wrong with the closing block stays on the reply. Nobody taught a model on this PC the block: a broken one only goes. */
  const reject = ({ conversation: id, reply }: TurnRef, error: string, input?: { readonly value: unknown }): void => {
    s.log('a conclusion was refused');
    const refused = error.startsWith(REFUSED);
    if (s.sessions.live(id)?.vendor === 'local' && !refused) return;
    let tools = 0;
    const there = s.conversations.message(id, reply, (m) => {
      m.conclusionError = error;
      tools = m.tools?.length ?? 0;
    });
    if (there && refused && input) refusedDones.set(id, { reply, tools, input: input.value });
  };

  return {
    call: async (turn, input) => conclude(turn, input)(),
    closed(turn, payload, signal) {
      const { conversation: id, reply } = turn;
      refusedDones.delete(id);
      if (!s.turns.stands(turn)) return;
      if (!payload.ok) return reject(turn, payload.error);
      // The turn's deadline covers the save, not cleanup of already completed tasks.
      const saved = signal && Promise.withResolvers<void>();
      let rest: () => Promise<string>;
      try {
        rest = conclude(turn, payload.value, signal, saved?.resolve);
      } catch (e) {
        reject(turn, wrongWith(e), payload);
        if (!(e instanceof Refused)) return Promise.reject(e);
        return;
      }
      s.conversations.message(id, reply, (m) => void delete m.conclusionError);
      const work = rest().then(
        () => {},
        (e: unknown) => {
          if (signal?.aborted) return;
          reject(turn, wrongWith(e), payload);
          if (!(e instanceof Refused)) throw e;
        },
      );
      return saved ? Promise.race([saved.promise, work]) : work;
    },
    refused(id) {
      const done = refusedDones.get(id) ?? null;
      refusedDones.delete(id);
      return done;
    },
    gone: (id) => void refusedDones.delete(id),
    settled: async () => void (await Promise.all(counting)),
  };
};
