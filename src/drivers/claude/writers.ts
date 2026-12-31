// Who may still be writing to the disk: open tool calls, tasks left running and the processes of the session's own tree.
// Kept apart from the reply: a background command need not owe an answer.
import type { EngineEvent } from '../contract.ts';
import { at, list, str } from '../json.ts';
import type { ProcessIdentity } from '../process.ts';

/** The ends of a task, as its notification names them. */
export const ENDED: readonly unknown[] = ['completed', 'failed', 'stopped', 'cancelled'];
const WRITING_TOOLS: readonly unknown[] = ['Bash', 'PowerShell', 'Agent', 'Task'];
const WRITING_TASKS: readonly unknown[] = ['local_agent', 'local_bash'];
const filled = (v: unknown): string | undefined => str(v) || undefined;
const sorted = (all: Iterable<string>): string[] => [...all].sort();

export class Writers {
  readonly #calls = new Set<string>();
  /** The open calls that asked to run in the background: their own result does not end them. */
  readonly #background = new Set<string>();
  /** Running tasks, each with every name the CLI gives it. */
  readonly #tasks = new Map<string, readonly string[]>();
  #interrupted = false;
  #lost = false;
  #tree: readonly ProcessIdentity[] = [];
  #treeUnknown = false;
  #onlyServers = false;

  /** `undefined`: the processes could not be listed, which is never "none". */
  observeTree(members: readonly ProcessIdentity[] | undefined, onlyServers = false): void {
    this.#onlyServers = members !== undefined && members.length > 0 && onlyServers;
    if (members) this.#tree = members;
    this.#treeUnknown = members === undefined;
    if (!this.treePending) this.#settle();
  }
  get treePending(): boolean {
    return this.#treeUnknown || this.#tree.length > 0;
  }
  get busy(): boolean {
    return this.#lost || this.treePending || this.#calls.size > 0 || this.#tasks.size > 0;
  }

  observe(msg: unknown): void {
    const type = at(msg, 'type');
    if (type === 'assistant') for (const call of list(at(msg, 'message', 'content'))) this.#opened(call);
    else if (type === 'user') for (const result of list(at(msg, 'message', 'content'))) this.#returned(result);
    else if (type === 'system' && at(msg, 'subtype') === 'task_started') this.#started(msg);
    else if (type === 'system' && at(msg, 'subtype') === 'task_notification') this.#ended(msg);
    else if (type === 'result') this.#answered(str(at(msg, 'origin', 'runId')));
    this.#settle();
  }

  interrupt(): void {
    this.#interrupted = this.busy;
  }
  /** A line could not be read: what it said about a writer is lost. */
  lost(activeTurn: boolean): void {
    this.#lost ||= activeTurn || this.busy;
  }
  /** The process was told to end; unless that was confirmed, its writers count as lost. */
  shutdown(confirmed: boolean, activeTurn: boolean): void {
    if (!confirmed) return this.lost(activeTurn);
    this.#calls.clear();
    this.#background.clear();
    this.#tasks.clear();
    this.#tree = [];
    this.#interrupted = this.#lost = this.#treeUnknown = this.#onlyServers = false;
  }
  snapshot(recheck?: () => Promise<void>): EngineEvent {
    return {
      type: 'writers',
      ...(recheck && { recheck }),
      active: [
        ...sorted(this.#calls).map((id) => `tool:${id}`),
        ...sorted(this.#tasks.keys()).map((id) => `task:${id}`),
        ...this.#tree.map((member) => `process-tree:${member.pid}`),
      ],
      unknown: this.#lost || this.#interrupted || this.treePending,
      ...(this.#onlyServers && !this.#lost && !this.#interrupted && this.#calls.size === 0 && this.#tasks.size === 0 && { onlyServers: true }),
    };
  }

  #settle(): void {
    if (this.#calls.size === 0 && this.#tasks.size === 0) this.#interrupted = false;
  }
  #forget(id: string): void {
    this.#calls.delete(id);
    this.#background.delete(id);
  }
  #opened(call: unknown): void {
    if (at(call, 'type') !== 'tool_use' || !WRITING_TOOLS.includes(at(call, 'name'))) return;
    const id = filled(at(call, 'id'));
    if (id === undefined) {
      this.#lost = true;
      return;
    }
    this.#calls.add(id);
    if (at(call, 'input', 'run_in_background') === true) this.#background.add(id);
  }
  #returned(result: unknown): void {
    const id = str(at(result, 'tool_use_id'));
    if (at(result, 'type') !== 'tool_result' || id === undefined) return;
    const told = [...this.#tasks.values()].some((aliases) => aliases.includes(id));
    if (!this.#background.has(id) || told || at(result, 'is_error') === true) this.#forget(id);
  }
  #started(msg: unknown): void {
    const type = at(msg, 'task_type');
    if (!WRITING_TASKS.includes(type)) return;
    const [run, task, call] = [str(at(msg, 'run_id')), str(at(msg, 'task_id')), str(at(msg, 'tool_use_id'))];
    // A command goes by its task id, as its row does; by its run id it also counted as an agent.
    const id = (type === 'local_bash' ? task : undefined) ?? run ?? task ?? call;
    if (!id) {
      this.#lost = true;
      return;
    }
    if (call !== undefined) this.#forget(call);
    this.#tasks.set(
      id,
      [run, task, call].filter((alias) => alias !== undefined),
    );
  }
  #ended(msg: unknown): void {
    if (!ENDED.includes(at(msg, 'status'))) return;
    const ids = [at(msg, 'run_id'), at(msg, 'task_id'), at(msg, 'tool_use_id')].filter((id) => typeof id === 'string');
    for (const [id, aliases] of this.#tasks) if (ids.some((named) => aliases.includes(named))) this.#drop(id, aliases);
    for (const id of ids) this.#forget(id);
  }
  /** The turn of a background run came back. */
  #answered(run: string | undefined): void {
    const found = run === undefined ? undefined : sorted(this.#tasks.keys()).find((id) => this.#tasks.get(id)?.includes(run));
    if (found !== undefined) this.#drop(found, this.#tasks.get(found) ?? []);
  }
  #drop(id: string, aliases: readonly string[]): void {
    this.#tasks.delete(id);
    for (const alias of aliases) this.#forget(alias);
  }
}

