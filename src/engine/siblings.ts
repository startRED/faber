// Conversations a project's agent starts by itself (src/drivers/sibling.ts): each runs beside the one that started it, on its
// own AI and in its own copy, and its report comes back by itself when it stops working. Here the agent's calls and commands
// are handed to the piece that answers them: `starting`, `messaging`, `reading` and `reports`.
import type { Built, CallAnswerer, ModuleFactory, Services, Siblings } from '../contract/ports.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { TurnRef } from '../contract/state.ts';
import { Refused, refuse } from '../drivers/progress/common.ts';
import { type Ai, parseAi, request, started, workOf } from '../drivers/sibling.ts';
import type { Request } from '../drivers/sibling/request.ts';
import { isBlank, trim } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import { workspaceInspector } from './commits/changes.ts';
import { contextOf } from './compact.ts';
import { quietChild } from './quiet_child.ts';
import type { WithQuietTeams } from './resume_cut.ts';
import { messaging } from './siblings/messaging.ts';
import { reading } from './siblings/reading.ts';
import { reports } from './siblings/reports.ts';
import { reportsAgain } from './siblings/rules.ts';
import { type NewConversation, starting } from './siblings/starting.ts';

/** contract-request: these belong in the port. `turns` calls the first two from the looks it makes at a running reply. */
export interface SiblingsPlus extends Siblings, Required<WithQuietTeams> {
  /** The reply under way got or changed its sign of being stuck. */
  stalled(turn: TurnRef): void;
  /** A reply under way was looked at. */
  looked(turn: TurnRef): void;
  /** An agent archives a finished conversation of its project. Throws `error.session.refused` with why not. */
  archive(by: string, id: string): Promise<string>;
}
interface Answer {
  readonly ok: boolean;
  readonly text: string;
}
const wordsOf = (e: unknown): string | null => (e instanceof Refused ? e.message : e instanceof Fail ? e.key : null);
const PLAIN = { model: null, effort: null, work: null, keepGoing: false, step: null, skills: [] } as const;

export const siblings = ((s: Services): Omit<Built<'siblings'>, 'port'> & { readonly port: SiblingsPlus } => {
  const back = reports(s);
  const start = starting(s);
  const talk = messaging(s, back.report);
  const read = reading(s);
  const quiet = quietChild(s, back.flush);
  let inspect: ReturnType<typeof workspaceInspector> | undefined;

  s.news.on('turnEnded', ({ conversation, sid }) => {
    // Whoever is starting it hears of the failure as the answer.
    if (start.launching(conversation)) return;
    const c = s.conversations.get(conversation);
    // Its agent never started: the step may start again. A later turn that fails leaves the step alone.
    if (sid === 0 && c?.startedBy !== undefined && c.messages.filter((m) => m.role === 'assistant').length <= 1) start.freeStep(c.startedBy, conversation);
    back.report(conversation);
  });

  /** What each refusal of the agent's call begins with. */
  const no = (type: Request['type']): string => {
    if (type === 'start') return 'No conversation was started';
    if (type === 'list') return 'Nothing to list';
    if (type === 'archive') return 'Nothing was archived';
    return type.startsWith('read') || type === 'commandResults' ? 'Nothing to read' : 'Nothing was done';
  };
  const answered = async (by: string, asked: Request): Promise<string> => {
    switch (asked.type) {
      case 'start':
        return started(asked.title, await start.asked(by, asked));
      case 'read':
        return read.latest(by, asked.id);
      case 'readMessages':
        return read.messages(by, asked);
      case 'readHeaders':
        return read.headers(by, asked);
      case 'readSteps':
        return read.steps(by, asked);
      case 'commandResults':
        return read.commandResults(by, asked);
      case 'list':
        return read.list(by, asked);
      case 'ask':
        return talk.ask(by, asked.id, asked.message);
      case 'stop':
        return talk.stop(by, asked.id);
      case 'resume':
        return talk.resume(by, asked.id, asked.message);
      case 'wait':
        return talk.wait(by, asked.on, asked.note ?? '');
      case 'archive':
        return asked.id === null ? talk.archiveItself(by) : talk.archive(by, asked.id);
      default:
        return refuse('Faber cannot do that here');
    }
  };
  const context = (by: string, asked: Extract<Request, { type: 'context' | 'compact' | 'clear' }>): Answer => {
    const its = contextOf(s);
    if (!its) return { ok: false, text: 'Nothing was scheduled: this version of Faber cannot do it yet.' };
    if (asked.type === 'context') return its.size(by);
    return asked.type === 'clear' ? its.planClear(by, asked.next) : its.plan(by, asked.next ?? undefined);
  };
  /** Null: nobody hears an answer any more. */
  const answer = async (turn: TurnRef, input: unknown): Promise<(Answer & { readonly type?: Request['type'] }) | null> => {
    const by = turn.conversation;
    let asked: Request;
    try {
      asked = request(input);
    } catch (e) {
      const why = wordsOf(e);
      if (why === null) throw e;
      return { ok: false, text: `Nothing was done: ${why}.` };
    }
    const { type } = asked;
    if (type === 'workspace') return (inspect ??= workspaceInspector(s))(turn);
    if (type === 'readMany') return read.many(by, asked.ids);
    if (type === 'context' || type === 'compact' || type === 'clear') return context(by, asked);
    try {
      return { ok: true, text: await answered(by, asked), type };
    } catch (e) {
      const why = wordsOf(e);
      if (why === null) throw e;
      return { ok: false, text: `${no(type)}: ${why}.`, type };
    }
  };
  const conversationCall: CallAnswerer = async (turn, call, reply) => {
    const said = await answer(turn, call.input);
    // Only the process that asked, and only while it answers this conversation.
    if (!said || s.turns.current(turn.conversation)?.sid !== turn.sid) return;
    // On the call too, so that the reply shows which conversation it started.
    if (said.type === 'start' && said.ok) s.turns.heard(turn.conversation, turn.sid, { type: 'toolResult', id: call.id, ok: true, declined: false, text: said.text, parts: [] });
    reply(said.ok, said.text);
  };

  /** The conversation of the AI that asks. A command that comes from nobody's conversation starts, sends and waits for nothing. */
  const asking = (by: string | null | undefined): string => {
    if (!by || isBlank(by)) throw new Fail('error.session.agentOnly');
    return by;
  };
  const refusedAs = async (work: () => Promise<string>): Promise<string> => {
    try {
      return await work();
    } catch (e) {
      throw e instanceof Refused ? new Fail('error.session.refused', e.message) : e;
    }
  };
  const handlers: HandlersOf<'siblings'> = {
    async start_conversation({ by, title, brief, ai, model, effort, keepGoing, step, kind, difficulty, scope }) {
      const me = asking(by);
      return refusedAs(async () => {
        const named: Ai = parseAi(trim(ai ?? '') || 'same');
        const work = workOf(Object.fromEntries(Object.entries({ kind, difficulty, scope }).filter(([, value]) => value != null)));
        return start.asked(me, { title, brief, ai: named, model: model ?? null, effort: effort ?? null, work, keepGoing: keepGoing ?? false, step: step ?? null, skills: [] });
      });
    },
    async message_conversation({ by, id, message }) {
      const me = asking(by);
      return refusedAs(() => talk.ask(me, id, message));
    },
    async resume_conversation({ by, id, message }) {
      const me = asking(by);
      return refusedAs(() => talk.resume(me, id, message ?? null));
    },
    async mark_waiting({ by, on, note }) {
      const me = asking(by);
      return refusedAs(() => talk.wait(me, on ?? [], note ?? ''));
    },
  };

  const port: SiblingsPlus = {
    report: back.report,
    start(by, { text, title, choice, step, skills }) {
      const ai: Ai = choice === undefined ? 'same' : choice.vendor === 'auto' ? 'auto' : { named: choice.vendor };
      const wanted: NewConversation = { ...PLAIN, title: title ?? 'A piece of work', brief: text, ai, model: choice?.model ?? null, effort: choice?.effort ?? null, step: step ?? null, skills: skills ?? [] };
      return start.asked(by, wanted);
    },
    stop: async (by, id) => void (await talk.stop(by, id)),
    working: (id) => [...s.conversations.loaded()].filter((c) => c.startedBy === id && reportsAgain(s, c)).map((c) => c.id),
    quietTeams: back.quietTeams,
    stalled: quiet.stalled,
    looked: quiet.looked,
    archive: (by, id) => refusedAs(() => talk.archive(asking(by), id)),
  };
  return { port, handlers, calls: { conversationCall }, start: back.start, stop: back.stop };
}) satisfies ModuleFactory<'siblings'>;
