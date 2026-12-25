// Subagents the agent leaves running in the background answer after the turn that started them. Each one comes back as a
// turn the CLI starts by itself, with a `result` of its own that names the subagent's run (`origin.runId`), and the answer
// the person waits for is in the last of them (`tests/fixtures/claude/background.jsonl`). So a reply ends at the first
// `result` that no background subagent still owes a turn to, and the turns before it count as parts of the same reply.
// A subagent that ends while the main thread still works is not always given a turn: the CLI hands its notice to the next
// request of the turn in progress, and no `result` ever names its run. Its end (`task_notification`) followed by a new
// request of the main thread (`status: requesting`) before any `result` is that case, so nothing is owed.
import type { DoneEvent } from '../contract.ts';
import { at, str } from '../json.ts';
import { ENDED } from './writers.ts';

export class Background {
  /** Runs of the background subagents whose turn has not come back yet. */
  readonly #owed = new Set<string>();
  /** Owed runs that said they ended since the last `result`: the next request of the main thread carries their notice. */
  readonly #ended = new Set<string>();
  /** What the turns already held back counted, added to the reply's own `done`. */
  #held: DoneEvent | undefined;

  /** Whether a background subagent still owes the reply a turn. */
  get owes(): boolean {
    return this.#owed.size > 0;
  }

  /** Reads one line; true when it is a `result` that ends the reply. A stopped reply ends at its next result. */
  endsReply(msg: unknown, stopping: boolean): boolean {
    // A subagent's own subagents answer to it, never to the main agent.
    if (at(msg, 'parent_tool_use_id') !== null) return false;
    if (at(msg, 'type') === 'system') this.#task(msg);
    if (at(msg, 'type') !== 'result') return false;
    // A notice that came before the turn's last request is still owed its own turn.
    this.#ended.clear();
    const run = str(at(msg, 'origin', 'runId'));
    if (run !== undefined) this.#owed.delete(run);
    if (stopping) this.#owed.clear();
    return this.#owed.size === 0;
  }
  #task(msg: unknown): void {
    const run = str(at(msg, 'run_id'));
    switch (at(msg, 'subtype')) {
      case 'task_started':
        // Only agents: a command left running (a dev server) may never end, and its turn is not the answer.
        if (at(msg, 'is_backgrounded') === true && at(msg, 'task_type') === 'local_agent' && run !== undefined) this.#owed.add(run);
        return;
      case 'task_notification':
        if (ENDED.includes(at(msg, 'status')) && run !== undefined && this.#owed.has(run)) this.#ended.add(run);
        return;
      case 'status':
        if (at(msg, 'status') !== 'requesting') return;
        for (const ended of this.#ended) this.#owed.delete(ended);
        this.#ended.clear();
    }
  }

  /** Keeps the counters of a turn that is not the end of the reply. */
  hold(done: DoneEvent): void {
    this.#held = add(this.#held, done);
  }
  /** The reply's own `done`, with what the turns before it counted. The CLI's cost is already the session's total. */
  close(done: DoneEvent): DoneEvent {
    const whole = add(this.#held, done);
    this.#held = undefined;
    return whole;
  }
}

const add = (before: DoneEvent | undefined, after: DoneEvent): DoneEvent =>
  before
    ? {
        ...after,
        inputTokens: before.inputTokens + after.inputTokens,
        outputTokens: before.outputTokens + after.outputTokens,
        cacheReadTokens: before.cacheReadTokens + after.cacheReadTokens,
        cacheWriteTokens: before.cacheWriteTokens + after.cacheWriteTokens,
        cacheWrite1hTokens: before.cacheWrite1hTokens + after.cacheWrite1hTokens,
        incomplete: before.incomplete || after.incomplete,
      }
    : after;
