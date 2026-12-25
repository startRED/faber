// What a project's agent tells the person about its own work, through three of Faber's tools: `plan`, the conversation's
// checklist; `status`, a few words of what it is doing now; and `wrap_up`, the closing box of a task, whose `done` also ends
// Keep going. Each call only writes down what it says: the engine stores it on the conversation or the reply, the screen draws
// it, and the call answers at once. Both CLIs call them like the other tools of Faber's server.
//
// Where Rust answered `Err(words)`, these throw `Refused` with the same words as its message; `canStart` answers them.
import { PLAN_DESCRIPTION, planSchema, STATUS_DESCRIPTION, statusSchema } from './progress/schema.ts';

export { firstSentence } from './text.ts';
export { Refused } from './progress/common.ts';
export { MAX_FILES, MAX_STEPS } from './progress/schema.ts';
export { type Finished, type Payload, Trailer } from './progress/trailer.ts';
export { status, STATUS_CHARS, wrapUp } from './progress/wrap_up.ts';
export { BAD_ID, DUPLICATE_ID, NO_EVIDENCE, NO_TEXT } from './progress/parts.ts';
export {
  BAD_BEFORE,
  BAD_FILE,
  BEHIND_MS,
  CYCLE,
  ECONOMY_LINE,
  estimate,
  mapBehind,
  type Noted,
  passed,
  plan,
  planNoted,
  SELF_WAIT,
  TOO_MANY_FILES,
  UNKNOWN_WAIT,
} from './progress/plan.ts';
export { canStart, checkLinked, keepWorkers, ready, RUNNING, wave, waveWhere } from './progress/wave.ts';
export type * from './progress/types.ts';

/** The names both drivers give the calls, whatever the CLI calls them. */
export const PLAN_TOOL = 'Plan';
export const STATUS_TOOL = 'Status';
export const WRAP_UP_TOOL = 'WrapUp';
export type ProgressTool = typeof PLAN_TOOL | typeof STATUS_TOOL | typeof WRAP_UP_TOOL;
/** The tools as Codex knows them, and as Faber's MCP server lists them to Claude Code. */
export const PLAN = 'plan';
export const STATUS = 'status';
export const WRAP_UP = 'wrap_up';
/** The tools as Claude Code names them: `mcp__<server>__<tool>`. */
export const CLAUDE_PLAN = 'mcp__faber__plan';
export const CLAUDE_STATUS = 'mcp__faber__status';
export const CLAUDE_WRAP_UP = 'mcp__faber__wrap_up';

/** The tools offered to new threads; legacy wrap_up calls are still accepted. */
export const codexTools = (): Record<string, unknown>[] => mcpTools().map((tool) => ({ type: 'function', ...tool }));
/** The tools offered to Claude Code. */
export const mcpTools = (): Record<string, unknown>[] => [
  { name: PLAN, description: PLAN_DESCRIPTION, inputSchema: planSchema() },
  { name: STATUS, description: STATUS_DESCRIPTION, inputSchema: statusSchema() },
];

const TOOLS = new Map<string, ProgressTool>([
  [PLAN, PLAN_TOOL],
  [STATUS, STATUS_TOOL],
  [WRAP_UP, WRAP_UP_TOOL],
]);
/** The name both drivers give a call of one of these tools, from the name Codex or the MCP server knows. */
export const toolOf = (name: string): ProgressTool | undefined => TOOLS.get(name);
/** The name both drivers give a call, from the name Claude Code knows. */
export const claudeTool = (name: string): ProgressTool | undefined => (name.startsWith('mcp__faber__') ? TOOLS.get(name.slice('mcp__faber__'.length)) : undefined);
