// What a module's handlers look like. Each file of src/host/handlers/ answers the commands whose row names its module.
import type { CommandArgs, CommandResult, CommandsOf, ModuleName } from './commands.ts';
import type { Services } from './ports.ts';

/** What a handler knows about the call besides its arguments. */
export interface Call {
  /** The command came from the command line or an agent, not from the screen. */
  readonly outside: boolean;
  /** Throws `error.channel.revoked` once the caller's access was taken away: call it before a change that comes late. */
  checkRevoked(): void;
}

/** Throws `Fail` (src/shared/failure.ts) to refuse. What it answers goes through the row's `result` codec. */
export type Handler<N extends keyof CommandArgs> = (args: CommandArgs[N], call: Call) => CommandResult[N] | Promise<CommandResult[N]>;

/** A module's commands. While the move is under way some may be missing: those answer `error.host.notPorted`. */
export type HandlersOf<M extends ModuleName> = { [N in CommandsOf<M>]?: Handler<N> };
export type HandlerFactory<M extends ModuleName> = (services: Services) => HandlersOf<M>;
export type AllHandlers = { [N in keyof CommandArgs]?: Handler<N> };
