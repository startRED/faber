// One stream-json line of Claude Code as events of the engine. Its JSON is loosely typed, so every field is read
// defensively, and a line that carries nothing the app shows gives no events.
import { familyOf } from '../../core/budget.ts';
import { claudeSignals } from '../../core/signals.ts';
import { type AdvertisedCommand, type EngineEvent, native, type Reported, type Seen } from '../contract.ts';
import { at, isObject, list, num, str, text, uint } from '../json.ts';
import { jsonPart, parts } from '../pending/content.ts';
import { byteLength, take, trim } from '../text.ts';
import { toolLabel } from './faber_server.ts';
import { promptTokens, resultEvents } from './usage.ts';

/** How a refused approval comes back as the tool's error: the text Faber answers with, and the older wording of the recordings. */
export const DECLINED = ['The user declined.', 'The user denied'] as const;

/** The built-in commands that would change what Faber controls, manage the CLI or spend money. */
const DENIED = new Set([
  'agents',
  'auto-mode-setup',
  'autocompact',
  'clear',
  'color',
  'config',
  'design-consent',
  'design-revoke',
  'doctor',
  'effort',
  'extra-usage',
  'fast',
  'focus',
  'heapdump',
  'import',
  'mcp',
  'model',
  'output-style',
  'reload-plugins',
  'reload-skills',
  'rename',
  'ultrareview',
  'usage-credits',
  'workflow-launch-exec',
]);

/** What is no news to the person: status pings, counters and bookkeeping Faber reads elsewhere. */
const QUIET = new Set([
  'control_request',
  'control_response',
  'keep_alive',
  'auth_status',
  'prompt_suggestion',
  'tool_progress',
  'tool_use_summary',
  'system/api_retry',
  'system/background_tasks_changed',
  'system/commands_changed',
  'system/files_persisted',
  'system/hook_progress',
  'system/hook_response',
  'system/hook_started',
  'system/post_turn_summary',
  'system/session_state_changed',
  'system/status',
  'system/task_notification',
  'system/task_progress',
  'system/task_started',
  'system/task_summary',
  'system/task_updated',
  'system/thinking_tokens',
  'system/ui_invalidate',
  'system/vcs_state_changed',
]);

export const blockText = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : list(content)
        .map((block) => text(at(block, 'text')))
        .join('');

/** The first line of an answer of the main agent. Outside a turn Faber sent, the CLI began that turn by itself. */
export const messageStarts = (msg: unknown): boolean =>
  at(msg, 'type') === 'stream_event' && at(msg, 'event', 'type') === 'message_start' && at(msg, 'parent_tool_use_id') === null;

// contract-request: `reported` belongs to src/projects/mcp_servers.ts (engine-projects/src/mcp_servers.rs).
const CONTROL = /\p{Cc}/u;
/** The servers a CLI lists, without Faber's own; a name or status too long or with control characters is left out. */
export const reported = (rows: readonly unknown[], field: string): Reported[] =>
  rows.slice(0, 256).flatMap((row) => {
    const name = str(at(row, 'name'));
    if (!name || name === 'faber' || byteLength(name) > 256 || CONTROL.test(name)) return [];
    const status = str(at(row, field));
    return [{ name, ...(status !== undefined && byteLength(status) <= 64 && !CONTROL.test(status) && { status }) }];
  });

/**
 * Skills are always offered. A built-in is offered unless it needs a terminal (the CLI names those) or is in `DENIED`, so a
 * new built-in or a plugin's command appears by itself.
 */
const commands = (msg: unknown, names: readonly unknown[]): AdvertisedCommand[] => {
  const skills = new Set(list(at(msg, 'skills')));
  const terminal = new Set(list(at(msg, 'terminal_slash_commands')));
  return names.flatMap((name) => {
    if (typeof name !== 'string' || name.startsWith('_')) return [];
    const skill = skills.has(name);
    return skill || (!DENIED.has(name) && !terminal.has(name)) ? [{ name, skill, note: null }] : [];
  });
};

const started = (msg: unknown): EngineEvent[] => {
  const [id, model] = [str(at(msg, 'session_id')), str(at(msg, 'model'))];
  const events: EngineEvent[] = [
    id !== undefined && model !== undefined
      ? { type: 'started', sessionId: id, model }
      : { type: 'error', message: 'Claude Code started without a session id.', fatal: false },
  ];
  const [names, servers, can] = [at(msg, 'slash_commands'), at(msg, 'mcp_servers'), at(msg, 'capabilities')];
  if (Array.isArray(names)) events.push({ type: 'commands', commands: commands(msg, names) });
  if (Array.isArray(servers)) events.push({ type: 'mcpServers', servers: reported(servers, 'status') });
  // What the CLI says it can do: a feature is read from this, never from the CLI's version.
  if (Array.isArray(can) && can.every((name) => typeof name === 'string')) events.push({ type: 'capabilities', names: can });
  return events;
};

const streamed = (msg: unknown): EngineEvent[] => {
  // A subagent's own words stream too: they are its work, never the answer, and they are kept from its finished messages.
  if (at(msg, 'parent_tool_use_id') !== null) return [];
  const event = at(msg, 'event');
  const delta = at(event, 'delta');
  switch (at(event, 'type')) {
    case 'message_delta':
      return at(delta, 'stop_reason') === 'end_turn' ? [{ type: 'settled' }] : [];
    case 'content_block_start':
      return at(event, 'content_block', 'type') === 'text' ? [{ type: 'break', finalAnswer: false }] : [];
    case 'content_block_delta':
      if (at(delta, 'type') === 'text_delta') return [{ type: 'text', text: text(at(delta, 'text')) }];
      return at(delta, 'type') === 'thinking_delta' ? [{ type: 'thinking', text: text(at(delta, 'thinking')) }] : [];
    default:
      return [];
  }
};

const NAMED_BLOCKS = ['text', 'thinking', 'redacted_thinking', 'tool_use'];
/**
 * A finished message. The main thread's text already arrived as deltas, so only its tool calls are new; a subagent's words
 * and calls name the agent call that started it.
 */
const assistant = (msg: unknown): EngineEvent[] => {
  const parent = str(at(msg, 'parent_tool_use_id'));
  const blocks = list(at(msg, 'message', 'content'));
  const kind = (block: unknown): string | undefined => str(at(block, 'type'));
  const words = blocks.flatMap((block): EngineEvent[] => {
    const said = text(at(block, 'text'));
    return parent !== undefined && kind(block) === 'text' && trim(said) !== '' ? [{ type: 'childWords', parent, text: said }] : [];
  });
  // A block of a kind Faber has no name for, such as a tool the model's server ran.
  const unknown = blocks.flatMap((block) => {
    const named = kind(block);
    return named === undefined || NAMED_BLOCKS.includes(named)
      ? []
      : [native('claude', `assistant/${named}`, str(at(block, 'id')), block)];
  });
  // What the main thread holds in its context. A response with no prompt is a synthetic one, not a reading.
  const used = parent === undefined ? promptTokens(at(msg, 'message', 'usage')) : 0;
  const calls = blocks
    .filter((block) => kind(block) === 'tool_use')
    .map((block): EngineEvent => {
      const name = text(at(block, 'name'));
      return {
        type: 'tool',
        id: text(at(block, 'id')),
        name: toolLabel(name) ?? name,
        input: at(block, 'input'),
        ...(parent !== undefined && { parent }),
      };
    });
  return [...words, ...unknown, ...(used > 0 ? [{ type: 'context', used } as const] : []), ...calls];
};

const toolResults = (msg: unknown): EngineEvent[] =>
  list(at(msg, 'message', 'content'))
    .filter((block) => at(block, 'type') === 'tool_result')
    .map((block) => {
      const ok = at(block, 'is_error') !== true;
      const words = blockText(at(block, 'content'));
      return {
        type: 'toolResult',
        id: text(at(block, 'tool_use_id')),
        ok,
        declined: !ok && DECLINED.some((d) => words.startsWith(d)),
        text: words,
        parts: parts(at(block, 'content'), jsonPart(at(msg, 'tool_use_result', 'structuredContent'))),
      };
    });

const limits = (msg: unknown): EngineEvent[] => {
  const info = at(msg, 'rate_limit_info');
  const windows = at(info, 'unifiedWindows');
  const events: EngineEvent[] = [];
  for (const window of isObject(windows) ? Object.keys(windows).sort() : []) {
    const [used, resetsAt] = [num(at(windows, window, 'utilization')), num(at(windows, window, 'resetsAt'))];
    if (used !== undefined && resetsAt !== undefined) events.push({ type: 'quota', window, used, resetsAt });
  }
  // A limit of one model family says nothing about the account, and its window may not be in the list: it is told as that
  // window, full until its reset.
  const [type, resets] = [str(at(info, 'rateLimitType')), num(at(info, 'resetsAt'))];
  if (type !== undefined && resets !== undefined && at(info, 'status') === 'rejected' && familyOf(type) && at(windows, type) === null) {
    events.push({ type: 'quota', window: type, used: 1, resetsAt: resets });
  }
  const signals = claudeSignals(msg);
  if (Object.keys(signals).length > 0) events.push({ type: 'signals', signals });
  return events;
};

const system = (msg: unknown, subtype: string | undefined): EngineEvent[] | undefined => {
  switch (subtype) {
    case 'init':
      return started(msg);
    case 'compact_boundary': {
      if (at(msg, 'parent_tool_use_id') !== null) return undefined;
      const after = uint(at(msg, 'compact_metadata', 'post_tokens'));
      return [{ type: 'compacted', ...(after !== undefined && { after }) }];
    }
    case 'task_notification': {
      const id = str(at(msg, 'tool_use_id'));
      return id === undefined ? undefined : [{ type: 'helperDone', id, ok: at(msg, 'status') === 'completed', text: text(at(msg, 'summary')) }];
    }
    default:
      return undefined;
  }
};

const known = (msg: unknown, type: string, subtype: string | undefined): EngineEvent[] | undefined => {
  switch (type) {
    case 'system':
      return system(msg, subtype);
    case 'stream_event':
      return streamed(msg);
    case 'assistant':
      return assistant(msg);
    case 'user':
      return toolResults(msg);
    case 'rate_limit_event':
      return limits(msg);
    case 'result':
      return resultEvents(msg);
    case 'control_request': {
      const request = at(msg, 'request');
      if (at(request, 'subtype') !== 'can_use_tool') return undefined;
      return [{ type: 'permission', requestId: text(at(msg, 'request_id')), tool: text(at(request, 'tool_name')), input: at(request, 'input') }];
    }
    default:
      return undefined;
  }
};

/** The events of one line. A kind Faber has no name for is shown as it came, unless it is known to be no news. */
export const parseClaudeMessage = (msg: unknown): EngineEvent[] => {
  const type = text(at(msg, 'type'));
  const subtype = str(at(msg, 'subtype'));
  const events = known(msg, type, subtype);
  if (events) return events;
  const kind = subtype === undefined ? type : `${type}/${subtype}`;
  return QUIET.has(kind) ? [] : [native('claude', kind, undefined, msg)];
};

const VERSION_MAX = 64;
const NAMES_MAX = 64;
const NAME_MAX = 128;
const cut = (said: string): string => take(said.replace(/\p{Cc}/gu, ''), NAME_MAX);
// contract-request: `cleanVersion` and `seenClaude` belong to src/core/sentinels.ts (engine-core/src/sentinels.rs).
/** A version as a tool prints it, kept only when it reads like one. */
export const cleanVersion = (said: string): string => {
  const version = trim(said);
  return version.length <= VERSION_MAX && /^[A-Za-z0-9._+-]+$/.test(version) ? version : '';
};
/** What the start report says loaded. `asked` says what Faber passed in this start. */
export const seenClaude = (init: unknown, asked: { readonly guide: boolean; readonly tools: boolean }): Seen => {
  const plugins = list(at(init, 'plugins')).map((plugin) => at(plugin, 'name'));
  const names = [...plugins, ...list(at(init, 'skills'))].filter((name): name is string => typeof name === 'string');
  const row = list(at(init, 'mcp_servers')).find((server) => at(server, 'name') === 'faber');
  return {
    vendor: 'claude',
    version: cleanVersion(text(at(init, 'claude_code_version'))),
    ...(asked.guide && { guide: names.slice(0, NAMES_MAX).map(cut) }),
    ...(asked.tools && { tools: row === undefined ? null : cut(str(at(row, 'status')) ?? '?') }),
  };
};
