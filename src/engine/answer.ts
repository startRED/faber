// What the CLIs ask the person, and the answers. A request is decided here: refused, allowed by a rule the person set, or put
// on the reply as a card. An answer goes to the session, and the card leaves the reply only once the CLI has it, so nobody is
// told that a request was answered when it was not.
//
// Every doubt is a no: a reply that ended, a process that was replaced, a card that changed since it was drawn, a second
// answer while the first one travels.
import { strictness } from '../core/model.ts';
import { partsOf, patchAction } from '../core/patch.ts';
import { asText, field, isRecord } from '../lib/json.ts';
import type { Delivery, Receiver } from '../contract/driver.ts';
import { FORM_TOOL, TOOL_CALL } from '../contract/driver.ts';
import type { Approvals, LiveSession, Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { Permission, PermissionMode } from '../shared/model.ts';
import { type Landing, touchesCredentials, touchesSignIn } from '../store/permissions.ts';
import { join } from '../store/permissions/path.ts';
import type { Levels } from './approvals/access.ts';
import { environment, folderOf, planAllows, planDemand, riskyOnThisPc } from './approvals/boundary.ts';
import { type Cards, type Known, stale } from './approvals/cards.ts';
import { askedEveryTime, landingOf, stillThere, unnamedFiles } from './approvals/every_time.ts';
import { publication } from './parked/reading.ts';

/** How long the sessions have, in all, to confirm one answer. */
const ACK_WAIT = 5_000;
/** The engine's own answer to a held plan step is tried once more after this. */
const RETURN_AGAIN = 600_000;
export const UNDELIVERED = 'error.permission.undelivered';

export const CONTRACT =
  'Faber held this action for the plan contract. State size and contract (extends or new_because, and proof) with the plan tool, then retry. This does not grant permission for the action.';
const QUESTION = 'AskUserQuestion';
const PLAN = 'ExitPlanMode';
const isQuestion = (tool: string): boolean => tool === QUESTION || tool === PLAN;
/** Names only Faber draws a card under: a CLI's request that uses one is never shown. */
const isFabers = (tool: string): boolean => tool.startsWith('faber.');
/** The landing of a request that names no file. */
const NOWHERE: Landing = { loaded: false, at: '' };
/** Marks only Faber puts on a question or a plan. Any other tool's card shows its request whole: it runs whole. */
const MARKS = new Set(['bigger', 'planBoundary', 'shown', 'retryEdited']);
const withoutMarks = (tool: string, input: unknown): unknown => (isQuestion(tool) && isRecord(input) ? Object.fromEntries(Object.entries(input).filter(([name]) => !MARKS.has(name))) : input);
/** The most text one request may carry. No model writes that much in one call, and reading it would hold the whole engine for seconds. */
const MAX_REQUEST = 4_000_000;
/** Counted only until it is over the cap. */
const tooLarge = (input: unknown): boolean => {
  let left = MAX_REQUEST;
  const waiting = [input];
  while (left >= 0 && waiting.length > 0) {
    const value = waiting.pop();
    if (typeof value === 'string') left -= value.length;
    else if (Array.isArray(value)) {
      // JSON arrays are dense. Count one digit and a separator per index, then each extra digit, without building entries.
      left -= 2 * value.length;
      for (let from = 10; from < value.length; from *= 10) left -= value.length - from;
      if (left < 0) return true;
      for (const inner of value) {
        if (typeof inner === 'string') left -= inner.length;
        else if (typeof inner === 'object' && inner !== null) waiting.push(inner);
        if (left < 0) return true;
      }
    } else if (typeof value === 'object' && value !== null) {
      for (const [name, inner] of Object.entries(value)) {
        left -= name.length + 1;
        waiting.push(inner);
      }
    }
  }
  return left < 0;
};
const isBoundary = (card: Permission): boolean => card.tool === QUESTION && isRecord(field(card.input, 'planBoundary'));

type Result = readonly [request: string, delivery: Delivery | undefined];
interface Handed {
  readonly card: Known;
  /** "Always allow" holds for the tool: not in Plan, which takes no remembered grant. */
  readonly remember: boolean;
  readonly epoch: string | undefined;
  /** `Levels.forgets` when it was clicked. */
  readonly forgets: number;
  /** Every one it answers. The CLI may take one back and a message may join the turn meanwhile: each is known by itself. */
  readonly known: readonly Known[];
  /** The one the person clicked comes first. */
  readonly answers: readonly (readonly [request: string, ack: Receiver<Delivery>])[];
}

export interface Answering {
  asked: Approvals['asked'];
  whyAsk: Approvals['whyAsk'];
  /** Answers a card of the CLI's. `reply` goes with a yes: what the person picked. */
  answer(id: string, reply: string, request: string, given: { readonly allow: boolean; readonly always: boolean; readonly reply?: unknown }): Promise<void>;
  /** Asks again about everything that waits, once the plan covers more. */
  again(id: string): void;
  withdrawn(id: string, request: string): void;
  over(id: string): void;
  gone(id: string): void;
}

export const answering = (s: Services, levels: Levels, cards: Cards): Answering => {
  /** Requests being decided, by conversation and id: one the CLI takes back meanwhile is dropped, and another under its id never stands for it. */
  const deciding = new Map<string, Map<string, Permission>>();
  /** Those answered yes by a rule, until the session confirms it: one the CLI takes back meanwhile never becomes a card. */
  const passing = new Map<string, Set<string>>();
  /** The reply whose missing plan contract already went back to the agent. */
  const returned = new Map<string, { readonly reply: string; cancel?: () => void }>();

  /** The process that runs this very reply now. */
  const sessionOf = (id: string, reply: string): { readonly turn: TurnRef; readonly live: LiveSession } | undefined => {
    const turn = s.turns.current(id);
    const live = s.sessions.live(id);
    return turn && live && turn.reply === reply && turn.sid === live.sid ? { turn, live } : undefined;
  };
  /** The turn this process runs now. A message that joined it since gave it another reply. */
  const runs = (id: string, sid: number): TurnRef | undefined => {
    const turn = s.turns.current(id);
    return turn?.sid === sid ? sessionOf(id, turn.reply)?.turn : undefined;
  };
  const replyOf = (id: string, reply: string) => s.conversations.get(id)?.messages.findLast((m) => m.id === reply);
  const asksToPublish = (id: string): boolean => {
    const project = s.conversations.get(id)?.projectId;
    return project !== undefined && s.projects.asksToPublish(project);
  };
  const needsPublishYes = (id: string, tool: string, input: unknown): boolean => asksToPublish(id) && publication(tool, input);
  /** What an "Always" may never answer, now or for the cards that wait beside it. */
  const byHandOnly = (id: string, { tool, input }: Permission, folder: string | null, loaded: boolean = true): boolean =>
    isQuestion(tool) || isFabers(tool) || field(input, 'projectPublishApproval') === true || askedEveryTime(tool, input, loaded) || needsPublishYes(id, tool, input) || riskyOnThisPc(s, id, tool, input, folder);

  const delivered = async (answers: Handed['answers']): Promise<Result[]> => {
    let cancel = (): void => {};
    const late = new Promise<undefined>((done) => (cancel = s.clock.after(ACK_WAIT, () => done(undefined))));
    // A queue that closed, or a session that said nothing in time, leaves the request waiting.
    const results = await Promise.all(answers.map(async ([request, ack]): Promise<Result> => [request, await Promise.race([ack.value, late])]));
    cancel();
    return results;
  };

  // ---- The person's answer ----

  /**
   * Checks that the very card that was clicked is on the running reply as it was drawn, then hands the answer to the session.
   * It changes nothing. Another card under the same id is not the one the person read.
   */
  const prepare = (id: string, clicked: Known | undefined, folder: string | null, given: { readonly allow: boolean; readonly always: boolean; readonly reply?: unknown }, alike: readonly Known[] = []): Handed => {
    if (!clicked) throw stale();
    const { card, epoch, reply } = clicked;
    const live = sessionOf(id, reply)?.live;
    const request = card.requestId;
    if (!live || cards.known(id, reply, request) !== clicked || clicked.own || clicked.answering || clicked.sid !== live.sid) throw stale();
    const { allow } = given;
    const hand = (requests: readonly string[], remember: boolean, answerOf: (id: string) => Receiver<Delivery>): Handed => {
      const known = requests.flatMap((one) => cards.known(id, reply, one) ?? []);
      for (const one of known) one.answering = true;
      return { card: clicked, known, remember, epoch, forgets: levels.forgets(id, card.tool), answers: requests.map((one) => [one, answerOf(one)]) };
    };
    // What Stop interrupted gets no yes any more.
    if (allow && s.conversations.get(id)?.stopped) throw stale();
    // Back to the agent, to state the contract and try again: an answer to this question never allows the held action.
    if (isBoundary(card)) return hand([request], false, (one) => live.session.answer(one, false, allow ? { planContract: CONTRACT } : undefined));
    if (allow && !isQuestion(card.tool) && !planAllows(s, id, card.tool, card.input, folder)) throw stale();
    const remember = allow && given.always && live.permissions !== 'plan' && epoch === levels.epoch(id) && !byHandOnly(id, card, folder, clicked.landing?.loaded);
    const others = remember ? alike.filter((known) => cards.known(id, reply, known.card.requestId) === known && !known.answering && known.sid === live.sid) : [];
    return hand([request, ...others.map((known) => known.card.requestId)], remember, (one) => live.session.answer(one, allow, one === request ? given.reply : undefined));
  };

  /**
   * Applies what the session said. Other calls came meanwhile, so it looks again: an answer to a reply that ended or a process
   * that was replaced is stale and changes nothing. A card goes when the CLI took the answer or no longer waits for it; one
   * that was not delivered stays, to be answered again.
   */
  const settle = (id: string, { card: { sid, card: { tool } }, known, remember, epoch, forgets }: Handed, results: readonly Result[]): string => {
    for (const one of known) one.answering = false;
    // One that still waits went with its turn when a message joined it. The next turn of the same process is not its turn.
    const turn = known.map((one) => sessionOf(id, one.reply)?.turn).find((now) => now?.sid === sid);
    if (!turn) throw stale();
    const { reply } = turn;
    const clicked = results[0]?.[1];
    // Another request may have come under the id of one the CLI took back.
    const mine = (request: string): boolean => known.some((one) => one === cards.known(id, reply, request));
    cards.drop(id, reply, results.filter(([request, delivery]) => (delivery === 'delivered' || delivery === 'unknown') && mine(request)).map(([request]) => request));
    // The grants changed while the card waited (a stricter mode): this answer let one request through and remembers nothing.
    if (remember && clicked === 'delivered' && epoch === levels.epoch(id) && forgets === levels.forgets(id, tool)) levels.remember(id, tool);
    if (clicked === 'unknown') throw stale();
    if (clicked !== 'delivered') throw new Fail(UNDELIVERED);
    return reply;
  };

  /** Codex and Antigravity take only the decision of an answer, so the reason goes to the agent as a message of its own. */
  const sayContract = async (id: string, card: Known | undefined): Promise<void> => {
    if (!card || card.answering) throw stale();
    const vendor = sessionOf(id, card.reply)?.live.vendor;
    if (vendor !== 'codex' && vendor !== 'gemini') return;
    // Taken before anything waits: a second click finds it answered and says nothing twice.
    card.answering = true;
    try {
      await s.turns.sendByItself(id, CONTRACT, { why: 'wake.planContract' });
    } finally {
      card.answering = false;
    }
  };
  /** The cards an "Always" may answer beside the clicked one, each weighed in a turn of the loop of its own. `covered` leaves
   * out those the plan does not cover. */
  const alikeOf = async (id: string, { reply, card }: Known, folder: string | null, covered: boolean): Promise<Known[]> => {
    const found: Known[] = [];
    // A message that joins the turn meanwhile gives them another reply.
    const waiting = cards.waiting(id, reply).flatMap(({ requestId, tool }) => (tool === card.tool && requestId !== card.requestId ? (cards.known(id, reply, requestId) ?? []) : []));
    for (const known of waiting) {
      if (byHandOnly(id, known.card, folder, known.landing?.loaded)) continue;
      await new Promise((done) => setImmediate(done));
      if (!covered || planAllows(s, id, card.tool, known.card.input, folder)) found.push(known);
    }
    return found;
  };
  /** The tool is allowed from now on, so a question that came in while the answer travelled gets its answer too. */
  const answerLate = async (id: string, clicked: Known, folder: string | null): Promise<void> => {
    const found = await stillThere(await alikeOf(id, clicked, folder, false), folder);
    const turn = runs(id, clicked.sid);
    if (!turn || !levels.stands(id, clicked.card.tool)) return;
    const late = found.filter((known) => !known.answering && cards.known(id, turn.reply, known.card.requestId) === known).map(({ card }) => card);
    if (late.length === 0) return;
    cards.drop(id, turn.reply, late.map(({ requestId }) => requestId));
    allowNow(turn, late, folder);
  };
  /** Takes a card off and judges its request again, as if it had just come. */
  const askAnew = (id: string, turn: TurnRef, ask: Permission): void => {
    cards.drop(id, turn.reply, [ask.requestId]);
    asked(turn, ask).catch(() => void s.sessions.live(id)?.session.answer(ask.requestId, false));
  };
  const answer: Answering['answer'] = async (id, reply, request, given) => {
    const clicked = cards.known(id, reply, request);
    const action = clicked && given.allow && (!isQuestion(clicked.card.tool) || isBoundary(clicked.card));
    const folder = action ? await folderOf(s, id) : null;
    if (clicked && isBoundary(clicked.card) && given.allow) {
      if (!sessionOf(id, clicked.reply) || cards.known(id, clicked.reply, request) !== clicked || s.conversations.get(id)?.stopped) throw stale();
      await sayContract(id, clicked);
    }
    const alike = action && given.always ? await alikeOf(id, clicked, folder, true) : [];
    // The last look, at all of them together and with nothing to wait for before the yes. Where the files of one lead elsewhere
    // by now, what was judged, and what the person read, is not what a yes would allow.
    const there = action && !clicked.answering ? await stillThere([clicked, ...alike], folder) : [];
    if (action && !clicked.answering && !there.includes(clicked)) {
      const turn = sessionOf(id, clicked.reply)?.turn;
      const { requestId, tool, input } = clicked.card;
      if (turn?.sid === clicked.sid && cards.known(id, clicked.reply, request) === clicked && !clicked.answering) askAnew(id, turn, { requestId, tool, input });
      throw stale();
    }
    const handed = prepare(id, clicked, folder, given, there.filter((known) => known !== clicked));
    const results = await delivered(handed.answers);
    try {
      const now = settle(id, handed, results);
      // A message that joined the turn meanwhile gave its cards another reply.
      if (handed.remember) await answerLate(id, { ...handed.card, reply: now }, folder);
    } catch (e) {
      // Claude may finish as soon as it hears that planning goes on: the answer still reached it.
      if (!given.allow && handed.card.card.tool === PLAN && results[0]?.[1] === 'delivered' && e instanceof Fail && e.key === stale().key) return;
      throw e;
    }
  };

  // ---- Answers by a rule the person set ----

  /** Says yes without a card. One the CLI did not take, or did not confirm in time, becomes a card, so no turn is left blocked. */
  const allowNow = (turn: TurnRef, asks: readonly Permission[], folder: string | null): void => {
    const { conversation: id, sid } = turn;
    const live = s.sessions.live(id);
    if (live?.sid !== sid) return;
    if (s.conversations.get(id)?.stopped) {
      for (const { requestId, tool } of asks) if (!isQuestion(tool)) live.session.answer(requestId, false);
      return;
    }
    const due = asks.filter((ask) => ask.tool !== PLAN && !held(turn, ask, folder));
    if (due.length === 0) return;
    const epoch = levels.epoch(id);
    const waits = passing.get(id) ?? new Set<string>();
    passing.set(id, waits);
    for (const { requestId } of due) waits.add(requestId);
    void delivered(due.map((ask) => [ask.requestId, live.session.answer(ask.requestId, true)] as const)).then((results) => {
      const asking = results.filter(([request]) => waits.delete(request));
      if (waits.size === 0 && passing.get(id) === waits) passing.delete(id);
      const now = runs(id, sid);
      if (!now) return;
      for (const [request, delivery] of asking) {
        const ask = due.find((one) => one.requestId === request);
        // `unknown`: the CLI no longer waits for it, so there is nothing to ask.
        if (ask && delivery !== 'delivered' && delivery !== 'unknown' && !cards.shown(id, now.reply, request)) cards.put(now, { ...ask, askedAt: ask.askedAt ?? s.clock.now() }, epoch);
      }
    });
  };

  // ---- Steps the plan must cover ----

  const isContract = (wake: { readonly why: string } | undefined): boolean => wake?.why === 'wake.planContract';
  /** The agent was not told yet since the person last spoke. */
  const mayReturn = (id: string, reply: string): boolean => {
    const c = s.conversations.get(id);
    if (!c || returned.get(id)?.reply === reply || c.queued?.some((q) => isContract(q.wake))) return false;
    const since = c.messages.findLastIndex((m) => m.role === 'user' && m.wake === undefined);
    return !c.messages.slice(since + 1).some((m) => isContract(m.wake));
  };
  /**
   * In Full access nobody watches: the missing planning goes back to the agent by itself, once for each turn. The delivery is
   * watched, and no grant is remembered.
   */
  const returnContract = async ({ conversation: id, reply, sid }: TurnRef, request: string, retry: boolean): Promise<void> => {
    const tryAgain = (): void => {
      if (!retry || !runs(id, sid)) return;
      const cancel = s.clock.after(RETURN_AGAIN, () => {
        const turn = runs(id, sid);
        const known = turn && cards.known(id, turn.reply, request);
        if (known && s.sessions.live(id)?.permissions === 'dontAsk' && isBoundary(known.card)) void returnContract(turn, request, false);
      });
      returned.set(id, { reply, cancel });
    };
    const mark = { reply };
    returned.get(id)?.cancel?.();
    returned.set(id, mark);
    let handed;
    try {
      if (!sessionOf(id, reply)) throw stale();
      const card = cards.known(id, reply, request);
      await sayContract(id, card);
      handed = prepare(id, card, null, { allow: true, always: false });
    } catch {
      if (returned.get(id) === mark) returned.delete(id);
      return tryAgain();
    }
    const results = await delivered(handed.answers);
    try {
      settle(id, handed, results);
    } catch {
      // No word at all can mean that it did reach the agent: only a failed write is tried again.
      if (results[0]?.[1] === 'writeFailed') tryAgain();
    }
  };
  /** The action waits for the plan: its card asks for the contract. */
  const held = (turn: TurnRef, { requestId, tool, input }: Permission, folder: string | null): boolean => {
    const { conversation: id, reply } = turn;
    if (isQuestion(tool) || planDemand(s, id, tool, input, folder)[0] === 'small') return false;
    if (!s.plans.holds(id, { requestId, tool, input })) return false;
    const card = {
      planBoundary: { tool, input },
      questions: [{ question: 'plan.contractQuestion', header: 'plan.label', multiSelect: false, options: [{ label: 'plan.stateContract', description: 'plan.contractDefault' }] }],
    };
    const automatic = s.sessions.live(id)?.permissions === 'dontAsk' && mayReturn(id, reply);
    cards.put(turn, { requestId, tool: QUESTION, input: card, askedAt: s.clock.now() }, undefined);
    if (automatic) void returnContract(turn, requestId, true);
    return true;
  };

  // ---- A request of the CLI ----

  /** What the plan's card carries: the mode it would go on in, and the revision it may approve under. */
  const planCard = (id: string, live: LiveSession, input: unknown): Record<string, unknown> => {
    const before = levels.takeBeforePlan(id);
    const mode = live.permissions === 'plan' ? (before ?? 'ask') : (live.permissions as PermissionMode);
    const plan = asText(field(input, 'plan'));
    // A plan the reply already shows stays on the card only for the person to edit.
    const shown = plan !== null && plan !== '' && (s.conversations.get(id)?.messages.at(-1)?.text.includes(plan) ?? false);
    return { ...(isRecord(input) ? input : {}), mode, modeRevision: levels.revision(id) ?? null, ...(shown ? { shown: true } : {}) };
  };
  /** A place nobody may touch: the credential folders, and in Full access the CLIs' own sign-ins and Faber's records. */
  const forbidden = async (tool: string, input: unknown, folder: string | null, full: boolean): Promise<boolean> => {
    // A Codex card carries its explanation and a patch its text beside the action; only the action decides a refusal.
    const action = (tool === 'command' ? field(input, 'command') : tool === 'fileChange' ? patchAction(input) : undefined) ?? input;
    if (!full) return touchesCredentials(action, folder, environment);
    // A command that names its own working folder runs there.
    const own = asText(field(input, 'cwd'));
    for (const part of tool === 'fileChange' ? partsOf(action) : [action]) {
      if (await touchesSignIn(part, folder, environment, tool)) return true;
      if (own !== null && (await touchesSignIn(part, folder === null ? own : join(folder, own), environment, tool))) return true;
    }
    return false;
  };
  const decide = (turn: TurnRef, live: LiveSession, request: Permission, folder: string | null, refused: boolean, landing: Landing): void => {
    const { conversation: id } = turn;
    const { requestId, tool } = request;
    const deny = (): void => void live.session.answer(requestId, false);
    let input = withoutMarks(tool, request.input);
    const plan = tool === PLAN;
    const question = isQuestion(tool);
    const full = live.permissions === 'dontAsk';
    if (plan) {
      if (live.vendor === 'codex' && live.permissions !== 'plan') return;
      input = planCard(id, live, input);
      if (live.vendor === 'codex') s.conversations.edit(id, 'approvals', (c) => void (c.codexPlan = true));
    }
    // A yes after Stop is stale, also one a rule would give: the process has not heard of the Stop yet.
    if (!question && s.conversations.get(id)?.stopped) return deny();
    if (!question && refused) return deny();
    // The person chose a stricter level and this process is about to end: what it still asks gets no answer of the old one.
    if (!question && strictness(levels.mode(id)) > strictness(live.permissions)) return deny();
    if (held(turn, { requestId, tool, input }, folder)) return;
    const publishes = needsPublishYes(id, tool, input);
    if (publishes) input = { ...(input as Record<string, unknown>), projectPublishApproval: true };
    // A server's own yes or no is a question to the person; only Codex's approval of a tool call is not.
    const form = tool.endsWith(FORM_TOOL) && (field(input, TOOL_CALL) ?? null) === null;
    const card: Permission = { requestId, tool, input };
    // Full access is full: what the CLI still holds back is answered yes at once, unless nobody can say what it writes.
    if (!question && !form && full && !publishes && !unnamedFiles(tool, input)) return allowNow(turn, [card], folder);
    // Plan never takes a remembered grant: nothing may change under it without a card.
    if (live.permissions !== 'plan' && levels.stands(id, tool) && !byHandOnly(id, card, folder, landing.loaded)) return allowNow(turn, [card], folder);
    cards.put(turn, { ...card, askedAt: s.clock.now() }, levels.epoch(id), { landing });
  };
  const asked: Answering['asked'] = async (turn, request) => {
    const { conversation: id, reply, sid } = turn;
    const { requestId, tool } = request;
    const live = s.sessions.live(id);
    // The process that asked is gone, and its request with it.
    if (live?.sid !== sid) return;
    const deny = (): void => void live.session.answer(requestId, false);
    if (isFabers(tool)) return deny();
    if (tooLarge(request.input)) {
      s.log('a request too large to be read was refused');
      return deny();
    }
    const open = deciding.get(id) ?? new Map<string, Permission>();
    if (open.has(requestId) || cards.shown(id, reply, requestId)) {
      // Another request under the same id: whichever one the person would answer may not be the one they read.
      open.delete(requestId);
      cards.drop(id, reply, [requestId]);
      return deny();
    }
    // Nothing on the disk decides a question. Its card comes at once: Codex ends the turn in the same breath as its plan.
    if (isQuestion(tool)) return decide(turn, live, request, null, false, NOWHERE);
    deciding.set(id, open.set(requestId, request));
    const folder = await folderOf(s, id);
    // Before the check, which may take a while: a link that changes meanwhile must not pass for the place it judged. The card
    // keeps it, to know at the person's yes whether one changed since.
    const landing = await landingOf(tool, request.input, folder);
    const full = live.permissions === 'dontAsk';
    // A check that fails refuses, never allows.
    let refused = await forbidden(tool, withoutMarks(tool, request.input), folder, full).catch(() => true);
    // A yes by a rule comes with no look of its own, so this is the last one.
    if (!refused && (full || (s.conversations.get(id) && levels.stands(id, tool)))) refused = (await stillThere([{ card: request, landing }], folder)).length === 0;
    const stillAsked = open.get(requestId) === request && open.delete(requestId);
    if (open.size === 0 && deciding.get(id) === open) deciding.delete(id);
    if (!stillAsked) return;
    const now = runs(id, sid);
    if (!now || s.sessions.live(id) !== live || replyOf(id, now.reply)?.status !== 'streaming') return deny();
    decide(now, live, request, folder, refused, landing);
  };

  return {
    asked,
    whyAsk(id, tool, input) {
      if (needsPublishYes(id, tool, input)) return 'publish';
      return riskyOnThisPc(s, id, tool, input, s.sessions.live(id)?.folder ?? null) ? 'risky' : null;
    },
    answer,
    again(id) {
      const turn = s.turns.current(id);
      if (!turn || s.conversations.get(id)?.stopped) return;
      for (const waits of cards.waiting(id, turn.reply)) {
        const known = cards.known(id, turn.reply, waits.requestId);
        const boundary = field(waits.input, 'planBoundary');
        const tool = asText(field(boundary, 'tool'));
        if (!known || known.answering || known.own || (isQuestion(waits.tool) && tool === null)) continue;
        askAnew(id, turn, tool === null ? waits : { requestId: waits.requestId, tool, input: field(boundary, 'input') });
      }
    },
    withdrawn(id, request) {
      deciding.get(id)?.delete(request);
      passing.get(id)?.delete(request);
      cards.withdrawn(id, request);
    },
    over(id) {
      deciding.get(id)?.clear();
      returned.get(id)?.cancel?.();
      returned.delete(id);
      cards.over(id);
    },
    gone(id) {
      deciding.delete(id);
      passing.delete(id);
      returned.get(id)?.cancel?.();
      returned.delete(id);
      cards.gone(id);
    },
  };
};
