// The mode of a conversation, the grants, and the cards that wait for the person.
//
// Three kinds of card: a request of the CLI (answer.ts), a finished plan (approvals/plan_card.ts) and one of Faber's own (an
// install, a setting, another conversation), whose answer goes to the module that put it there and never to the CLI.
import type { HandlersOf } from '../contract/handlers.ts';
import type { Approvals, Built, OwnCard, Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { FORM_TOOL } from '../contract/driver.ts';
import { field } from '../lib/json.ts';
import { answering } from './answer.ts';
import { levels as levelsOf } from './approvals/access.ts';
import { cards as cardsOf, stale } from './approvals/cards.ts';
import { planCards } from './approvals/plan_card.ts';
import { installHold } from './install_gate.ts';
import { parking } from './parked.ts';
import { childProposals } from './project_guard.ts';
import { settingsChange } from './settings_change.ts';

/** contract-request: these belong in the port once a caller is here: `plans` for the first, `siblings` for the second. */
export interface ApprovalsPlus extends Approvals {
  /** The plan covers more now: what waits for it is decided again. */
  again(conversation: string): void;
  /** The CLI took the turn: only now a Codex thread is in Plan, or has left it. A start it refused changes nothing. */
  accepted(conversation: string): void;
  /** Asks the person before an agent starts another conversation. Answers what the agent hears now. */
  readonly proposals: ReturnType<typeof childProposals>;
}

export const approvals = (s: Services): Omit<Built<'approvals'>, 'port'> & { readonly port: ApprovalsPlus } => {
  const held = installHold(s);
  const levels = levelsOf(s);
  const cards = cardsOf(s);
  const answers = answering(s, levels, cards);
  const plans = planCards(s, levels, cards, answers, held);
  const parked = parking(s);

  const own = (turn: TurnRef, card: OwnCard): boolean => {
    const { conversation: id, reply } = turn;
    const c = s.conversations.get(id);
    const running = c?.messages.some((m) => m.id === reply && m.status === 'streaming') ?? false;
    if (!running || c?.stopped || !s.turns.stands(turn) || s.sessions.live(id)?.sid !== turn.sid || cards.shown(id, reply, card.requestId)) return false;
    cards.put(turn, { requestId: card.requestId, tool: card.tool, input: card.input, askedAt: s.clock.now() }, levels.epoch(id), { own: card });
    return true;
  };
  /** Whether a card of Faber's own may still be answered: its conversation goes on as it was when it was drawn. */
  const ownStands = (id: string, reply: string, sid: number, outlives: boolean): boolean => {
    const c = s.conversations.get(id);
    if (!c || c.stopped || c.archivedAt !== undefined) return false;
    if (outlives) return c.messages.at(-1)?.id === reply;
    const turn = s.turns.current(id);
    return turn?.reply === reply && turn.sid === sid && s.sessions.live(id)?.sid === sid;
  };
  /** Answers false when the card is the CLI's. */
  const answerOwn = async (id: string, reply: string, request: string, given: { readonly allow: boolean; readonly always: boolean; readonly answers?: unknown }): Promise<boolean> => {
    const shown = cards.shown(id, reply, request);
    if (!shown || !(shown.tool.startsWith('faber.') || (shown.tool === 'AskUserQuestion' && field(shown.input, 'bigger') === true))) return false;
    const known = cards.known(id, reply, request);
    const card = known?.own;
    const stands = known !== undefined && ownStands(id, reply, known.sid, card?.outlives ?? false);
    // One nobody waits for any more (Stop, a restart, another process) goes, and answers nothing.
    if (!card || !stands) {
      cards.drop(id, reply, [request]);
      throw stale();
    }
    const always = given.allow && given.always && s.sessions.live(id)?.permissions !== 'plan' && known.epoch === levels.epoch(id);
    cards.take(id, reply, request);
    await card.answered({ allow: given.allow, always, ...(given.answers === undefined ? {} : { answers: given.answers }) });
    return true;
  };
  const open = async (id: string): Promise<void> => {
    await s.conversations.open(id).catch(() => {
      throw stale();
    });
  };

  const settings = settingsChange(s, levels, cards, own, held);
  const port: ApprovalsPlus = {
    mode: levels.mode,
    granted: (id, tool) => levels.stands(id, tool) && levels.mode(id) !== 'plan' && tool !== 'permissions' && !tool.endsWith(FORM_TOOL),
    asked: answers.asked,
    withdrawn: answers.withdrawn,
    parked: parked.park,
    turnOver: answers.over,
    whyAsk: answers.whyAsk,
    own,
    again: answers.again,
    accepted(id) {
      const live = s.sessions.live(id);
      const planning = live?.permissions === 'plan';
      if (live?.vendor !== 'codex' || (s.conversations.get(id)?.codexPlan ?? false) === planning) return;
      s.conversations.edit(id, 'approvals', (c) => {
        // Its thread stays in Plan until a turn is told to leave it.
        if (planning) c.codexPlan = true;
        else delete c.codexPlan;
      });
    },
    remember: levels.remember,
    proposals: childProposals(s, own),
  };

  s.news.on('gone', ({ conversation }) => answers.gone(conversation));
  s.news.on('settings', ({ before, after }) => levels.settingsChanged(before, after));
  const clearOlder = (id: string, reply: string): void => {
    cards.clearOlder(id, reply);
    plans.clearOlder(id, reply);
  };
  // A message was taken in: what an earlier reply asked waits no more, though no AI may be able to answer the message. Only
  // the process that goes on with the turn still waits for its own requests.
  s.news.on('listed', ({ conversation: id }) => {
    const turn = id === undefined ? undefined : s.turns.current(id);
    if (id === undefined || turn === undefined) return;
    cards.follow(turn);
    clearOlder(id, turn.reply);
  });
  s.news.on('turnStarted', ({ conversation: id, reply }) => clearOlder(id, reply));

  const handlers: HandlersOf<'approvals'> = {
    set_access: ({ id, level }) => levels.set(id, level),
    forget_grant: ({ id, tool }) => levels.forget(id, tool),
    parked_seen: parked.seen,
    async answer({ id, turnId, requestId, allow, always }) {
      await open(id);
      if (await answerOwn(id, turnId, requestId, { allow, always })) return;
      const mode = plans.modeOf(id, turnId, requestId);
      if (mode !== undefined) return plans.approve(id, turnId, requestId, allow ? mode : undefined, undefined);
      await answers.answer(id, turnId, requestId, { allow, always });
    },
    approve_plan: ({ id, turnId, requestId, mode, plan }) => plans.approve(id, turnId, requestId, mode ?? undefined, plan ?? undefined),
    async answer_question({ id, turnId, requestId, answers: picked }) {
      await open(id);
      if (await answerOwn(id, turnId, requestId, { allow: true, always: false, answers: picked })) return;
      // What was picked answers a question: it never lets an action or a plan through.
      if (cards.shown(id, turnId, requestId)?.tool !== 'AskUserQuestion') throw stale();
      await answers.answer(id, turnId, requestId, { allow: true, always: false, reply: picked });
    },
  };
  return { port, handlers, tools: { Settings: settings.call } };
};
