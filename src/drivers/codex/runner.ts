// The one command tool of an isolated conversation: Faber decides, starts and watches the command, never Codex.
import type { ConversationIdentity } from '../contract.ts';

/** The processes of a command whose end nobody could confirm yet. */
export interface CommandTree {
  /** Ends what is left. True once nothing is. */
  retire(): Promise<boolean>;
}
/** contract-request: `proc::CommandOutput`. */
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
/**
 * contract-request: `permissions::faber_command`, `permissions::command_argv`, `permissions::prepare_tmp` and
 * `proc::command_output`, behind one interface. The permission check stays in the engine.
 */
export interface CommandRunner {
  /** What to run for the tool's input, sandbox included. Undefined when the policy declines it. */
  plan(cwd: string, input: unknown): CommandPlan | undefined;
  /** `done` rejects when the command could not start; nothing ran then. */
  start(plan: CommandPlan, cwd: string, identity: ConversationIdentity | undefined): { cancel(): void; readonly done: Promise<CommandOutput> };
}
