// Asking a CLI about its own account. Faber never reads a CLI's sign-in: it runs the CLI's status command, keeps the verdict
// and drops everything else that was printed, unread.
import type { Cli, Finished, Programs } from '../contract/ports.ts';
import type { Signals } from '../contract/driver.ts';
import { markedEnv } from '../core/proc.ts';
import { claudePlan } from '../core/signals.ts';
import { isRecord } from '../lib/json.ts';

/** What a status command may print before it is not one. */
const OUTPUT_LIMIT = 64 * 1024;

export interface Asking {
  readonly programs: Programs;
  readonly cli: Cli;
  /** A folder of Faber's own: a CLI reads the settings of the folder it starts in. */
  readonly cwd: string;
  readonly withinMs: number;
}
/** A short background run, or undefined when it did not start, was late or printed more than a status does. */
const run = async ({ programs, cli, cwd, withinMs }: Asking, args: readonly string[]): Promise<Finished | undefined> => {
  const ran = await programs
    .run({ file: cli.command, args: [...cli.prefix, ...args], cwd, env: markedEnv(), withinMs, limit: OUTPUT_LIMIT, background: true })
    .catch(() => undefined);
  return ran === undefined || ran.cut ? undefined : ran;
};
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/**
 * What `claude auth status` says of the plan and how the sign-in is billed; the email and the organisation in it are dropped.
 * Null when it failed, was late, or is no status.
 */
export const claudeAccount = async (asking: Asking): Promise<Signals | null> => {
  const ran = await run(asking, ['auth', 'status']);
  if (!ran) return null;
  const text = textOf(ran.stdout);
  try {
    const said: unknown = JSON.parse(text);
    if (!isRecord(said) || typeof said.loggedIn !== 'boolean') return null;
  } catch {
    return null;
  }
  return claudePlan(text);
};
