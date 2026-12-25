// The commands of an isolated conversation, for real: the permission rules decide what runs and inside which sandbox, the
// working folder's own temporary directory is made first, and the command is held in a tree of its own until nothing of it
// is left.
import type { Readable } from 'node:stream';
import { commandResult, markedEnv, OutputTail } from '../../core/proc.ts';
import type { NativeChild, ProcessApi } from '../../native/types.ts';
import { findCli } from '../../store/cli.ts';
import { commandArgv, faberCommand, prepareTmp } from '../../store/permissions.ts';
import type { Cli } from '../../shared/store.ts';
import type { ConversationIdentity } from '../contract.ts';
import type { CommandOutput, CommandPlan, CommandRunner } from './runner.ts';

export interface CommandParts {
  readonly spawn: ProcessApi['spawn'];
  /** The CLI whose sandbox holds the command. Without one nothing runs. */
  readonly sandbox: () => Cli | undefined;
  /** Faber's own command line, which reaches only the engine's checked commands and so runs outside the sandbox. */
  readonly faber?: () => string | undefined;
  readonly windows?: boolean;
  readonly rules?: Pick<typeof permissions, 'commandArgv' | 'faberCommand' | 'prepareTmp'>;
}
const permissions = { commandArgv, faberCommand, prepareTmp };

const isPlanned = (argv: readonly string[] | null): argv is readonly [string, ...string[]] => argv !== null && argv.length > 0;

/** One of the command's pipes: its last words, and whether it was read to its end. */
const tailOf = (stream: Readable): { readonly text: () => string; readonly over: Promise<boolean> } => {
  const tail = new OutputTail();
  const over = new Promise<boolean>((resolve) => {
    stream.on('data', (chunk: Buffer) => tail.push(chunk));
    stream.on('end', () => resolve(true));
    stream.on('error', () => resolve(false));
    stream.on('close', () => resolve(false));
  });
  return { text: () => tail.text, over };
};

/** Ends what is left of the command. Its handles are let go of only once the system says nothing is. */
const retire = async (child: NativeChild): Promise<boolean> => {
  const gone = await child.tree.finish().catch(() => false);
  if (gone) child.close();
  return gone;
};

/** Reads the command to its end, or to the moment it is told to stop: a pipe somebody still holds never delays a stop. */
const outputOf = async (child: NativeChild, stopped: Promise<void>): Promise<CommandOutput> => {
  child.stdin.on('error', () => {});
  child.stdin.end();
  const [out, err] = [tailOf(child.stdout), tailOf(child.stderr)];
  const code = child.exited.catch(() => undefined);
  const ended = await Promise.race([stopped, Promise.all([out.over, err.over, code])]);
  const [outRead, errRead, exit] = ended ?? [false, false, undefined];
  const treeGone = await retire(child);
  const { success, exitCode, confirmed } = commandResult({
    pipesRead: outRead && errRead,
    interrupted: ended === undefined,
    treeGone,
    ...(exit !== undefined && { code: exit }),
  });
  return {
    success,
    confirmed,
    text: out.text() + err.text(),
    ...(exitCode !== undefined && { exitCode }),
    ...(!confirmed && { unresolved: { retire: () => retire(child) } }),
  };
};

export const commandRunner = ({ spawn, sandbox, faber, windows = process.platform === 'win32', rules = permissions }: CommandParts): CommandRunner => {
  const plan = async (cwd: string, input: unknown): Promise<CommandPlan | undefined> => {
    const shipped = faber?.();
    const own = shipped === undefined ? null : rules.faberCommand(input, shipped);
    if (isPlanned(own)) return { argv: own, prepareTmp: false };
    const argv = await rules.commandArgv({ root: cwd, tool: 'Bash', input, sandbox: sandbox() ?? null, resolve: findCli });
    // The sandbox of Windows needs the temporary directory it is told about to exist before it starts.
    return isPlanned(argv) ? { argv, prepareTmp: windows } : undefined;
  };
  const run = async (planned: CommandPlan, cwd: string, identity: ConversationIdentity | undefined, stop: AbortSignal): Promise<CommandOutput> => {
    if (planned.prepareTmp && !(await rules.prepareTmp(cwd))) throw new Error('could not prepare the temporary directory of the working folder');
    if (stop.aborted) return { success: false, text: '', confirmed: true };
    const [file, ...args] = planned.argv;
    const child = await spawn({ file, args, cwd, env: markedEnv(identity ? { identity } : {}) });
    const stopped = new Promise<void>((resolve) => {
      if (stop.aborted) resolve();
      else stop.addEventListener('abort', () => resolve(), { once: true });
    });
    return outputOf(child, stopped);
  };
  return {
    async plan(cwd, input) {
      try {
        return await plan(cwd, input);
      } catch (error) {
        // A rule that cannot judge the command declines it.
        console.error('faber: a command could not be checked:', error);
        return undefined;
      }
    },
    start(planned, cwd, identity) {
      const stop = new AbortController();
      return { cancel: () => stop.abort(), done: run(planned, cwd, identity, stop.signal) };
    },
  };
};
