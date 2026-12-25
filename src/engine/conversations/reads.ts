// What the command line and an agent's tools read of a conversation: its state in plain words, its messages by number, the
// steps of one. A closed one is read from its file and does not come to memory for it, and no read marks it as seen.
import type { CommandArgs } from '../../contract/commands.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { replyStateFrom } from '../../core/conversation_state.ts';
import { inputHash } from '../../core/model.ts';
import { parseJson } from '../../shared/codec/codec.ts';
import { Refused } from '../../drivers/progress/common.ts';
import { request } from '../../drivers/sibling/request.ts';
import { isBlank } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { ConversationRead, ViewMessage } from '../../shared/host.ts';
import type { Conversation, Message, RunningItem, RunState, ToolUse } from '../../shared/model.ts';
import type { ConversationHeaders } from '../../shared/store.ts';
import type { Archive } from '../../store/archive.ts';
import { headersOf, type Page, pageOf } from '../../store/history.ts';
import { reading } from '../siblings/reading.ts';
import { settle } from './load.ts';
import { activity, waitingOnOf } from './rows.ts';

/** What the running list says of it, for a read: undefined when all that keeps it there is a declared wait. */
export const readRunState = (s: Services, item: RunningItem): RunState | undefined => {
  if (item.state !== 'working' || !item.waitingOn || item.keepWait || item.waitUntil !== undefined) return item.state;
  const c = s.conversations.get(item.conversationId);
  const reply = c?.messages.at(-1);
  if (!c || !reply) return undefined;
  const resumesPlan = reply.status === 'done' && s.sessions.live(c.id) !== undefined && (c.queued ?? []).some((q) => q.wake?.why === 'wake.approvedPlan' && (!c.stopped || c.sendAfterStop === q.id));
  return c.compacting || reply.checks?.state === 'running' || resumesPlan ? item.state : undefined;
};

const messageOf = (m: Readonly<Message>): ViewMessage => ({
  id: m.id,
  role: m.role,
  text: m.text,
  at: m.at,
  ...(m.vendor === undefined ? {} : { vendor: m.vendor }),
  ...(m.model === undefined ? {} : { model: m.model }),
  ...(m.status === undefined ? {} : { status: m.status }),
  ...(m.error === undefined ? {} : { error: m.error }),
  tools: (m.tools ?? []).map((t) => ({
    name: t.name,
    ...(t.ok === undefined ? {} : { ok: t.ok }),
    ...(t.exitCode === undefined ? {} : { exitCode: t.exitCode }),
    declined: t.declined ?? false,
    interrupted: t.interrupted ?? false,
  })),
});
/** `item`: its place in the running list, which `continue_closed` cannot go on with. `first`: the number of a numbered read. */
const shown = (page: Page, running: RunState | undefined, inPanel: boolean, first: number | undefined): ConversationRead => {
  const { lastReply, conclusion } = page;
  const ending = lastReply && replyStateFrom(lastReply.status ?? null, lastReply.closed, lastReply.error, lastReply.done);
  return {
    id: page.id,
    title: page.title,
    state: activity(running, page.waitingOn !== undefined, ending) ?? ending ?? 'new',
    ...(page.waitingOn ? { waitingOn: waitingOnOf(page.waitingOn) } : {}),
    ...(page.projectId === undefined ? {} : { projectId: page.projectId }),
    count: page.count,
    ...(first === undefined || page.messages.length === 0 ? {} : { first }),
    messages: page.messages.map(messageOf),
    ...(conclusion ? { conclusion: { messageId: conclusion.id, at: conclusion.at, recap: conclusion.closing.recap, done: conclusion.closing.done, ...(conclusion.closing.ask === undefined ? {} : { ask: conclusion.closing.ask }) } } : {}),
    ...(lastReply?.closed && !inPanel ? { interruptedTurn: lastReply.id } : {}),
  };
};

const badArgs = (): Fail => new Fail('error.host.badArgs');
const gone = (): Fail => new Fail('error.conversationGone');
const between = (n: number, least: number, most: number): boolean => n >= least && n <= most;

/** Which messages: `from` counts from 0, and undefined means the newest ones. */
const wanted = ({ last, from, limit }: Pick<CommandArgs['conversation'], 'last' | 'from' | 'limit'>): { from: number | undefined; limit: number; first?: number } => {
  if (from == null) {
    if (limit != null) throw badArgs();
    return last == null ? { from: 0, limit: Infinity } : { from: undefined, limit: last };
  }
  const most = limit ?? 1;
  if (last != null || from < 1 || !between(most, 1, 10)) throw badArgs();
  return { from: from - 1, limit: most, first: from };
};

export const conversationReads = (s: Services) => {
  // contract-request: `page` of the store's conversations with the title, the wait, the last reply and the conclusion, and
  // `headers` with a role.
  const files = (s.store as unknown as { readonly archive: Archive }).archive;
  const scoped = reading(s);

  /** The file as opening it would show it, with nothing of it running. */
  const saved = async (id: string, from: number | undefined, limit: number): Promise<Page> => {
    const page = await files.historySelected(id, (count) => ({ start: from ?? Math.max(0, count - limit), limit })).catch(() => undefined);
    if (!page) throw gone();
    if (page.lastReply?.status === 'streaming') page.lastReply = { ...page.lastReply, closed: true, status: 'stopped' };
    for (const m of page.messages) {
      if (m.status === 'streaming') m.closed = true;
      settle(m, s.clock.now(), s.newId);
    }
    return page;
  };
  const live = (c: Read, from: number | undefined, limit: number, first: number | undefined): ConversationRead => {
    const item = s.turns.running().items.find((one) => one.conversationId === c.id);
    const page = pageOf(c as Conversation, from ?? Math.max(0, c.messages.length - limit), limit);
    return shown(page, item && readRunState(s, item), item !== undefined, first);
  };

  /** Only an agent of a project reads steps: the reader's own scope decides which. */
  const asAgent = async (by: string | null | undefined, input: Record<string, unknown>): Promise<unknown> => {
    if (!by || isBlank(by)) throw new Fail('error.session.agentOnly');
    try {
      const asked = request(input);
      if (asked.type !== 'readSteps' && asked.type !== 'commandResults') throw badArgs();
      return JSON.parse(await (asked.type === 'readSteps' ? scoped.steps(by, asked) : scoped.commandResults(by, asked)));
    } catch (e) {
      throw e instanceof Refused ? new Fail('error.session.refused', e.message) : e;
    }
  };

  return {
    async conversation({ id, ...which }: CommandArgs['conversation']): Promise<ConversationRead> {
      const { from, limit, first } = wanted(which);
      const c = s.conversations.get(id);
      return c ? live(c, from, limit, first) : shown(await saved(id, from, limit), undefined, false, first);
    },
    async headers({ id, from: first, limit: most, role }: CommandArgs['conversation_headers']): Promise<ConversationHeaders> {
      const [from, limit] = [first ?? 1, most ?? 20];
      if (from < 1 || !between(limit, 1, 100)) throw badArgs();
      const c = s.conversations.get(id);
      if (c) return headersOf(c as Conversation, from - 1, limit, role ?? undefined);
      const found = await files.historyHeaders(id, from - 1, limit, role ?? undefined).catch(() => undefined);
      if (!found || !(await files.still(id, found.version).catch(() => false))) throw gone();
      return found.headers;
    },
    steps: ({ by, id, ...which }: CommandArgs['conversation_steps']) => asAgent(by, { action: 'steps', id: id ?? by, ...which }),
    commandResults: ({ by, ...which }: CommandArgs['conversation_command_results']) => asAgent(by, { action: 'command_results', ...which }),
    /** What a call was given, whole: a large one is in pages of its own, off its message. */
    async toolDetail({ id, callId }: CommandArgs['tool_detail']): Promise<unknown> {
      const c = await s.conversations.open(id).catch(() => undefined);
      const call: ToolUse | undefined = c?.messages.flatMap((m) => m.tools ?? []).find((t) => t.id === callId);
      if (!call) throw new Fail('error.messageGone');
      const { detail, input } = call;
      if (!detail) return input;
      const text = await files.transcripts.readDetail(id, callId, detail.pages, detail.bytes);
      let whole: unknown;
      try {
        whole = parseJson(text);
      } catch {
        throw new Fail('error.store.corrupt');
      }
      if (inputHash(whole) !== detail.hash) throw new Fail('error.store.corrupt');
      return whole;
    },
    /** The card its present session started with. */
    async startCard({ id }: CommandArgs['start_card']): Promise<string | null> {
      const c = await s.conversations.open(id).catch(() => undefined);
      if (c?.area !== 'project') return null;
      const vendor = s.sessions.live(id)?.vendor ?? c.messages.findLast((m) => m.role === 'assistant' && m.vendor)?.vendor;
      const kept = vendor && c.sessionStartCards?.[vendor];
      return kept && (c.temporary ? undefined : (c.sessions[vendor] ?? c.tentative?.[vendor])) === kept[0] ? kept[1] : null;
    },
  };
};
