// Claude Code: one long-lived `claude -p` process per conversation, spoken to in stream-json over stdio.
//
// - `claude/launch.ts`, `args.ts`, `deny.ts`, `world.ts`: what a start is asked to be, and its command line.
// - `claude/reader.ts`, `usage.ts`: one line of the CLI as events of the engine. No state.
// - `claude/driver.ts`: the conversation as a state machine, with no process, timer or file of its own.
// - `claude/session.ts`: the process, the queue and the clock around it.
export type { GuardedCopy, PermissionChecks, SandboxCli } from './claude/approvals.ts';
export { ASIDE_FORKED, ASIDE_TOOLS, claudeArgs, claudeForkArgs, leanEnv } from './claude/args.ts';
export { fullAccessDeny, toolDeny } from './claude/deny.ts';
export type { Definitions, Helper, ServerParts, Tools } from './claude/faber_server.ts';
export { listHooks } from './claude/hooks.ts';
export { COMPACT_FOCUS } from './claude/input.ts';
export {
  autocompactTokens,
  type ClaudeFlags,
  type ClaudeLaunch,
  flagsFromHelp,
  NO_TOOLS,
  offersServers,
  offersTools,
  permissionMode,
  supportsFork,
  type ToolDelivery,
} from './claude/launch.ts';
export { parseClaudeMessage } from './claude/reader.ts';
export { type ClaudeOptions, type Fork, type Spawner, startClaude, startClaudeFork, startClaudeInCopy } from './claude/session.ts';
export { cacheWarmSecs, contextParts } from './claude/usage.ts';
export type { ClaudeWords, ClaudeWorld, PermissionPaths } from './claude/world.ts';
