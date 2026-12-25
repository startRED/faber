// What reading remembers across the notifications of one thread: its usage, the running turn and the commands left behind.
import type { DoneEvent } from '../contract.ts';
import { at, isObject, str, uint } from '../json.ts';
import { filled, int } from './fields.ts';

/** The thread's token counts, as `thread/tokenUsage/updated` reports them in `total`. */
export interface Totals {
  readonly input: number;
  readonly cached: number;
  /** Missing on versions that do not count cache writes. */
  readonly written?: number;
  readonly output: number;
}
const NOTHING: Totals = { input: 0, cached: 0, output: 0 };

const written = (now: Totals, base: Totals): number | undefined => {
  if (now.written === undefined || base.written === undefined) return undefined;
  return now.written >= base.written ? now.written - base.written : undefined;
};
export const since = (now: Totals, base: Totals): Totals => {
  const creation = written(now, base);
  return {
    input: Math.max(0, now.input - base.input),
    cached: Math.max(0, now.cached - base.cached),
    output: Math.max(0, now.output - base.output),
    ...(creation === undefined ? {} : { written: creation }),
  };
};

/** What the running turn cost so far. */
export interface TurnCost {
  usd: number;
  priced: boolean;
  /** A part of the turn could not be priced or counted. */
  incomplete: boolean;
  /** The prompt of the latest request, which decides its price tier. */
  prompt?: number;
}
/** What the turn's subagents used, which Codex counts in their own threads. */
export interface SubagentUse {
  total: Totals;
  usd?: number;
  incomplete: boolean;
}
const noCost = (): TurnCost => ({ usd: 0, priced: false, incomplete: false });
const noUse = (): SubagentUse => ({ total: NOTHING, incomplete: false });

export interface CodexTurnState {
  /** The messages that already streamed, so one that arrives whole is still shown and never twice. */
  readonly streamed: Set<string>;
  /** The thread's usage so far. Undefined until an update says it (a resumed thread gets one before its first turn). */
  total?: Totals;
  /** `total` when the current turn started. */
  base?: Totals;
  model: string;
  cost: TurnCost;
  /** User messages seen in the turn: the first is its own prompt, any later one was steered in. */
  users: number;
  plan?: { readonly id: string; readonly text: string };
  /** The tools under way that let a silent turn be probed: a tool server's call or a command. */
  readonly probes: Map<string, 'mcp' | 'command'>;
  readonly commands: NativeCommands;
  subagents: SubagentUse;
}

/** A thread that starts empty has used nothing yet; a resumed one learns its total from the update that comes first. */
export const turnState = (resumed: boolean, model = ''): CodexTurnState => ({
  streamed: new Set(),
  ...(resumed ? {} : { total: { ...NOTHING, written: 0 } }),
  model,
  cost: noCost(),
  users: 0,
  probes: new Map(),
  commands: { items: new Map(), unknown: false },
  subagents: noUse(),
});

export const startTurnUsage = (state: CodexTurnState): void => {
  delete state.plan;
  if (state.total) state.base = state.total;
  else delete state.base;
  state.cost = noCost();
  state.users = 0;
  state.subagents = noUse();
};

/** A subagent's turn ended: what it used counts for the turn of the conversation that started it. */
export const addSubagent = (state: CodexTurnState, done: DoneEvent): void => {
  const { total, usd, incomplete } = state.subagents;
  state.subagents = {
    total: {
      input: total.input + done.inputTokens,
      output: total.output + done.outputTokens,
      cached: total.cached + done.cacheReadTokens,
      written: (total.written ?? 0) + done.cacheWriteTokens,
    },
    incomplete: incomplete || done.incomplete || done.costTotalUsd === undefined,
  };
  const cost = done.costTotalUsd === undefined ? usd : (usd ?? 0) + done.costTotalUsd;
  if (cost !== undefined) state.subagents.usd = cost;
};

// ------------------------------------------------------------------------------------------- commands Codex runs by itself

/**
 * The commands whose process may still run. The value is Codex's own terminal handle, which is opaque: its exit also needs
 * the proof of the server's process tree. Undefined while it named none.
 */
export interface NativeCommands {
  readonly items: Map<string, string | undefined>;
  /** A command without an id: what it left can never be told. */
  unknown: boolean;
}

export const terminalOf = (item: unknown): string | undefined => {
  const process = at(item, 'processId');
  return filled(process) ?? uint(process)?.toString();
};
const isCommand = (item: unknown): boolean => at(item, 'type') === 'commandExecution';

/** Whether the item yielded to the agent while its process is still running. */
export const pendingExit = (commands: NativeCommands, item: unknown): boolean => {
  if (!isCommand(item) || int(at(item, 'exitCode')) !== undefined) return false;
  const id = str(at(item, 'id'));
  return at(item, 'processId') !== null || (id !== undefined && commands.items.get(id) !== undefined);
};

export const trackCommand = (commands: NativeCommands, message: unknown): void => {
  const item = at(message, 'params', 'item');
  if (!isObject(item) || !isCommand(item)) return;
  const id = filled(item['id']);
  if (id === undefined) {
    commands.unknown = true;
    return;
  }
  const process = terminalOf(item);
  const method = at(message, 'method');
  if (method === 'item/started') {
    commands.items.set(id, process);
  } else if (method === 'item/completed') {
    if (int(item['exitCode']) !== undefined) commands.items.delete(id);
    else if (process !== undefined) commands.items.set(id, process);
    else if (at(item, 'processId') !== null) commands.unknown = true;
    else if (commands.items.get(id) === undefined) commands.items.delete(id);
  }
};

export const commandsUnknown = (commands: NativeCommands): boolean =>
  commands.unknown || [...commands.items.values()].some((process) => process !== undefined);
export const commandsPending = (commands: NativeCommands): boolean => commands.items.size > 0 || commands.unknown;

/** The commands a stop can name to the server. */
export const stoppable = (commands: NativeCommands): readonly { readonly item: string; readonly process: string }[] =>
  [...commands.items].flatMap(([item, process]) => (process === undefined ? [] : [{ item, process }]));

export const confirmGone = (commands: NativeCommands, item: string, process: string): void => {
  if (commands.items.get(item) === process) commands.items.delete(item);
};
