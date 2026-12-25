// A subagent that seems stuck (R161 step 6). The engine follows each subagent of the running reply through the steps it
// reports and marks its call only when it matters: one waiting on the person's answer is "waiting for you", never stuck,
// and the signs of a stuck one are the same step started again and again, the same check failing after a retry with nothing
// changed in between, or no step at all for longer than its kind of work allows. Pure: the engine feeds steps and time.
import { edited, inputHash, type ToolUse } from './pending_a.ts';

/** What a subagent's row says beside "working". */
export type Sign =
  | 'waiting' // it asked the person something
  | 'repeat' // the same step, with the same input, many times in a row
  | 'failing' // the same step failed, ran again with no file changed, and failed again
  | 'silent'; // no step started or ended for longer than its work allows

/** A sign that the person should look: everything but waiting for them. */
export const stuck = (sign: Sign): boolean => sign !== 'waiting';

/** The same step started this many times in a row. */
export const REPEATS = 6;
/** The same step failing this many times with no file changed between. */
export const FAILS = 3;
/** The main agent starting the same step this many times with no file changed between, whatever came in between. */
export const MAIN_REPEATS = 10;
/** Seconds with no step while nothing runs. */
export const QUIET = 600;
/** Seconds with no step while a command runs: builds and test suites say nothing until they end. */
export const QUIET_COMMAND = 1800;

export const key = (tool: ToolUse): string => `${tool.name}\0${tool.detail?.hash ?? inputHash(tool.input)}`;

/** A step that runs a command: it says nothing until it ends. */
export const isCommand = (name: string): boolean => name === 'Bash' || name === 'PowerShell' || name === 'commandExecution';

/** Whether this ended step changed a file. */
export const edits = (tool: ToolUse): boolean => !tool.declined && tool.ok !== false && edited(tool).length > 0;

const bump = (counts: Map<string, number>, k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
const reaches = (counts: Map<string, number>, n: number): boolean => [...counts.values()].some((count) => count >= n);

/** One subagent at work, as far as its steps tell. */
export class Child {
  /** When it last started or ended a step, or the person last answered it. */
  private last: number;
  private action: string | null = null;
  private repeats = 0;
  /** How many times each step failed since a file last changed or the step last passed. */
  private failed = new Map<string, number>();
  /** The steps still running, by tool id: their key, and whether it is a command. */
  private open = new Map<string, { key: string; command: boolean }>();
  /** How many times each step started since a file last changed, in any order. */
  private seen = new Map<string, number>();

  constructor(now: number) {
    this.last = now;
  }

  started(tool: ToolUse, now: number): void {
    this.last = now;
    const k = key(tool);
    this.repeats = this.action === k ? this.repeats + 1 : 1;
    this.action = k;
    bump(this.seen, k);
    this.open.set(tool.id, { key: k, command: isCommand(tool.name) });
  }

  /** A step ended; `tool` carries its outcome. A refused step is the person's answer, not a failure of the work. */
  ended(tool: ToolUse, now: number): void {
    this.last = now;
    const k = this.open.get(tool.id)?.key ?? key(tool);
    this.open.delete(tool.id);
    if (tool.declined) return;
    if (tool.ok === false) {
      bump(this.failed, k);
    } else {
      this.failed.delete(k);
      if (edited(tool).length > 0) this.changed();
    }
  }

  /** A file changed: what failed or repeated before may go another way now. */
  changed(): void {
    this.failed.clear();
    this.seen.clear();
  }

  /** The time the person takes to answer is not the subagent's: its clock starts again. */
  asked(now: number): void {
    this.last = now;
  }

  /** What its steps say now, the person's questions aside. */
  sign(now: number): Sign | null {
    if (this.repeats >= REPEATS) return 'repeat';
    if (reaches(this.failed, FAILS)) return 'failing';
    const quiet = [...this.open.values()].some((o) => o.command) ? QUIET_COMMAND : QUIET;
    return now - this.last > quiet ? 'silent' : null;
  }

  /** What the main agent's own steps say. Its silence is the reply's, so time plays no part here. */
  mainSign(): Sign | null {
    if (reaches(this.failed, FAILS)) return 'failing';
    return this.repeats >= REPEATS || reaches(this.seen, MAIN_REPEATS) ? 'repeat' : null;
  }
}

/** The agent call a step belongs to: its parent, followed up while that is itself a step of a subagent. */
export function root(tools: readonly ToolUse[], tool: ToolUse): string | null {
  let id = tool.parent ?? null;
  if (id === null) return null;
  for (let i = 0; i < tools.length; i++) {
    const up: string | null = tools.find((t) => t.id === id)?.parent ?? null;
    if (up === null) break;
    id = up;
  }
  return id;
}
