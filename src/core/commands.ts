// Faber's own command table (R459), as a conversation's agent reaches it through the `faber` tool (R585). The host holds the
// table and the rule of who may send each command (R499); the engine only carries a call there and the answer back, so a
// command run by an agent passes the very check a command from the command line passes.

/** The most commands one `find` answers: enough to pick from, few enough to cost little. */
export const MAX_FOUND = 8;
/** The most of a `find` request that is read: a few words say what to do, and scoring stays short. */
export const MAX_WORDS = 16;
export const MAX_WORDS_CHARS = 200;

/** Where the calling agent works, which decides what it may find and run. */
export interface Scope {
  /** Plan and Isolated, which change nothing: only commands that truly only read. */
  readOnly: boolean;
  /** A project conversation; a Chat never finds or runs a project's own commands. */
  project: boolean;
}

/** The command table, given to the engine by the front end that holds it. */
export interface Commands {
  /**
   * The commands an agent in `scope` may run that best match `words`, at most `MAX_FOUND`, each as
   * `{name, about, kind, reach, inputSchema}`. A command `run` would refuse in that scope is never among them.
   */
  find(words: string, scope: Scope): unknown[];
  /**
   * Runs `command` with `args` for the agent of `conversation`, under that conversation's reach and `scope`. It rejects with
   * the failure as the command line receives it: its key, and the request id when the person was asked.
   */
  run(conversation: string, command: string, args: unknown, scope: Scope): Promise<unknown>;
}
