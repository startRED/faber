// The one command tool of an isolated conversation: Faber decides, starts and watches the command, never Codex.
import type { ConversationIdentity } from '../contract.ts';

/** The processes of a command whose end nobody could confirm yet. */
export interface CommandTree {
  /** Ends what is left. True once nothing is. */
  retire(): Promise<boolean>;
}
export interface CommandOutput {
  readonly success: boolean;
  readonly exitCode?: number;
  readonly text: string;
  /** Every process it started is gone. */
  readonly confirmed: boolean;
  readonly unresolved?: CommandTree;
}
export interface CommandPlan {
  readonly argv: readonly [string, ...string[]];
  /** The sandbox needs the working folder's temporary directory to exist first. */
  readonly prepareTmp: boolean;
}
/** The real one is `commandRunner` of command.ts. The permission check stays in the engine. */
export interface CommandRunner {
  /** What to run for the tool's input, sandbox included. Undefined when the policy declines it. */
  plan(cwd: string, input: unknown): CommandPlan | undefined | Promise<CommandPlan | undefined>;
  /** `done` rejects when the command could not start; nothing ran then. */
  start(plan: CommandPlan, cwd: string, identity: ConversationIdentity | undefined): { cancel(): void; readonly done: Promise<CommandOutput> };
}
