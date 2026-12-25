// contract-request: this file goes away when src/core has conversation_state.ts, proof.ts and results.ts; the imports of row.ts
// then point there. Until that lane lands, the store needs these to build its list.
import type { Conversation, EndKind, Message, Outcome, Plan, ReplyState, Results, RunStateName, Status, ToolUse, VendorCost, WrapUp } from '../shared/model.ts';
import { isBlank, lines, takeChars, trim, trimEnd, words } from '../lib/text.ts';

/** Where a conversation stands: the one set of states the sidebar, the running list and the command line all use. */
export type State = RunStateName;

// contract-request: the flags of `model::Conversation` that are never saved are missing from src/shared/model.ts.
export type Live = Conversation & { compacting?: boolean; stopped?: boolean };

/** The conclusion's outcome: the one the agent named, else what an older box meant (`done`, or a question for the person). */
export function outcomeOf(w: WrapUp): Outcome | null {
  if (w.outcome) return w.outcome;
  if (w.done) return 'done';
  return w.ask !== undefined && w.actions?.length ? 'needsYou' : null;
}

/** A closing box still waiting for the person's answer. */
export function asks(w: WrapUp): boolean {
  return !w.done && w.ask !== undefined && (w.actions?.length ?? 0) > 0 && w.answered === undefined;
}

/**
 * The truth about how the last turn ended, whether or not the conversation was archived or queued. A turn whose process
 * exited without an error is not a conclusion: the end is `done` only when the agent concluded it (a plain answer in a chat
 * is its own conclusion), and `unconcluded` otherwise. Null while the reply still streams, or when no reply is last.
 */
export function resultKind(c: Conversation): EndKind | null {
  const reply = c.messages.at(-1);
  if (!reply || reply.role !== 'assistant' || reply.status === 'streaming') return null;
  const outcome = reply.wrapUp ? outcomeOf(reply.wrapUp) : null;
  if (reply.error !== undefined || reply.status === 'error') return 'failed';
  if (reply.closed) return 'interrupted';
  if (
    (reply.halt !== undefined && reply.halt !== 'reason.keepGoing.done' && reply.halt !== 'reason.keepGoing.silent') ||
    unansweredQuestion(reply) ||
    reply.checks?.state === 'needsYou' ||
    (reply.wrapUp !== undefined && asks(reply.wrapUp)) ||
    ((outcome === 'blocked' || outcome === 'needsYou') && reply.wrapUp !== undefined && reply.wrapUp.answered === undefined)
  ) {
    return 'needsYou';
  }
  const unconcluded =
    reply.status === 'stopped' ||
    reply.halt === 'reason.keepGoing.silent' ||
    (freshPlan(c)?.steps.some((s) => s.state !== 'done') ?? false) ||
    (needsConclusion(c) && outcome !== 'done') ||
    (outcome !== null && outcome !== 'done') ||
    (reply.wrapUp !== undefined && outcome === null) ||
    // A project turn that ended with no words and no conclusion has nothing a person can read as its answer.
    (c.area === 'project' && trim(reply.text) === '' && outcome === null);
  return unconcluded ? 'unconcluded' : 'done';
}

const lastReply = (c: Conversation): Message | undefined => c.messages.findLast((m) => m.role === 'assistant');

/**
 * Where the conversation stands now, from what is stored and whether a turn runs (`busy`). The one answer the sidebar, the
 * running list, another agent's read and the command line share.
 */
export function runState(c: Live, busy: boolean): State {
  return runStateWithActivity(c, busy || (c.compacting ?? false));
}

const queueWaits = (c: Conversation): boolean => c.queued?.some((q) => !q.held) ?? false;

function runStateWithActivity(c: Conversation, active: boolean): State {
  const last = lastReply(c);
  if (last?.permissions?.length) return 'waiting';
  // Its copy is still being made: the brief follows it.
  if (c.messages.length === 0) return 'working';
  if (active || queueWaits(c) || last?.status === 'streaming') return c.stuck ? 'stuck' : 'working';
  if (!last) return 'unconcluded';
  if (c.messages.at(-1)?.role === 'user') return 'unconcluded';
  if (last.status === 'stopped') return last.closed ? 'interrupted' : 'stopped';
  switch (resultKind(c)) {
    case 'done':
      return 'concluded';
    case 'needsYou':
      return 'waiting';
    case 'failed':
      return 'failed';
    case 'interrupted':
      return 'interrupted';
    default:
      return 'unconcluded';
  }
}

/**
 * The plan, when the agent wrote it for the request now under way: a checklist left over from an earlier request says
 * nothing about this one. A request starts at the person's last message that began a turn; what they add while it runs and
 * Faber's own wakes belong to it.
 */
export function freshPlan(c: Conversation): Plan | null {
  const at = start(c);
  const since = at === null ? 0 : (c.messages[at]?.at ?? 0);
  return c.plan && c.plan.at >= since ? c.plan : null;
}

/**
 * Whether the request did work that wants a conclusion: a file was edited, checks ran or a plan was kept. An answer built
 * from reading, searching or a command that changed nothing is its own conclusion. Wakes belong to the same request: a
 * closing reply cannot erase the work before it. A model on this PC has no closing block to conclude with: its answer to the
 * person is the end, but not to a lead that waits for its report, nor after Faber refused what it called done or the last
 * checks failed.
 */
export function needsConclusion(c: Conversation): boolean {
  const last = c.messages.at(-1);
  if (c.area !== 'project') return false;
  if (last?.conclusionError !== undefined) return true;
  if (c.startedBy === undefined && last?.vendor === 'local') {
    const replies = request(c);
    const checks = replies.findLast((m) => m.checks)?.checks;
    return replies.some((m) => m.conclusionError !== undefined) || (checks !== undefined && checks.state !== 'passed');
  }
  if (freshPlan(c)) return true;
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i] as Message;
    if (m.role === 'user' && !m.wake) return false;
    if (m.role === 'assistant' && (m.checks || m.tools?.some((t) => !t.declined && t.ok !== false && edited(t).length > 0))) return true;
  }
  return false;
}

/** The longest the last progress line of a running row is. */
export const LINE_CHARS = 160;

const cut = (text: string, most: number): string => {
  const start = takeChars(text, most);
  return start === text ? text : `${trimEnd(start)}…`;
};

/** The last line outside fenced blocks: a living view or a piece is the AI's code, never its words. */
function lastWords(text: string): string | null {
  let open: { mark: string; size: number } | null = null;
  let last: string | null = null;
  for (const line of lines(text)) {
    const bare = line.replace(/^ +/, '');
    const mark = bare[0] === '`' || bare[0] === '~' ? bare[0] : null;
    let size = 0;
    while (mark !== null && bare[size] === mark) size++;
    if (mark !== null && size >= 3) {
      if (open === null) open = { mark, size };
      else if (open.mark === mark && size >= open.size && trim(bare.slice(size)) === '') open = null;
      continue;
    }
    const chars = Array.from(line);
    let from = 0;
    while (from < chars.length && (isBlank(chars[from] as string) || '#>*-`'.includes(chars[from] as string))) from++;
    const said = trimEnd(chars.slice(from).join(''));
    if (open === null && said !== '') last = said;
  }
  return last;
}

/**
 * Where the agent's work stands, for the running row and the done card: the first sentence of its newest closing box, else
 * what it said it is doing now (task 017), else the last line it wrote, without the marks of a list, a heading or a quote.
 */
export function progressLine(messages: readonly Message[]): string | null {
  let seen = 0;
  for (let i = messages.length - 1; i >= 0 && seen < 3; i--) {
    const m = messages[i] as Message;
    if (m.role !== 'assistant') continue;
    seen++;
    let text: string | null = null;
    if (m.wrapUp) text = firstSentence(m.wrapUp.recap);
    // Only while the reply works: once it ended, "Fixing the login page" would read as still at it.
    else if (m.status === 'streaming' && m.now !== undefined) text = m.now;
    else text = lastWords(m.text);
    if (text !== null) return cut(text, LINE_CHARS);
  }
  return null;
}

/** A question the agent asked the person that nobody has answered: its card still waits, or its call never got a result. */
export function unansweredQuestion(m: Message): boolean {
  return (
    (m.tools?.some((t) => t.parent === undefined && t.name === 'AskUserQuestion' && t.ok !== true) ?? false) ||
    (m.permissions?.some((p) => p.tool === 'AskUserQuestion') ?? false)
  );
}

/** Where a conversation stands; `busy` is whether its CLI runs a turn now. */
export function stateOf(busy: boolean, c: Live): State {
  return stateForList(c, busy, c.compacting ?? false, c.stopped ?? false);
}

/** State from a saved record, even when computing the index before serializing one with live flags. */
export function savedState(c: Live): State {
  return stateForList(c, false, false, false);
}

function stateForList(c: Live, busy: boolean, compacting: boolean, stopped: boolean): State {
  const last = lastReply(c);
  if (!busy && stopped && c.waitingOn) return last?.closed ? 'interrupted' : 'stopped';
  if (!busy && c.waitingOn && last?.error === undefined) return 'waiting';
  const state = runStateWithActivity(c, busy || compacting);
  const tail = c.messages.at(-1);
  if (
    (state === 'working' || state === 'stuck') &&
    !busy &&
    !compacting &&
    tail?.role === 'assistant' &&
    (tail.status === 'stopped' || (stopped && tail.status !== 'streaming'))
  ) {
    return tail.closed ? 'interrupted' : 'stopped';
  }
  return state;
}

/** The durable projection used by linked conversation rows. */
export function childState(c: Live): 'working' | 'waiting' | 'done' | 'failed' | 'stopped' {
  switch (stateOf(false, c)) {
    case 'working':
    case 'stuck':
      return 'working';
    case 'waiting':
      return 'waiting';
    case 'concluded':
      return 'done';
    case 'failed':
      return 'failed';
    default:
      return 'stopped';
  }
}

export function childLine(c: Conversation): string | null {
  return progressLine(c.messages);
}

/** The command line's reply-only ending (`ReplyState::of`). A plain answer and an explicit done box differ there. */
export function replyStateOf(last: Message | null): ReplyState {
  if (last?.role !== 'assistant') return 'new';
  return replyStateFrom(last.status ?? null, last.closed ?? false, last.error !== undefined, last.wrapUp?.done ?? false);
}

export function replyStateFrom(status: Status | null, closed: boolean, error: boolean, done: boolean): ReplyState {
  if (closed || status === 'streaming') return 'interrupted';
  if (status === 'stopped') return 'stopped';
  if (status === 'error' || error) return 'failed';
  return done ? 'concluded' : 'ended';
}

/** The first sentence of a recap, for a running row, a done card and the tray. */
export function firstSentence(recap: string): string {
  const text = trim(recap);
  const found = /[.!?。](?=\p{White_Space})/u.exec(text);
  return line(found ? text.slice(0, found.index + 1) : text, 160);
}

/** `text` on one line, trimmed, cut to `most` characters with an ellipsis. */
export function line(text: string, most: number): string {
  return cut(words(text).join(' '), most);
}

// ---- nudge.rs, proof.rs ----

const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>)[key] : undefined);

/** The files a call edited. */
export function edited(tool: ToolUse): string[] {
  const { name, input } = tool;
  if (name === 'Edit' || name === 'Write' || name === 'MultiEdit') {
    const path = field(input, 'file_path');
    return typeof path === 'string' ? [path] : [];
  }
  if (name !== 'fileChange' || typeof input !== 'object' || input === null) return [];
  if (!Array.isArray(input)) return Object.keys(input);
  return input.map((change) => field(change, 'path')).filter((path) => typeof path === 'string');
}

/** Where the request under way starts: the person's last message that began a turn. */
export function start(c: Conversation): number | null {
  const at = c.messages.findLastIndex((m) => m.role === 'user' && !m.wake && !m.joins);
  return at < 0 ? null : at;
}

/** The replies of the request under way, after the message that started it. */
export const request = (c: Conversation): Message[] => c.messages.slice((start(c) ?? -1) + 1);

// ---- results.rs ----

interface Reply {
  files: string[];
  edits: number;
  checks: { run: number; passed: number; failed: number };
  commits: number;
  pr: string | undefined;
  artifacts: string[];
  answer: boolean;
  concluded: boolean;
}

function replyOf(m: Message, after: Message | undefined): Reply {
  const r: Reply = {
    files: [],
    edits: 0,
    checks: { run: 0, passed: 0, failed: 0 },
    commits: m.commits?.length ?? 0,
    pr: m.follow?.url,
    artifacts: [...(m.files ?? []), ...(m.visualFiles ?? [])].map((f) => f.path),
    answer: m.status === 'done' && !isBlank(m.text) && after !== undefined && !after.wake,
    concluded: m.status !== 'streaming' && (m.wrapUp?.done ?? false),
  };
  for (const t of m.tools ?? []) {
    if (t.declined || t.interrupted) continue;
    const paths = edited(t);
    // An edit counts once the CLI said it worked: a call with no outcome changed nothing anyone saw.
    if (t.ok === true && paths.length) {
      r.edits++;
      r.files.push(...paths);
    }
    if (!t.check) continue;
    r.checks.run++;
    if (t.ok === true) r.checks.passed++;
    if (t.ok === false) r.checks.failed++;
  }
  return r;
}

/** Something a person can point at. A failed check, a plan that did not move and a closing box that is not done are not. */
const delivers = (r: Reply): boolean =>
  r.edits > 0 || r.checks.passed > 0 || r.commits > 0 || r.pr !== undefined || r.artifacts.length > 0 || r.answer || r.concluded;

const stillDry = (): Results['dry'] => ({ turns: 0, byItself: 0, since: null, workMs: 0, usd: 0 });

/** Everything a conversation's stored messages say about what it delivered and what that cost. */
export function tally(c: Conversation): Results {
  const r: Results = {
    delivered: { files: 0, edits: 0, checksRun: 0, checksPassed: 0, checksFailed: 0, commits: 0, prs: 0, artifacts: 0, answers: 0, concluded: false },
    cost: { turns: 0, workMs: 0, spanMs: 0, usd: 0, inputTokens: 0, outputTokens: 0, unpriced: 0, byVendor: {} },
    lastDelivery: null,
    dry: stillDry(),
  };
  const { delivered: d, cost } = r;
  const files = new Set<string>();
  const prs = new Set<string>();
  const artifacts = new Set<string>();
  let first = Infinity;
  let last = 0;
  let person: Message | undefined;
  for (const m of c.messages) {
    if (m.role === 'user') {
      person = m;
      continue;
    }
    const running = m.status === 'streaming';
    const reply = replyOf(m, person);
    const took = m.took ?? 0;
    const usd = m.costUsd ?? 0;
    cost.workMs += took;
    cost.usd += usd;
    cost.inputTokens += m.inputTokens ?? 0;
    cost.outputTokens += m.outputTokens ?? 0;
    if (!running) {
      cost.turns++;
      // A turn that reported neither a price nor tokens: the total is then "at least".
      if (m.costUsd === undefined && m.inputTokens === undefined && m.outputTokens === undefined) cost.unpriced++;
      first = Math.min(first, m.at);
      last = Math.max(last, m.at + took);
    }
    if (m.vendor) {
      const v: VendorCost = (cost.byVendor[m.vendor] ??= { turns: 0, workMs: 0, usd: 0, outputTokens: 0 });
      if (!running) v.turns++;
      v.workMs += took;
      v.usd += usd;
      v.outputTokens += m.outputTokens ?? 0;
    }
    d.edits += reply.edits;
    d.checksRun += reply.checks.run;
    d.checksPassed += reply.checks.passed;
    d.checksFailed += reply.checks.failed;
    d.commits += reply.commits;
    if (reply.answer) d.answers++;
    for (const f of reply.files) files.add(f);
    for (const a of reply.artifacts) artifacts.add(a);
    if (reply.pr !== undefined) prs.add(reply.pr);
    if (delivers(reply)) {
      r.lastDelivery = Math.max(r.lastDelivery ?? 0, m.at);
      r.dry = stillDry();
    } else if (!running) {
      r.dry.turns++;
      if (person?.wake) r.dry.byItself++;
      r.dry.since = Math.min(r.dry.since ?? m.at, m.at);
      r.dry.workMs += took;
      r.dry.usd += usd;
    }
  }
  d.files = files.size;
  d.prs = prs.size;
  d.artifacts = artifacts.size;
  d.concluded = c.messages.findLast((m) => m.role === 'assistant' && m.status !== 'streaming')?.wrapUp?.done ?? false;
  cost.spanMs = first === Infinity ? 0 : Math.max(0, last - first);
  return r;
}
