// What a finished turn of Claude Code used, and what fills the context.
import { fromText, planLimit, reason } from '../../core/failure.ts';
import type { ContextPart, EngineEvent } from '../contract.ts';
import { at, isObject, list, num, str, text, uint } from '../json.ts';
import { failureReason } from '../pending/failure.ts';

const count = (v: unknown, key: string): number => uint(at(v, key)) ?? 0;
const PROMPT = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];
const MODEL_PROMPT = ['inputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens'];
const sum = (v: unknown, keys: readonly string[]): number => keys.reduce((total, key) => total + count(v, key), 0);
/** The prompt of one response, the part read from the cache included. */
export const promptTokens = (usage: unknown): number => sum(usage, PROMPT);

/**
 * How long this turn's cache writes stay warm: an hour when the 1-hour bucket was written, else five minutes when only the
 * 5-minute one was. Undefined when neither is named. Mixed buckets count as the long one: the main conversation wrote it.
 */
export const cacheWarmSecs = (usage: unknown): number | undefined => {
  const cache = at(usage, 'cache_creation');
  if (count(cache, 'ephemeral_1h_input_tokens') > 0) return 3600;
  return count(cache, 'ephemeral_5m_input_tokens') > 0 ? 300 : undefined;
};

const PARTS = ['ctx.part.system', 'ctx.part.tools', 'ctx.part.files', 'ctx.part.conversation', 'ctx.part.other'] as const;
const partOf = (name: string): (typeof PARTS)[number] => {
  if (name.includes('message')) return 'ctx.part.conversation';
  if (name.includes('tool')) return 'ctx.part.tools';
  if (name.includes('memory') || name.includes('file')) return 'ctx.part.files';
  return ['system', 'agent', 'skill', 'command'].some((word) => name.includes(word)) ? 'ctx.part.system' : 'ctx.part.other';
};
/**
 * What fills the context, from the answer to `get_context_usage`. Free room, the compaction buffer and deferred tools hold
 * nothing; a category Faber does not know counts as other, so the parts always add up to what Claude Code counted.
 */
export const contextParts = (usage: unknown): ContextPart[] => {
  const sums = new Map<string, number>();
  for (const category of list(at(usage, 'categories'))) {
    const name = text(at(category, 'name')).toLowerCase();
    const kind = str(at(category, 'kind'));
    const held = kind === undefined ? !name.includes('free') && !name.includes('buffer') : kind === 'used';
    if (!held || at(category, 'isDeferred') === true) continue;
    const part = partOf(name);
    sums.set(part, (sums.get(part) ?? 0) + count(category, 'tokens'));
  }
  return PARTS.map((key) => ({ key, tokens: sums.get(key) ?? 0 })).filter((part) => part.tokens > 0);
};

/** A denied request nobody could answer: kept for the person, never allowed on its own. */
const parked = (denial: unknown): EngineEvent => ({
  type: 'parked',
  toolUseId: text(at(denial, 'tool_use_id')),
  tool: text(at(denial, 'tool_name')),
  input: at(denial, 'tool_input'),
});

const doneReason = (msg: unknown, ok: boolean): string => {
  const errors = at(msg, 'errors');
  if (Array.isArray(errors) && errors.length > 0) return errors.filter((e) => typeof e === 'string').join(' ');
  // A plan limit can arrive as a "success" flagged as an error, its words only in `result`: they are kept, so the limit is
  // still recognised as one.
  const result = str(at(msg, 'result'));
  if (result !== undefined && !ok && planLimit(result)) return result;
  return str(at(msg, 'terminal_reason')) ?? text(at(msg, 'subtype'));
};

/**
 * A finished turn. `usage` describes the main response only, while `modelUsage` adds the sub-model work of the same turn, so
 * a turn whose `modelUsage` prompt is larger is marked incomplete; its cost stays valid.
 */
export const resultEvents = (msg: unknown): EngineEvent[] => {
  const usage = at(msg, 'usage');
  const prompt = promptTokens(usage);
  const byModel = at(msg, 'modelUsage');
  const names = isObject(byModel) ? Object.keys(byModel).sort() : [];
  const models = names.map((name) => ({ model: at(byModel, name), prompt: sum(at(byModel, name), MODEL_PROMPT) }));
  // The window of the model that did most of the turn's work: the main thread's, not a sub-model's.
  const main = models.reduce<(typeof models)[number] | undefined>((best, m) => (best && best.prompt > m.prompt ? best : m), undefined);
  const window = uint(at(main?.model, 'contextWindow'));
  const warm = cacheWarmSecs(usage);
  const total = num(at(msg, 'total_cost_usd'));
  // An aborted turn reports a total of 0 and an empty usage: no counters, which is not a cost of 0.
  const counters = (total !== undefined && total > 0) || prompt + count(usage, 'output_tokens') > 0;
  const ok = at(msg, 'subtype') === 'success' && at(msg, 'is_error') !== true;
  const events: EngineEvent[] = [];
  if (window !== undefined) events.push({ type: 'context', window });
  if (warm !== undefined) events.push({ type: 'cacheWarm', secs: warm });
  events.push(...list(at(msg, 'permission_denials')).map(parked));
  if (!ok) {
    const words = [...list(at(msg, 'errors')), at(msg, 'result')].filter((e) => typeof e === 'string').join(' ');
    events.push({ type: 'reason', key: reason(failureReason(str(at(msg, 'terminal_reason')), str(at(msg, 'subtype'))), fromText(words)) });
  }
  events.push({
    type: 'done',
    ok,
    reason: doneReason(msg, ok),
    ...(counters && total !== undefined && { costTotalUsd: total }),
    inputTokens: prompt,
    outputTokens: count(usage, 'output_tokens'),
    cacheReadTokens: count(usage, 'cache_read_input_tokens'),
    cacheWriteTokens: count(usage, 'cache_creation_input_tokens'),
    cacheWrite1hTokens: count(at(usage, 'cache_creation'), 'ephemeral_1h_input_tokens'),
    incomplete: models.reduce((all, m) => all + m.prompt, 0) > prompt,
  });
  return events;
};
