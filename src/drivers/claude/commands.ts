// The shell commands the agent left running. They go by task ids, never native process ids, and their output is read only on
// the CLI's own task events.
import type { BackgroundUpdate } from '../contract.ts';
import { at, list, str } from '../json.ts';

// contract-request: src/core/background.ts (engine-core/src/background.rs).
export const MAX_COMMANDS = 32;
const SHELLS: readonly unknown[] = ['Bash', 'PowerShell'];
const TASK_EVENTS: readonly unknown[] = ['task_started', 'task_progress', 'task_notification'];
const STATES: Readonly<Record<string, 'done' | 'stopped' | 'failed'>> = {
  completed: 'done',
  stopped: 'stopped',
  cancelled: 'stopped',
  failed: 'failed',
};

interface Call {
  readonly id: string;
  readonly command: string;
  turnEnded: boolean;
}

export class Commands {
  #calls: Call[] = [];
  readonly #tasks = new Set<string>();

  has(task: string): boolean {
    return this.#tasks.has(task);
  }
  /** A command may be announced as a task after the reply that started it ended. */
  endTurn(): void {
    for (const call of this.#calls) call.turnEnded = true;
  }
  /** The known task a line is about, whose output is worth reading again. */
  readEvent(msg: unknown): string | undefined {
    if (at(msg, 'type') !== 'system' || !TASK_EVENTS.includes(at(msg, 'subtype'))) return undefined;
    const task = str(at(msg, 'task_id'));
    return task !== undefined && this.has(task) ? task : undefined;
  }
  observe(msg: unknown): BackgroundUpdate | undefined {
    const [type, subtype] = [at(msg, 'type'), at(msg, 'subtype')];
    if (type === 'assistant') for (const call of list(at(msg, 'message', 'content'))) this.#called(call);
    if (type !== 'system') return undefined;
    if (subtype === 'task_started' && at(msg, 'task_type') === 'local_bash') return this.#started(msg);
    return subtype === 'task_notification' ? this.#ended(msg) : undefined;
  }

  #called(call: unknown): void {
    const [id, command] = [str(at(call, 'id')), str(at(call, 'input', 'command'))];
    if (at(call, 'type') !== 'tool_use' || !SHELLS.includes(at(call, 'name')) || id === undefined || command === undefined) return;
    if (this.#calls.length === MAX_COMMANDS) this.#calls.shift();
    this.#calls.push({ id, command, turnEnded: false });
  }
  #started(msg: unknown): BackgroundUpdate | undefined {
    const [task, id] = [str(at(msg, 'task_id')), str(at(msg, 'tool_use_id'))];
    if (!task || this.has(task) || this.#tasks.size === MAX_COMMANDS) return undefined;
    const call = this.#calls.find((one) => one.id === id);
    if (!call) return undefined;
    this.#calls = this.#calls.filter((one) => one !== call);
    this.#tasks.add(task);
    return { kind: 'start', id: task, command: call.command, stoppable: true, turnEnded: call.turnEnded };
  }
  #ended(msg: unknown): BackgroundUpdate | undefined {
    const [task, status] = [str(at(msg, 'task_id')), str(at(msg, 'status'))];
    const state = status !== undefined && Object.hasOwn(STATES, status) ? STATES[status] : undefined;
    if (task === undefined || state === undefined || !this.#tasks.delete(task)) return undefined;
    return { kind: 'end', id: task, state };
  }
}
