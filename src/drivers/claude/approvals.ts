// The requests of Claude Code to use a tool: which ones Faber refuses by itself, which wait for the person, and what their
// answer becomes. Every rule comes from the engine's permission module; this file only decides when each one is asked.
import type { Delivery, Permissions, Reply, SessionCommand } from '../contract.ts';
import { guarded } from '../contract.ts';
import { at, type Json, str } from '../json.ts';
import type { Steps, Wire } from '../steps.ts';
import { allow, controlSuccess, deny } from './input.ts';
import { DECLINED } from './reader.ts';

type Maybe<T> = T | Promise<T>;
/** A program that wraps commands in the native sandbox. */
export interface SandboxCli {
  readonly command: string;
  readonly prefix: readonly string[];
}
/**
 * contract-request: src/store/permissions.ts (engine-store/src/permissions.rs), under the same names, so that module can be
 * passed as it is. `checkedInput`, `guardedInput` and `guardedCopyInput` return the input to run, or undefined to refuse.
 */
export interface PermissionChecks {
  namesProtected(tool: string, input: unknown, cwd: string, paths: readonly string[]): Maybe<boolean>;
  namesRecord(input: unknown): Maybe<boolean>;
  deniesDataWrite(mode: Permissions, tool: string, input: unknown, cwd: string): Maybe<boolean>;
  editsOwnCopy(root: string, cwd: string, tool: string, input: unknown): Maybe<boolean>;
  checkedInput(cwd: string, tool: string, input: unknown, sandbox: SandboxCli | undefined): Maybe<unknown>;
  guardedInput(cwd: string, mode: Permissions, tool: string, input: unknown, sandbox: SandboxCli | undefined): Maybe<unknown>;
  guardedCopyInput(
    cwd: string,
    mode: Permissions,
    tool: string,
    input: unknown,
    sandbox: SandboxCli | undefined,
    copy: { readonly folder: string; readonly protected: readonly string[] },
  ): Maybe<unknown>;
}
/** The separate copy the session works in. The engine supplies it from the conversation, never from a tool's request. */
export interface GuardedCopy {
  readonly path: string;
  /** The folder the session works in, when it is the one of this conversation's own copy (`sandbox_folder`), checked now. */
  folder(cwd: string): Maybe<string | undefined>;
}
export interface Rules {
  readonly cwd: string;
  readonly mode: Permissions;
  readonly protected: readonly string[];
  readonly checks: PermissionChecks;
  readonly sandbox?: SandboxCli;
  readonly copy?: GuardedCopy;
}

const PROTECTED = "Faber refused this: the person's kept rule says never to touch that path. Leave it as it is.";
const DATA_REFUSED = 'Faber refused a write to its protected notes or data folder.';
const SANDBOX_UNAVAILABLE = 'The required data-folder sandbox is unavailable. Never retry unsandboxed.';
const OUTSIDE =
  'This action is outside the working-folder policy, or its native sandbox runner is unavailable. Use sandboxed tools; never retry unsandboxed.';
const isShell = (tool: string): boolean => tool === 'Bash' || tool === 'PowerShell';

/**
 * Why Faber refuses this request by itself, whatever the person would answer. A copy lies in Faber's data, so every name a
 * tool of Faber's own is given reads as a path there: the host answers those with its own checks, and a copy's shell
 * commands are checked when their sandbox is prepared.
 */
export const refusal = async (rules: Rules, tool: string, input: unknown): Promise<string | undefined> => {
  const { checks, copy, cwd, mode } = rules;
  if (await checks.namesProtected(tool, input, cwd, rules.protected)) return PROTECTED;
  const scoped =
    copy !== undefined &&
    (isShell(tool) ||
      tool.startsWith('mcp__faber__') ||
      ((await copy.folder(cwd)) !== undefined && (await checks.editsOwnCopy(copy.path, cwd, tool, input))));
  const denied = scoped
    ? (await checks.namesRecord(input)) || at(input, 'dangerouslyDisableSandbox') === true
    : await checks.deniesDataWrite(mode, tool, input, cwd);
  return denied || (guarded(mode) && tool === 'Monitor') ? DATA_REFUSED : undefined;
};

interface Pending {
  readonly tool: string;
  readonly input: unknown;
  readonly turn: number;
}
/** A copy's command whose sandbox was prepared off the driver's queue. */
export interface Prepared {
  readonly kind: 'prepared';
  readonly id: string;
  readonly turn: number;
  readonly input: unknown;
  readonly ack: Reply<Delivery>;
}
type Answer = Extract<SessionCommand, { kind: 'answer' }>;

/** Preparing a sandbox walks the copy's folder: at most two at once in the whole program, the rest are refused. */
const SCANS = 2;
let scanning = 0;

export class Approvals {
  readonly #rules: Rules;
  readonly #wire: Wire;
  /** Shown to the person and not answered yet. */
  readonly #pending = new Map<string, Pending>();
  readonly #preparing = new Set<string>();
  /** Counts the turns: an answer prepared for one never reaches the next. */
  #turn = 0;

  constructor(rules: Rules, wire: Wire) {
    this.#rules = rules;
    this.#wire = wire;
  }

  get waiting(): boolean {
    return this.#pending.size > 0 || this.#preparing.size > 0;
  }
  endTurn(): void {
    this.#turn++;
  }
  /** The CLI took a request back. True when its card was on screen. */
  withdraw(id: string): boolean {
    this.#preparing.delete(id);
    return this.#pending.delete(id);
  }
  ask(id: string, tool: string, input: unknown): void {
    this.#pending.set(id, { tool, input, turn: this.#turn });
  }
  /** What Faber answers without the person; a check that fails refuses, never allows. */
  *refusal(tool: string, input: unknown): Steps<string | undefined> {
    return (yield { do: 'run', work: () => refusal(this.#rules, tool, input).catch(() => DATA_REFUSED) }) as string | undefined;
  }
  /** The isolated mode's own answer: the working-folder policy. */
  *isolated(tool: string, input: unknown): Steps<Json> {
    const { checks, cwd, sandbox } = this.#rules;
    const checked = yield* this.#checked(() => checks.checkedInput(cwd, tool, input, sandbox));
    return checked === undefined ? deny(OUTSIDE) : { behavior: 'allow', updatedInput: checked };
  }
  *#checked(check: () => unknown): Steps<unknown> {
    const work = async (): Promise<unknown> => check();
    return yield { do: 'run', work: () => work().catch(() => undefined) };
  }

  /**
   * The person's answer. The request stays pending until the write worked, so a failed write can be answered again.
   * `takes`: a turn runs, was not told to stop, and the session is not leaving.
   */
  *answer(command: Answer, takes: boolean): Steps {
    const { requestId: id, ack } = command;
    const request = this.#pending.get(id);
    if (!request) return ack.send('unknown');
    if (command.allow && this.#rules.copy && isShell(request.tool)) return yield* this.#prepare(id, request, ack, takes);
    ack.send(yield* this.#reply(id, yield* this.#response(command, request)));
  }
  *#response({ allow: allowed, reply }: Answer, { tool, input }: Pending): Steps<Json> {
    const said = (key: string, otherwise: string): Json => deny(str(at(reply, key)) ?? otherwise);
    if (!allowed) return tool === 'ExitPlanMode' ? said('planEdited', 'The person wants to keep planning.') : said('planContract', DECLINED[0]);
    // The folder can change while the card waits.
    const refused = yield* this.refusal(tool, input);
    if (refused !== undefined) return deny(refused);
    const { checks, cwd, mode, sandbox } = this.#rules;
    if (!guarded(mode) || !isShell(tool)) return allow(tool, input, reply ?? undefined);
    const wrapped = yield* this.#checked(() => checks.guardedInput(cwd, mode, tool, input, sandbox));
    return wrapped === undefined ? deny(SANDBOX_UNAVAILABLE) : allow(tool, wrapped);
  }
  *#reply(id: string, response: Json): Steps<Delivery> {
    if (!(yield* this.#wire.write(controlSuccess(id, response)))) return 'writeFailed';
    this.#pending.delete(id);
    return 'delivered';
  }

  /** A copy's command: its sandbox is prepared aside, while this session keeps taking a stop. */
  *#prepare(id: string, { tool, input, turn }: Pending, ack: Reply<Delivery>, takes: boolean): Steps {
    if (!takes || turn !== this.#turn || this.#preparing.has(id)) return ack.send('unknown');
    if (scanning >= SCANS) return ack.send(yield* this.#reply(id, deny(SANDBOX_UNAVAILABLE)));
    this.#preparing.add(id);
    scanning++;
    const work = async (): Promise<Prepared> => {
      const wrapped = await this.#wrapped(tool, input)
        .catch(() => undefined)
        .finally(() => scanning--);
      return { kind: 'prepared', id, turn, input: wrapped, ack };
    };
    yield { do: 'later', work };
  }
  async #wrapped(tool: string, input: unknown): Promise<unknown> {
    const { checks, copy, cwd, mode, sandbox } = this.#rules;
    const folder = await copy?.folder(cwd);
    if (!copy || folder === undefined) return undefined;
    const wrapped = await checks.guardedCopyInput(cwd, mode, tool, input, sandbox, { folder, protected: this.#rules.protected });
    // The copy may have been swapped while its folder was read.
    return (await copy.folder(cwd)) === folder ? wrapped : undefined;
  }
  /** A stop, a new turn or a withdrawal in the meantime discards what was prepared. */
  *prepared({ id, turn, input, ack }: Prepared, takes: boolean): Steps {
    this.#preparing.delete(id);
    const request = this.#pending.get(id);
    if (takes && turn === this.#turn && request?.turn === turn) {
      return ack.send(yield* this.#reply(id, input === undefined ? deny(SANDBOX_UNAVAILABLE) : allow(request.tool, input)));
    }
    if (request?.turn === turn) this.#pending.delete(id);
    ack.send('unknown');
  }
}
