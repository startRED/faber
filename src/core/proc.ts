// What every process Faber starts for an AI or a check is given, and what is kept of its output (engine-core/src/proc.rs).
// Only the rules: `src/native` starts processes and owns their trees, `src/drivers/process.ts` is the line stream a driver
// reads, and `src/drivers/turn_watch.ts` follows an interrupted turn.

import { delimiter, dirname } from 'node:path';
import type { EnvChanges } from '../native/types.ts';
import { CLAUDE_SESSION_VARS } from './signals.ts';

/** What a conversation speaks to Faber with. A Faber opened from inside one was handed them, and hands them to nobody. */
export const IDENTITY_VARS: readonly string[] = ['FABER_AGENT_TOKEN', 'FABER_AGENT_AUTH', 'FABER_CONVERSATION'];
/** Set on every CLI Faber starts, so a `faber` run inside one is known to be an AI's. */
export const AGENT_MARK = 'FABER_AGENT_DEPTH';

export interface ChildEnv {
  /** The shared build budget's variables (`CARGO_MAKEFLAGS` on Windows), so every build shares the PC's processor. */
  readonly budget?: EnvChanges;
  /** The conversation the child speaks as; without a token it gets no identity. */
  readonly identity?: { readonly id: string; readonly token?: string };
  /** What this one start changes, on top of everything else. */
  readonly changes?: EnvChanges;
}

let shipped: string | undefined;
/** Names the command line shipped with this Faber, once and before anything starts: every child then finds it as `faber`. */
export const setCli = (file: string): void => void (shipped ??= file);
export const cliBinary = (): string | undefined => shipped;

/** The environment changes of one child; `null` removes a variable. */
export function markedEnv({ budget, identity, changes }: ChildEnv = {}): EnvChanges {
  const env: Record<string, string | null> = {
    [AGENT_MARK]: '1',
    ...budget,
  };
  // Faber opened from a Claude Code session must not hand that session's marks to the CLIs it starts.
  for (const name of [...IDENTITY_VARS, ...CLAUDE_SESSION_VARS]) env[name] = null;
  if (identity?.token !== undefined) {
    env['FABER_AGENT_TOKEN'] = identity.token;
    env['FABER_AGENT_AUTH'] = identity.token;
    env['FABER_CONVERSATION'] = identity.id;
  }
  if (shipped !== undefined) {
    const path = process.env['PATH'];
    env['FABER_CLI'] = shipped;
    env['PATH'] = path === undefined ? dirname(shipped) : `${dirname(shipped)}${delimiter}${path}`;
  }
  return { ...env, ...changes };
}

const STDERR_KEPT = 2000;
const OUTPUT_KEPT = 4096;

/** The end of what a CLI wrote to stderr: at most 2000 bytes, never starting inside a character. */
export class StderrTail {
  #bytes: Buffer = Buffer.alloc(0);

  /** One chunk as it was read; bytes that are not UTF-8 become replacement characters. */
  push(chunk: Uint8Array): void {
    this.#bytes = Buffer.concat([this.#bytes, Buffer.from(Buffer.from(chunk).toString('utf8'))]);
    let cut = Math.max(0, this.#bytes.length - STDERR_KEPT);
    while (cut < this.#bytes.length && ((this.#bytes[cut] as number) & 0xc0) === 0x80) cut += 1;
    if (cut > 0) this.#bytes = Buffer.from(this.#bytes.subarray(cut));
  }
  get text(): string {
    return this.#bytes.toString('utf8');
  }
}

/** The last 4096 bytes of one of a command's pipes, decoded once, when it ends. */
export class OutputTail {
  #bytes: Buffer = Buffer.alloc(0);

  push(chunk: Uint8Array): void {
    const all = Buffer.concat([this.#bytes, chunk]);
    this.#bytes = all.length > OUTPUT_KEPT ? Buffer.from(all.subarray(all.length - OUTPUT_KEPT)) : all;
  }
  get text(): string {
    return this.#bytes.toString('utf8');
  }
}

export interface CommandEnd {
  /** Its exit code; absent when it has none, or when there was no process (a recording). */
  readonly code?: number;
  readonly noChild?: boolean;
  /** Both pipes were read to their end. */
  readonly pipesRead: boolean;
  readonly interrupted: boolean;
  /** The system says nothing it started is left. */
  readonly treeGone: boolean;
}

/** A command succeeded only with code 0, both pipes read, no interruption and nothing left running. */
export function commandResult(end: CommandEnd): { success: boolean; exitCode: number | undefined; confirmed: boolean } {
  const { code, noChild = false, pipesRead, interrupted, treeGone } = end;
  return {
    success: (code === 0 || noChild) && pipesRead && !interrupted && treeGone,
    exitCode: !interrupted && treeGone ? code : undefined,
    confirmed: treeGone,
  };
}
