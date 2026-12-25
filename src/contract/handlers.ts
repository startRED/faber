// What a module's handlers look like. A module of src/engine answers the commands whose row names it.
import type { CommandArgs, CommandResult, CommandsOf, ModuleName } from './commands.ts';

/** What a handler knows about the call besides its arguments. */
export interface Call {
  /** The command came from the command line or an agent, not from the screen. */
  readonly outside: boolean;
  /** The command came from an AI, also from one that gives no token and so has no `by`. */
  readonly agent?: boolean;
  /** Throws `error.channel.revoked` once the caller's access was taken away: call it before a change that comes late. */
  checkRevoked(): void;
}

/** Throws `Fail` (src/shared/failure.ts) to refuse. What it answers goes through the row's `result` codec. */
export type Handler<N extends keyof CommandArgs> = (args: CommandArgs[N], call: Call) => CommandResult[N] | Promise<CommandResult[N]>;

/** A module's commands. While the move is under way some may be missing: those answer `error.host.notPorted`. */
export type HandlersOf<M extends ModuleName> = { [N in CommandsOf<M>]?: Handler<N> };
export type AllHandlers = { [N in keyof CommandArgs]?: Handler<N> };
