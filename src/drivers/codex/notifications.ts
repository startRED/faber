// Turns one `codex app-server` notification into engine events. Reads only; `state` is the thread's own memory.
import { NATIVE_PAYLOAD_BYTES } from './contract.ts';
import type { DoneEvent, EngineEvent } from './contract.ts';
import { appEvent, SUBAGENT, subagentTitle, toolInput, toolName, toolResult } from './items.ts';
import { at, bytes, filled, int, num, str, take, text, uint, valueText } from './json.ts';
import type { CodexRules } from './rules.ts';
import { pendingExit, since, startTurnUsage, trackCommand } from './turn-state.ts';
import type { CodexTurnState, Totals } from './turn-state.ts';

/** What reading needs of the rest of the engine. */
export type ReaderRules = Pick<CodexRules, 'reading' | 'tools'>;

/** Above this many tokens in one request, a price tier changes: a turn-sized count is only a lower bound. */
const SHORT_CONTEXT = 272_000;

export const parseCodexNotification = (message: unknown, state: CodexTurnState, rules: ReaderRules): EngineEvent[] => {
  trackCommand(state.commands, message);
  const left = pendingExit(state.commands, at(message, 'params', 'item'));
  return [...contextNews(message), ...readNotification(message, state, left, rules), ...commandNews(message, left)];
};

/** What the last request held (after a compaction, the size of what is left), against the model's window. */
const contextNews = (message: unknown): EngineEvent[] => {
  if (at(message, 'method') !== 'thread/tokenUsage/updated') return [];
  const usage = at(message, 'params', 'tokenUsage');
  const used = uint(at(usage, 'last', 'totalTokens')) ?? uint(at(usage, 'last', 'inputTokens'));
  if (used === undefined) return [];
  const window = uint(at(usage, 'modelContextWindow'));
  return [{ type: 'context', used, ...(window === undefined ? {} : { window }) }];
};

// ------------------------------------------------------------------------------------------------------------ command rows

const commandState = (item: unknown): 'stopped' | 'done' | 'failed' => {
  const status = at(item, 'status');
  const code = at(item, 'exitCode');
  if (status === 'interrupted') return 'stopped';
  return status === 'completed' && (code === null || code === 0) ? 'done' : 'failed';
};

export const commandNews = (message: unknown, left: boolean): EngineEvent[] => {
  const params = at(message, 'params');
  const method = at(message, 'method');
  const thread = str(at(params, 'threadId'));
  if (thread === undefined) return [];
  if (method === 'item/commandExecution/outputDelta') {
    const item = str(at(params, 'itemId'));
    const delta = str(at(params, 'delta'));
    if (item === undefined || delta === undefined) return [];
    const id = JSON.stringify([thread, item]);
    return [{ type: 'background', update: { kind: 'output', id, text: delta, capture: 'delta', sourceTruncated: false } }];
  }
  const item = at(params, 'item');
  const own = str(at(item, 'id'));
  if (at(item, 'type') !== 'commandExecution' || (method !== 'item/started' && method !== 'item/completed') || own === undefined) return [];
  const id = JSON.stringify([thread, own]);
  const events: EngineEvent[] = [];
  const command = str(at(item, 'command'));
  // Codex names an opaque terminal, not a process, and its native items have no published stop of their own.
  if (command !== undefined) events.push({ type: 'background', update: { kind: 'start', id, command, stoppable: false, turnEnded: false } });
  const ended = method === 'item/completed' && !left;
  const output = str(at(item, 'aggregatedOutput'));
  if (output !== undefined) {
    const capture = ended ? 'terminal' : 'snapshot';
    events.push({ type: 'background', update: { kind: 'output', id, text: output, capture, sourceTruncated: false } });
  }
  if (ended) events.push({ type: 'background', update: { kind: 'end', id, state: commandState(item) } });
  return events;
};

// --------------------------------------------------------------------------------------------------------------- the turn

const QUIET_PREFIXES = [
  'account/',
  'app/',
  'command/',
  'externalAgentConfig/',
  'fs/',
  'fuzzyFileSearch/',
  'hook/',
  'item/',
  'process/',
  'rawResponse',
  'remoteControl/',
  'skills/',
  'thread/',
  'windows',
];
const QUIET_NAMES = [
  // About the calls Faber itself makes, nothing the person can act on.
  'deprecationNotice',
  'mcpServer/startupStatus/updated',
  'serverRequest/resolved',
  'turn/completed',
  'turn/diff/updated',
  'turn/moderationMetadata',
  'turn/started',
];
/** No news to the person: pieces of words still being written, status, counters, and what Faber reads elsewhere. */
const quiet = (method: string): boolean =>
  // An automatic review is a decision taken for the person: that one is shown.
  !method.startsWith('item/autoApprovalReview/') &&
  (QUIET_NAMES.includes(method) || QUIET_PREFIXES.some((prefix) => method.startsWith(prefix)) || method.includes('elta'));

const nativeEvent = (method: string, params: unknown): EngineEvent => {
  const call = str(at(params, 'itemId')) ?? str(at(params, 'turnId'));
  const words = valueText(params);
  return {
    type: 'native',
    vendor: 'codex',
    kind: take(method, 80),
    payload: bytes(words) <= NATIVE_PAYLOAD_BYTES ? params : take(words, NATIVE_PAYLOAD_BYTES),
    ...(call === undefined ? {} : { call }),
  };
};

const readNotification = (message: unknown, state: CodexTurnState, left: boolean, rules: ReaderRules): EngineEvent[] => {
  const params = at(message, 'params');
  const method = text(at(message, 'method'));
  switch (method) {
    case 'item/agentMessage/delta': {
      state.streamed.add(text(at(params, 'itemId')));
      const delta = str(at(params, 'delta'));
      if (delta === undefined) return [{ type: 'error', message: 'Codex sent a message delta without text.', fatal: false }];
      return [{ type: 'text', text: delta }];
    }
    case 'item/reasoning/summaryTextDelta':
      return [{ type: 'thinking', text: text(at(params, 'delta')) }];
    case 'thread/compacted':
      return [{ type: 'compacted' }];
    case 'item/started':
      return itemStarted(at(params, 'item'), state, rules);
    case 'item/completed':
      return itemCompleted(at(params, 'item'), state, left, rules);
    case 'turn/started':
      startTurnUsage(state);
      return [];
    case 'thread/tokenUsage/updated':
      readUsage(at(params, 'tokenUsage'), state, rules);
      return [];
    case 'account/rateLimits/updated':
      return limits(message, rules);
    case 'account/updated':
      return signals(rules.reading.codexAccount(message));
    case 'turn/completed':
      return turnCompleted(at(params, 'turn'), state, rules);
    case 'error': {
      // A reconnect keeps this turn active. Its eventual completion reports whether the connection recovered.
      if (at(params, 'willRetry') === true) return [];
      return [{ type: 'error', message: str(at(params, 'error', 'message')) ?? take(valueText(params), 300), fatal: false }];
    }
    default:
      return method === '' || quiet(method) ? [] : [nativeEvent(method, params)];
  }
};

const itemStarted = (item: unknown, state: CodexTurnState, rules: ReaderRules): EngineEvent[] => {
  const kind = text(at(item, 'type'));
  const id = text(at(item, 'id'));
  switch (kind) {
    case 'plan':
    case 'contextCompaction':
    case 'reasoning':
    case 'collabAgentToolCall':
      return [];
    case 'agentMessage':
      return [{ type: 'break', finalAnswer: at(item, 'phase') === 'final_answer' }];
    case 'userMessage': {
      state.users += 1;
      // Our own tag echoed back says it for sure; without one, anything after the turn's first message does.
      const tag = filled(at(item, 'clientId'));
      if (tag !== undefined) return [{ type: 'injected', tag }];
      return state.users > 1 ? [{ type: 'injected' }] : [];
    }
    // A subagent the agent started reads as Claude Code's `Agent` call, so the screen shows one step for both CLIs.
    case 'subAgentActivity':
      if (at(item, 'kind') !== 'started') return [];
      return [{ type: 'tool', id, name: SUBAGENT, input: { description: subagentTitle(text(at(item, 'agentPath'))) } }];
    default:
      return [{ type: 'tool', id, name: toolName(kind, item, rules.tools), input: toolInput(kind, item) }];
  }
};

const itemCompleted = (item: unknown, state: CodexTurnState, left: boolean, rules: ReaderRules): EngineEvent[] => {
  const id = text(at(item, 'id'));
  if (left) return [{ type: 'toolDetached', id }];
  const words = text(at(item, 'text'));
  switch (at(item, 'type')) {
    // Codex compacted the thread, whoever asked (a `thread/compact/start` of Faber's or its own limit).
    case 'contextCompaction':
      return [{ type: 'compacted' }];
    case 'plan':
      if (words.trim() === '') return [];
      state.plan = { id, text: words };
      return [
        { type: 'break', finalAnswer: true },
        { type: 'text', text: words },
      ];
    case 'agentMessage':
      return words !== '' && !state.streamed.has(id) ? [{ type: 'text', text: words }] : [];
    // A subagent's end settles its call with its report (`Subagents`); the agent's waits on it are bookkeeping.
    case 'userMessage':
    case 'reasoning':
    case 'collabAgentToolCall':
    case 'subAgentActivity':
      return [];
    default: {
      const app = appEvent(item);
      return [toolResult(item, rules.reading), ...(app ? [app] : [])];
    }
  }
};

// ------------------------------------------------------------------------------------------------------- usage and limits

const readTotals = (total: unknown): Totals | undefined => {
  const input = uint(at(total, 'inputTokens'));
  const cached = uint(at(total, 'cachedInputTokens'));
  const output = uint(at(total, 'outputTokens'));
  const written = uint(at(total, 'cacheWriteInputTokens'));
  if (input === undefined || cached === undefined || output === undefined) return undefined;
  return { input, cached, output, ...(written === undefined ? {} : { written }) };
};
/** A total only grows: a smaller one is another count, and nothing may be measured against it. */
const shrank = (now: Totals, before: Totals): boolean =>
  now.input < before.input ||
  now.cached < before.cached ||
  now.output < before.output ||
  (now.written !== undefined && before.written !== undefined && now.written < before.written);

const readUsage = (usage: unknown, state: CodexTurnState, rules: ReaderRules): void => {
  const now = readTotals(at(usage, 'total'));
  const before = state.total;
  if (!now || (before && shrank(now, before))) {
    state.cost.incomplete = true;
    return;
  }
  state.total = now;
  if (state.base && before) priceRequest(since(now, before), uint(at(usage, 'last', 'inputTokens')), state, rules);
};

const priceRequest = (used: Totals, last: number | undefined, state: CodexTurnState, rules: ReaderRules): void => {
  if (used.input === 0 && used.output === 0) return;
  const cost = state.cost;
  if (used.input > 0) {
    const prompt = last !== undefined && last >= used.input ? last : used.input <= SHORT_CONTEXT ? used.input : undefined;
    if (prompt === undefined) delete cost.prompt;
    else cost.prompt = prompt;
  } else if (last !== undefined) {
    cost.prompt = last;
  }
  const prompt = cost.prompt ?? 0;
  // Without a request-sized reading, standard short-context rates are only a lower bound.
  if (prompt === 0 && (used.input > SHORT_CONTEXT || used.input === 0)) cost.incomplete = true;
  const price =
    used.written === undefined
      ? undefined
      : rules.reading.apiPriceForPrompt(state.model, used.input, used.output, used.cached, used.written, 0, prompt);
  if (price !== undefined) {
    cost.usd += price;
    cost.priced = true;
  } else if (state.model !== '') {
    cost.incomplete = true;
  }
};

/** Codex reports a limit window by its length; Faber names the ones it knows. */
const windowName = (minutes: number): string => {
  if (minutes === 300) return 'five_hour';
  return minutes === 10080 ? 'seven_day' : `${minutes}_minutes`;
};
const signals = (found: ReturnType<ReaderRules['reading']['codexAccount']>): EngineEvent[] =>
  Object.values(found).every((fact) => fact === undefined || fact === null) ? [] : [{ type: 'signals', signals: found }];

const limits = (message: unknown, rules: ReaderRules): EngineEvent[] => {
  const windows = ['primary', 'secondary'].flatMap((name): EngineEvent[] => {
    const window = at(message, 'params', 'rateLimits', name);
    const minutes = int(at(window, 'windowDurationMins'));
    const used = num(at(window, 'usedPercent'));
    const resetsAt = num(at(window, 'resetsAt'));
    if (minutes === undefined || used === undefined || resetsAt === undefined) return [];
    return [{ type: 'quota', window: windowName(minutes), used: used / 100, resetsAt }];
  });
  return [...windows, ...signals(rules.reading.codexSignals(message))];
};

// ----------------------------------------------------------------------------------------------------------- the turn's end

/**
 * Why a turn that did not complete ended, from the turn's own status, as a key; a generic one says the kind of failure the
 * turn's error names (`codexErrorInfo`, else its message).
 */
const ending = (turn: unknown, status: string, rules: ReaderRules): { readonly events: EngineEvent[]; readonly reason: string } => {
  const error = at(turn, 'error');
  const words = str(at(error, 'message'));
  const { fromCodex, fromText, reason, failureReason } = rules.reading;
  const kind = fromCodex(at(error, 'codexErrorInfo')) ?? (words === undefined ? undefined : fromText(words));
  // A plan limit Codex names in its own word goes to the quota recovery, whatever its message says.
  const limit = at(error, 'codexErrorInfo') === 'usageLimitExceeded';
  return {
    events: status === 'completed' ? [] : [{ type: 'reason', key: reason(failureReason(status, undefined), kind) }],
    reason: `${limit ? 'usage_limit_reached: ' : ''}${words ?? status}`,
  };
};

const turnCompleted = (turn: unknown, state: CodexTurnState, rules: ReaderRules): EngineEvent[] => {
  const status = text(at(turn, 'status'));
  const plan = state.plan;
  delete state.plan;
  const { events, reason } = ending(turn, status, rules);
  const approval: EngineEvent[] =
    plan && status === 'completed'
      ? [{ type: 'permission', requestId: `plan:${plan.id}`, tool: 'ExitPlanMode', input: { plan: plan.text } }]
      : [];
  return [...approval, ...events, doneEvent(state, status === 'completed', reason)];
};

/**
 * The turn's usage is the thread's total now minus its total when the turn started. With no start to measure from, the turn
 * reports no usage (and says so) rather than the whole thread.
 */
const doneEvent = (state: CodexTurnState, ok: boolean, reason: string): DoneEvent => {
  const used = state.total && state.base ? since(state.total, state.base) : undefined;
  const sub = state.subagents;
  return {
    type: 'done',
    ok,
    reason,
    ...(state.cost.priced ? { costTotalUsd: state.cost.usd + (sub.usd ?? 0) } : {}),
    inputTokens: (used?.input ?? 0) + sub.total.input,
    outputTokens: (used?.output ?? 0) + sub.total.output,
    cacheReadTokens: (used?.cached ?? 0) + sub.total.cached,
    cacheWriteTokens: (used?.written ?? 0) + (sub.total.written ?? 0),
    cacheWrite1hTokens: 0,
    incomplete: used?.written === undefined || state.cost.incomplete || sub.incomplete,
  };
};
