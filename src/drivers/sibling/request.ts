// What one call of the conversation tool asks for. A call that says two things, or a wrong one, is refused in words its agent can
// act on, so a typo never starts a second conversation.
import { RUNNABLE } from '../../core/model.ts';
import { type Asked, KINDS, LEVELS, SCOPES } from '../../core/route.ts';
import { field, isRecord } from '../../lib/json.ts';
import { charCount, takeChars, trim } from '../../lib/text.ts';
import type { Role, Vendor } from '../../shared/model.ts';
import { requestedSkills } from '../helper.ts';
import { refuse } from '../progress/common.ts';

/** The most of a conversation's latest answer a read returns, and of a message an ask carries. */
export const MAX_READ = 4000;
/** The default and maximum number of conversations returned by one list call. */
export const LIST_PAGE_SIZE = 12;
/** The most conversations one read takes. */
const MAX_READ_MANY = 5;
/** The most of `next` a compaction or a clear carries. */
const MAX_NEXT = 8000;

/** The work a started conversation does, in the words of a helper's piece: with no model named, Auto's table picks from it. */
export interface Work {
  readonly kind: (typeof KINDS)[number];
  readonly difficulty: (typeof LEVELS)[number];
  readonly scope: (typeof SCOPES)[number];
}
/** The starting conversation's own model choice, Auto on the brief, or this AI at its default model. */
export type Ai = 'same' | 'auto' | { readonly named: Vendor };

export type Request =
  | {
      readonly type: 'start';
      readonly title: string;
      readonly brief: string;
      readonly ai: Ai;
      readonly model: string | null;
      readonly effort: string | null;
      readonly work: Work | null;
      readonly keepGoing: boolean;
      readonly step: string | null;
      readonly skills: readonly string[];
    }
  | { readonly type: 'read'; readonly id: string }
  /** Without `from`, the newest `limit` messages. */
  | { readonly type: 'readMessages'; readonly id: string | null; readonly from: number | null; readonly limit: number; readonly offset: number }
  | { readonly type: 'readHeaders'; readonly id: string | null; readonly from: number; readonly limit: number; readonly role: Role | null }
  | {
      readonly type: 'readSteps';
      readonly id: string | null;
      /** Null: the newest message. */
      readonly from: number | null;
      readonly limit: number;
      readonly offset: number;
      readonly tool: string | null;
      readonly failedOnly: boolean;
    }
  | { readonly type: 'commandResults'; readonly id: string | null; readonly tool: string | null; readonly limit: number; readonly runningOnly: boolean }
  | { readonly type: 'workspace' }
  /** Several conversations in one call, so reading five reports costs the agent one step. */
  | { readonly type: 'readMany'; readonly ids: readonly string[] }
  | { readonly type: 'list'; readonly offset: number; readonly limit: number }
  | { readonly type: 'ask'; readonly id: string; readonly message: string }
  | { readonly type: 'archive'; readonly id: string | null }
  | { readonly type: 'stop'; readonly id: string }
  | { readonly type: 'resume'; readonly id: string; readonly message: string | null }
  | { readonly type: 'wait'; readonly on: readonly string[]; readonly note: string | null }
  | { readonly type: 'context' }
  | { readonly type: 'compact'; readonly next: string | null }
  | { readonly type: 'clear'; readonly next: string };

const known = <T extends string>(value: unknown, list: readonly T[], usual: T): T => list.find((one) => one === value) ?? usual;
/** Null when none of the three is stated; a word that is not one of the known ones reads as the usual one. */
export const workOf = (input: unknown): Work | null => {
  const [kind, difficulty, scope] = [field(input, 'kind'), field(input, 'difficulty'), field(input, 'scope')];
  if (kind === undefined && difficulty === undefined && scope === undefined) return null;
  return { kind: known(kind, KINDS, 'code'), difficulty: known(difficulty, LEVELS, 'medium'), scope: known(scope, SCOPES, 'tight') };
};
/** The same work as a verdict the table reads: stated by the agent that hands it out, so never in doubt. */
export const askedOf = ({ kind, difficulty, scope }: Work): Asked => ({ kind, difficulty, check: 'glance', scope, confidence: 1 });

export const parseAi = (name: string): Ai => {
  if (name === 'same' || name === 'auto') return name;
  const named = name === 'antigravity' ? 'gemini' : RUNNABLE.find((vendor) => vendor === name);
  return named ? { named } : refuse('ai is not one of same, auto, claude, codex or antigravity');
};

/** One call's fields, read with the refusals they share. */
function reader(input: unknown) {
  const text = (key: string): string | null => {
    const value = field(input, key);
    return typeof value === 'string' && trim(value) !== '' ? trim(value) : null;
  };
  /** The key is there, even as null. */
  const present = (key: string): boolean => field(input, key) !== undefined;
  const provided = (key: string): boolean => (field(input, key) ?? null) !== null;
  const need = (key: string, why: string): string => text(key) ?? refuse(why);
  const number = (key: string, usual: number | null, min: number, max: number, why: string): number => {
    if (usual !== null && !provided(key)) return usual;
    const value = field(input, key);
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : refuse(why);
  };
  return {
    text,
    present,
    provided,
    need,
    number,
    /** Refused when stated and empty; null when not stated. */
    given: (key: string, why: string): string | null => (provided(key) ? need(key, why) : null),
    /** As `given`, where a null counts as stated. */
    stated: (key: string, why: string): string | null => (present(key) ? need(key, why) : null),
    flag: (key: string, why: string): boolean => {
      const value = field(input, key) ?? false;
      return typeof value === 'boolean' ? value : refuse(why);
    },
    offset: (): number => number('offset', 0, 0, Number.MAX_SAFE_INTEGER, 'offset must be a nonnegative number'),
    /** Whether the call states anything beside these. */
    beside: (keys: readonly string[]): boolean => isRecord(input) && Object.entries(input).some(([key, value]) => value !== null && !keys.includes(key)),
    list: (key: string, notList: string, notIds: string): string[] => {
      const value = field(input, key);
      if (!Array.isArray(value)) return refuse(notList);
      return value.map((one: unknown) => (typeof one === 'string' && trim(one) !== '' ? trim(one) : refuse(notIds)));
    },
  };
}
type Reader = ReturnType<typeof reader>;
const NO_ID = 'id must name a conversation';
const ANY = Number.MAX_SAFE_INTEGER;

const commandResults = (r: Reader): Request => {
  if (r.beside(['action', 'id', 'tool', 'limit', 'runningOnly']) || (r.provided('tool') && r.provided('limit'))) {
    refuse('command_results takes one conversation id and an execution id or list limit');
  }
  const id = r.given('id', NO_ID);
  const tool = r.given('tool', 'tool must be a recorded execution id');
  const limit = tool === null ? r.number('limit', 10, 1, 20, 'command results limit must be from 1 to 20') : 1;
  return { type: 'commandResults', id, tool, limit, runningOnly: r.flag('runningOnly', 'runningOnly must be a boolean') };
};
const headers = (r: Reader, input: unknown): Request => {
  if (r.beside(['action', 'id', 'from', 'limit', 'role'])) refuse('headers take one id, from, limit, and role');
  const from = r.number('from', 1, 1, ANY, 'from starts at 1');
  const limit = r.number('limit', 20, 1, 100, 'header limit must be from 1 to 100');
  const role = field(input, 'role') ?? null;
  if (role !== null && role !== 'user' && role !== 'assistant') return refuse('role must be user or assistant');
  return { type: 'readHeaders', id: r.given('id', NO_ID), from, limit, role };
};
const list = (r: Reader): Request => {
  if (r.provided('from') || r.provided('tool')) refuse('list pages use offset and limit');
  const limit = r.number('limit', LIST_PAGE_SIZE, 1, LIST_PAGE_SIZE, `list limit must be from 1 to ${LIST_PAGE_SIZE}`);
  return { type: 'list', offset: r.offset(), limit };
};
/** The messages of a conversation by number, or the tools one of them used. */
const numbered = (r: Reader, action: string | null): Request => {
  const steps = action === 'steps';
  if ((!steps && action !== 'read') || r.present('ids')) refuse('numbered reads require action read or steps and at most one id');
  const from = r.provided('from') ? r.number('from', null, 1, ANY, 'from must be a message number starting at 1') : null;
  const limit = steps ? r.number('limit', 10, 1, 50, 'limit must be from 1 to 50') : r.number('limit', 1, 1, 10, 'limit must be from 1 to 10');
  const offset = r.offset();
  const id = r.stated('id', NO_ID);
  if (steps) {
    if (r.provided('tool') && ['limit', 'offset', 'failedOnly'].some(r.provided)) refuse('ask for one tool or a page of steps');
    const tool = r.given('tool', 'tool must be a recorded tool id');
    return { type: 'readSteps', id, from, limit, offset, tool, failedOnly: r.flag('failedOnly', 'failedOnly must be a boolean') };
  }
  if (r.provided('tool')) refuse('use action steps to read a tool');
  if (r.provided('offset') && limit !== 1) refuse('offset can only be used for one message');
  return { type: 'readMessages', id, from, limit, offset };
};
const read = (r: Reader): Request => {
  if (!r.present('ids')) return { type: 'read', id: r.need('id', 'read needs an id') };
  const ids = r.list('ids', 'ids must be a list of ids', 'ids must contain ids');
  if (ids.length === 0) refuse('read needs an id');
  if (ids.length > MAX_READ_MANY) refuse(`read takes at most ${MAX_READ_MANY} ids at once`);
  return { type: 'readMany', ids };
};
/** What survives word for word is never cut: one too long is refused, so the agent can shorten it. */
const bounded = (next: string): string =>
  charCount(next) <= MAX_NEXT ? next : refuse(`next is longer than ${MAX_NEXT} characters: shorten it, or write the details to a file and name the file in next`);
const start = (r: Reader, input: unknown): Request => {
  const [id, brief] = [r.text('id'), r.text('brief')];
  if (id !== null) return brief === null ? { type: 'read', id } : refuse('pass either an id to read or a title and brief to start, not both');
  if (brief === null) return refuse('the brief was empty');
  return {
    type: 'start',
    title: takeChars(r.text('title') ?? 'A piece of work', 60),
    brief,
    ai: parseAi(r.text('ai') ?? 'same'),
    model: r.stated('model', 'model must be a nonempty name'),
    effort: r.stated('effort', 'effort must be low, medium or high'),
    work: workOf(input),
    keepGoing: field(input, 'keep_going') === true,
    step: r.text('step'),
    skills: requestedSkills(input) ?? [],
  };
};

/** Reads a call. Without an action, a brief starts and an id reads. Throws `Refused`. */
export const request = (input: unknown): Request => {
  const r = reader(input);
  const action = r.text('action');
  if (action === 'workspace') return r.beside(['action']) ? refuse('workspace reads only the current conversation and takes no other arguments') : { type: 'workspace' };
  if (action === 'command_results') return commandResults(r);
  if (r.provided('runningOnly')) refuse('runningOnly can only be used with action command_results');
  if (action === 'headers') return headers(r, input);
  if (r.provided('role')) refuse('role can only be used with action headers');
  if (r.provided('failedOnly') && action !== 'steps') refuse('failedOnly can only be used with action steps');
  if (action === 'list') return list(r);
  if (action === 'steps' || ['from', 'limit', 'offset', 'tool'].some(r.provided)) return numbered(r, action);
  switch (action) {
    case 'archive':
      return { type: 'archive', id: r.stated('id', 'archive needs a valid id or no id') };
    case 'stop':
      return { type: 'stop', id: r.need('id', 'stop needs an id') };
    case 'resume': {
      const message = r.stated('message', 'the message was empty');
      return { type: 'resume', id: r.need('id', 'resume needs an id'), message };
    }
    case 'wait':
      return { type: 'wait', on: r.present('on') ? r.list('on', 'on must be a list of ids', 'on must contain ids') : [], note: r.text('note') };
    case 'context':
      return { type: 'context' };
    case 'compact': {
      const next = r.text('next');
      return { type: 'compact', next: next === null ? null : bounded(next) };
    }
    case 'clear':
      return { type: 'clear', next: bounded(r.need('next', 'clear needs next: the handoff note your fresh context starts from')) };
    case 'ask': {
      const id = r.need('id', 'ask needs the id of the conversation to ask');
      return { type: 'ask', id, message: takeChars(r.need('message', 'the message was empty'), MAX_READ) };
    }
    case 'read':
      return read(r);
    case 'start':
    case null:
      return start(r, input);
    default:
      return refuse('the action is not one of start, read, headers, steps, command_results, workspace, list, ask, stop, resume, wait, archive, context, compact or clear');
  }
};
