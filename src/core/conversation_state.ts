// Where a stored conversation stands, read from what is stored alone: the end of its last turn, the state the sidebar, the
// running list and another agent's read share, and the progress line of a running row. Pure, so the store can build its
// rows below the engine.
import type { Conversation, EndKind, Message, Outcome, Plan, ReplyState, RunStateName, Status, WrapUp } from '../shared/model.ts';
import { edited } from './nudge.ts';
import { request, start } from './proof.ts';
import { isSpace, lines, nthAt, trim, trimEnd, words } from '../lib/text.ts';

/** Where a conversation stands: the one set of states the sidebar, the running list and the command line all use. */
export type State = RunStateName;

/** With the flags that are never saved. */
export type Live = Conversation & { compacting?: boolean; stopped?: boolean };

/** The conclusion's outcome: the one the agent named, else what an older box meant (`done`, or a question for the person). */
export function outcomeOf(w: WrapUp): Outcome | null {
  if (w.outcome) return w.outcome;
  if (w.done) return 'done';
  return w.ask !== undefined && w.actions?.length ? 'needsYou' : null;
}

/** The agent said what stopped it and nobody answered yet. */
export const stoppedShort = (w: WrapUp | undefined): boolean => w !== undefined && w.answered === undefined && ['blocked', 'needsYou'].includes(outcomeOf(w) ?? '');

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
    // Another AI handed this work out and reads its report: a limit with no question is for that one to weigh, not the person.
    (c.startedBy === undefined && stoppedShort(reply.wrapUp))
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
  const at = nthAt(text, most);
  return at === null ? text : `${trimEnd(text.slice(0, at))}…`;
};

/** The last line outside fenced blocks: a living view or a piece is the AI's code, never its words. */
function lastWords(text: string): string | null {
  let open: { mark: string; size: number } | null = null;
  const outside: string[] = [];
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
    if (open === null) outside.push(line);
  }
  // From the end: a running reply is asked again at every change, and may be long.
  for (let i = outside.length - 1; i >= 0; i--) {
    const chars = Array.from(outside[i] as string);
    let from = 0;
    while (from < chars.length && (isSpace(chars[from] as string) || '#>*-`'.includes(chars[from] as string))) from++;
    const said = trimEnd(chars.slice(from).join(''));
    if (said !== '') return said;
  }
  return null;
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
