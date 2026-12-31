// Which of the processes a CLI started are only the person's own tool servers. They run for as long as the CLI does, so what
// waits for its work to end must not wait for them. A process is one of them only when that is certain: any other counts as work.
import type { ProcessIdentity } from '../native/types.ts';

/** What is known of one process. It stays true for as long as the process lives. */
export interface Known {
  readonly parent: number;
  /** The file name of its program, in small letters. */
  readonly image: string;
}
/** When the agent first spoke and first used a tool of the person's, in ms since 1970. Undefined: not yet. */
export interface Since {
  readonly now: number;
  readonly spoke: number | undefined;
  readonly called: number | undefined;
  /** Only whether the files may be noted or put back, which waits for no hook that only looks like a server: ending the CLI
   * would cut it. A job a server started still counts, as it may write in the middle of the next turn.
   * Accepted: a startup hook that outlives the whole reply passes for one, and going back may end it. */
  readonly forFiles?: true;
  /** The CLI is the shared Codex server, which starts more servers with every conversation. */
  readonly shared?: true;
}

/** The commands of an agent go through one of these. */
const SHELLS: ReadonlySet<string> = new Set(['powershell.exe', 'pwsh.exe', 'cmd.exe', 'bash.exe', 'sh.exe', 'zsh.exe', 'wsl.exe']);
/** The clock of Windows counts 100 ns from 1601. */
const born = (ms: number): bigint => BigInt(Math.floor(ms)) * 10_000n + 116_444_736_000_000_000n;

/** A hook can start with the servers and look like one. This is how long Claude Code lets a hook run. */
const HOOK_MS = 10 * 60_000;
/** A server may be the last of a few programs, the first of which fetches it. What it starts later may be a job: a hook can
 * give it one without the agent. Accepted: a job a hook gives it within this time, still going ten minutes on, looks like part
 * of the server. Counting it would hold every conversation whose server took longer to fetch than the agent to speak. */
const OPENING_MS = 60_000;
/** The CLI may give a call to the server a moment before Faber reads of it. */
export const HEARD_LATE_MS = 1_000;

/**
 * Claude Code starts its servers as it opens, some of them through `cmd.exe`, so there `since` decides: no command of the agent
 * is older than its first word. Codex starts servers for each conversation at any time, but every command through a shell; its
 * own programs count as work, but for the one it keeps to run scripts in.
 */
const startedByCli = (one: ProcessIdentity, image: string, since: Since | undefined): boolean => {
  if (since && !since.shared) {
    const old = one.created < born(since.spoke ?? since.now) && (since.forFiles || one.created <= born(since.now - HOOK_MS));
    return old && (image === 'cmd.exe' || !SHELLS.has(image)) && !image.startsWith('claude');
  }
  return !SHELLS.has(image) && (!image.startsWith('codex') || image === 'codex-code-mode-host.exe');
};

/** `known` answers undefined for a process whose program could not be read. */
export const toolServers = (
  root: ProcessIdentity,
  all: readonly ProcessIdentity[],
  known: (one: ProcessIdentity) => Known | undefined,
  since?: Since,
): ((one: ProcessIdentity) => boolean) => {
  const living = new Map(all.map((one) => [one.pid, one]));
  return (one) => {
    let at = one;
    for (let up = 0; up < all.length; up++) {
      const is = known(at);
      if (!is) return false;
      if (is.parent === root.pid) {
        if (since && one.created > at.created + BigInt(OPENING_MS) * 10_000n) return false;
        // The servers of a later conversation began after the call, with all they opened: only an older one was given a job.
        if (since?.shared && since.called !== undefined && at !== one && one.created >= born(since.called - HEARD_LATE_MS) && at.created < born(since.called)) return false;
        return at.created >= root.created && startedByCli(at, is.image, since);
      }
      // What a server started after the agent used one may be the job it was given.
      if (since?.called !== undefined && !since.shared && at.created >= born(since.called)) return false;
      const parent = living.get(is.parent);
      // Nobody knows who started one whose parent ended, or whose parent's number went to another.
      if (!parent || parent.created > at.created) return false;
      at = parent;
    }
    return false;
  };
};
