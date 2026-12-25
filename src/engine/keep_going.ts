// "Keep going": the person tells a project conversation to go on while they are away, and each time a turn ends Faber sends
// the next one by itself, until the whole request is done and checked, the agent needs the person, only an AI billed per use
// is left, or the cap of turns is reached. Then it stops and says why on the reply. Quota never stops it: it moves to
// another AI, and with every AI out it waits for the first reset. An error passes after a longer rest each time, a turn that
// only waited rests before the next, and a question stays pending until the person answers. It survives a restart.
// It reacts to the end of a turn, to quota readings and to one timer for each conversation; it never polls.
import { asks, unansweredQuestion } from '../core/conversation_state.ts';
import { onThisPc, queueWaits } from '../core/model.ts';
import { edited } from '../core/nudge.ts';
import { REFUSED } from '../core/proof.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, KeepGoing, KeepWait, Message, Wake } from '../shared/model.ts';
import type { WithGoal } from './sessions.ts';
import { DELIVERY_UNKNOWN } from './silence.ts';
import { needsSend, permissionHoldsReturn } from './wait/rules.ts';
import { awayOf, BUSY_RETRY, COMMAND_GRACE, COMMAND_OWN, failure, MAX_MOVES, next, type Next, QUICK_MS, RETRY, START_WAIT } from './waits/next.ts';
import type { Others } from './waits/others.ts';
import { ACCOUNT, type Barred, BILLED, QUOTA, type Room, UNKNOWN } from './waits/room.ts';
import { STOP, stripStop } from './waits/stop_line.ts';
import type { Tools } from './waits/tools.ts';

/** What the agent is told at each turn Faber sends. The person sees `wake.keepGoing` in their language instead. */
export const CONTINUE = 'The person is away and asked you to keep going on your own until their whole request is done. Continue with the next item of your plan, or take the next task from the project\'s task list as its instructions describe, do it, and check it the way the project says. When the task you take next has nothing to do with what this conversation did so far, start it on a fresh context with your conversation tool\'s clear, when you have it. Do not stop to propose work or to ask for a go-ahead: decide what is yours to decide. Waiting on CI, a queue, a build, a monitor or a review is never a reason to stop: do the next item meanwhile. When nothing else can be done until it ends, say in one line what you wait for and end your turn without checking it again: Faber sends your next turn when a background command of yours ends, and after a few minutes otherwise. Stop only when the whole request is done and verified, or when only the person can decide something; in that case ask it with your question tool when you have one, and say exactly what you need. When the whole request is done and verified, end your closing message with the <|faber-wrap-up|> JSON block, outcome done, and say what you checked.';
/** The same for a model on this PC, which was never taught the block. */
export const CONTINUE_ON_THIS_PC = CONTINUE.replace(
  'end your closing message with the <|faber-wrap-up|> JSON block, outcome done, and say what you checked.',
  `say what you checked and end with this line alone: ${STOP}`,
);
const CLOSE_AGAIN = 'Faber sends this, not the person: your previous done conclusion was rejected. Write your whole closing message to the person again, since only the last one stays open, and end it with the <|faber-wrap-up|> JSON block.';
/** The shared service died with a message in it: whether it arrived is not known, so only the person sends it again. */
const HALT_DELIVERY_UNKNOWN = 'reason.keepGoing.deliveryUnknown';

const planCard = (m: Readonly<Message> | undefined): boolean => m?.permissions?.some((p) => p.tool === 'ExitPlanMode') ?? false;
const pendingQuestion = (m: Readonly<Message>): boolean => unansweredQuestion(m as Message) || (m.wrapUp !== undefined && asks(m.wrapUp));
const changedFiles = (m: Readonly<Message>): boolean => m.tools?.some((t) => !t.declined && t.ok !== false && edited(t).length > 0) ?? false;
/** A reply to Keep going's own prompt that ended well with no words, no steps and no closing box. */
const emptyReply = (c: Read, at: number): boolean => {
  const [asked, m] = [c.messages[at - 1], c.messages[at]];
  const own = asked?.role === 'user' && (asked.wake?.why === 'wake.keepGoing' || asked.wake?.why === 'wake.stuck');
  return own && m?.role === 'assistant' && m.status === 'done' && m.text.trim() === '' && !m.tools?.length && m.wrapUp === undefined;
};
const keyOf = (e: unknown): string => (e instanceof Fail ? e.key : 'error.turnFailed');

/** The rest a conversation is in, for as long as its timer runs. */
interface Rest {
  readonly cancel: () => void;
  /** The command it waited for ended: when the original wait was to be over, in case another one starts. */
  readonly limit?: number;
  /** Something ran while it rested: the end of that is what cuts the rest short. */
  works: boolean;
  /** The session whose process took that away: the rest is cut short once that session is over. */
  gone?: number;
}

export const keepGoing = (s: Services, t: Tools, room: Room, others: Others) => {
  const rests = new Map<string, Rest>();
  /** Moves to another AI inside the turn that runs. */
  const moves = new Map<string, number>();
  /** The next turn is on its way: a timer and a quota reading at the same moment send one. */
  const sending = new Set<string>();

  const get = (id: string): Read | undefined => s.conversations.get(id);
  const edit = (id: string, change: (kg: KeepGoing) => void): void => {
    s.conversations.edit(id, 'waits', (c) => {
      if (!c.keepGoing) return;
      const kg = { ...c.keepGoing };
      change(kg);
      c.keepGoing = kg;
    });
  };
  const moved = (id: string): void => {
    s.news.say('listed', { conversation: id });
    s.news.say('work', { conversation: id });
  };
  const endRest = (id: string): void => {
    rests.get(id)?.cancel();
    rests.delete(id);
  };
  const letGo = (id: string): void => {
    endRest(id);
    moves.delete(id);
  };
  const atRest = (id: string, reply: string): boolean => {
    const last = get(id)?.messages.at(-1);
    return last?.id === reply && last.status !== 'streaming' && !s.turns.current(id);
  };

  // ---- What it did while the person was away, on the newest reply and no other ----

  const noteAway = (id: string, reply: string, kg = get(id)?.keepGoing): void => {
    const away = kg && awayOf(kg, s.clock.now());
    if (!away) return;
    for (const m of [...(get(id)?.messages ?? [])]) {
      if (m.role !== 'assistant' || (m.id !== reply && !m.away)) continue;
      s.conversations.message(id, m.id, (one) => {
        if (m.id === reply) one.away = away;
        else delete one.away;
      });
      s.turns.show(id, m.id, true);
    }
  };

  // ---- Resting and stopping ----

  const arm = (id: string, reply: string, secs: number, why: KeepWait['why'], limit?: number): void => {
    if (!get(id)?.keepGoing) return;
    endRest(id);
    edit(id, (kg) => {
      delete kg.waitUntil;
      kg.waiting = { why, until: t.secs() + secs };
    });
    rests.set(id, { cancel: t.later(secs, () => wake(id, reply)), works: others.work(id) !== null, ...(limit === undefined ? {} : { limit }) });
    s.turns.showQueue(id);
    s.turns.show(id, reply, true);
    moved(id);
  };
  /** A wait ended: the conversation goes on if it still waits for exactly this, with nothing newer in it. */
  const wake = (id: string, reply: string): void => {
    rests.delete(id);
    const c = get(id);
    if (!c?.keepGoing?.waiting) return;
    if (c.waitingOn) {
      // The reports of the conversations it started wake it, and its row must not go on naming a rest that is over.
      edit(id, (kg) => delete kg.waiting);
      s.turns.showQueue(id);
      return moved(id);
    }
    if (!atRest(id, reply)) return;
    edit(id, (kg) => {
      delete kg.waiting;
      delete kg.failedOn;
    });
    goOnNow(id, reply);
  };
  /** It stops by itself: the reply says why, and the shell tells the person. */
  const halt = (id: string, reply: string, why: string): void => {
    const c = get(id);
    if (!c?.keepGoing) return;
    const kg = c.keepGoing;
    s.conversations.edit(id, 'waits', (r) => delete r.keepGoing);
    others.dropOwnTurns(id);
    noteAway(id, reply, kg);
    s.conversations.message(id, reply, (m) => void (m.halt = why));
    const vendor = c.messages.find((m) => m.id === reply)?.vendor;
    s.turns.showQueue(id);
    s.turns.show(id, reply, true);
    moved(id);
    s.tell({ type: 'halted', conversationId: id, title: c.title, why, vendor: vendor ?? null });
    letGo(id);
    t.settled(id);
  };
  /** A failure waits and tries again, or ends it. A reply counts once, however many ways report it. */
  const failWait = (id: string, reply: string, error: string): void => {
    const kg = get(id)?.keepGoing;
    if (!kg || kg.failedOn === reply) return;
    const then = failure(kg, error);
    edit(id, (now) => {
      now.failed += 1;
      now.lastError = error;
      now.failedOn = reply;
    });
    follow(id, reply, then);
  };
  /**
   * Goes on with the AIs the folder keeps out: at once, unless looking at the folder changes what follows. Then a new turn, a
   * Stop or the switch meanwhile takes its place.
   */
  const knowing = (id: string, then: (barred: Barred) => void): void => {
    if (room.unsure(id).length === 0) return then([]);
    const newest = get(id)?.messages.at(-1)?.id;
    room
      .barred(id)
      .then((barred) => {
        const c = get(id);
        if (!t.closing() && c?.keepGoing && !s.turns.current(id) && c.messages.at(-1)?.id === newest) then(barred);
      })
      .catch(t.lost);
  };
  /**
   * Every AI out of quota is a wait, never an end: it goes on at the first known reset, or looks again after a while. An
   * account not read yet rests like a failure. Any other reason stops it.
   */
  const waitForRoom = (id: string, reply: string, why: string, barred?: Barred): void => {
    if (why === UNKNOWN) return failWait(id, reply, 'error.billingUnknown');
    if (why === ACCOUNT) return arm(id, reply, RETRY, 'account');
    if (why !== QUOTA) return halt(id, reply, why);
    if (barred) waitForQuota(id, reply, barred);
    else knowing(id, (found) => waitForQuota(id, reply, found));
  };
  const waitForQuota = (id: string, reply: string, barred: Barred): void => {
    // Another AI has room and the turn was not moved: each such try counts as a failure and rests, so a door that says yes
    // while the turn keeps failing never loops.
    if (room.nextTurn(id, barred) === null) return failWait(id, reply, 'error.quotaOut');
    if (!get(id)?.keepGoing) return;
    // Never sooner than half a minute, so a reset the ledger has not caught up with yet is not asked about in a loop.
    const at = Math.max(room.backAt(id, barred) ?? t.secs() + RETRY, t.secs() + 30);
    endRest(id);
    moves.delete(id);
    edit(id, (kg) => {
      kg.waitUntil = at;
      delete kg.waiting;
    });
    moved(id);
    rests.set(id, {
      works: false,
      cancel: t.later(at - t.secs() + 5, () => {
        rests.delete(id);
        if (get(id)?.keepGoing?.waitUntil !== at || !atRest(id, reply)) return;
        edit(id, (kg) => delete kg.failedOn);
        others.retryLimits();
        goOnNow(id, reply);
      }),
    });
  };
  /** A turn could not be sent or ended in an error. */
  const trouble = (id: string, reply: string, error: string): void => {
    switch (error) {
      case 'error.update.activeOperations':
        return arm(id, reply, BUSY_RETRY, 'busy');
      case 'error.quotaOut':
      case 'error.quotaWait':
        return waitForRoom(id, reply, QUOTA);
      case 'error.billedPerUse':
        return waitForRoom(id, reply, BILLED);
      case 'reason.goal.cap':
        return halt(id, reply, error);
      case DELIVERY_UNKNOWN:
        return halt(id, reply, HALT_DELIVERY_UNKNOWN);
      default:
        return failWait(id, reply, error);
    }
  };
  const follow = (id: string, reply: string, then: Next, barred?: Barred): void => {
    if (then === 'continue') return;
    if ('halt' in then) return waitForRoom(id, reply, then.halt, barred);
    arm(id, reply, then.wait, then.why);
  };
  const haltForQuestion = (id: string, reply: string): boolean => {
    const last = get(id)?.messages.at(-1);
    if (last?.id !== reply || !pendingQuestion(last)) return false;
    halt(id, reply, 'reason.keepGoing.asked');
    return true;
  };

  // ---- Going on ----

  /** Whether the last reply failed with this error already, and what follows was decided there. */
  const reported = (id: string, error: string): boolean => {
    const last = get(id)?.messages.at(-1);
    return last?.role === 'assistant' && last.status === 'error' && last.error === error;
  };
  /** One send at a time; its refusal decides what follows, unless the reply it failed on already did. */
  const send = (id: string, reply: string, work: () => Promise<void>, failed: () => void = () => {}): void => {
    if (sending.has(id)) return;
    sending.add(id);
    work()
      .then(() => undefined, (e: unknown) => ({ error: keyOf(e) }))
      .then((refused) => {
        sending.delete(id);
        if (!refused || !get(id)?.keepGoing) return;
        failed();
        if (!reported(id, refused.error)) trouble(id, reply, refused.error);
      })
      .catch(t.lost);
  };
  /** What a refused conclusion is told, when the reply had one. */
  const repairOf = (c: Read, reply: string): [string, Wake] | undefined => {
    const message = c.messages.find((m) => m.id === reply);
    const refused = message?.conclusionError;
    if (!refused?.startsWith(REFUSED)) return undefined;
    if (message?.checks?.state === 'failed') return [refused, { why: 'wake.checksFixing', checks: (message.checks.failed ?? []).map((f) => f.command) }];
    return [`${others.correctConclusion(c.id) ?? CLOSE_AGAIN}\n${[...refused].slice(0, 2000).join('')}`, { why: 'wake.conclusion' }];
  };
  const sendNext = (id: string, reply: string): void => {
    if (sending.has(id) || haltForQuestion(id, reply)) return;
    // A large context is compacted first; its end comes back here.
    if (s.sessions.compactAtBoundary(id, reply)) return;
    const c = get(id);
    if (!c) return;
    let nextTurn = repairOf(c, reply);
    if (!nextTurn) {
      const gate = others.dry.gate(id);
      if (gate === 'halt') return halt(id, reply, 'reason.keepGoing.stuck');
      nextTurn = gate === 'go' ? [onThisPc(c as Conversation) ? CONTINUE_ON_THIS_PC : CONTINUE, { why: 'wake.keepGoing' }] : [gate.ask, { why: 'wake.stuck' }];
    }
    edit(id, (kg) => {
      kg.turns += 1;
      delete kg.failedOn;
    });
    moves.delete(id);
    const [said, wakes] = nextTurn;
    // An ask that never went out has not been made: the next end of a turn asks again.
    send(id, reply, () => t.send(id, said, wakes), () => void (wakes.why === 'wake.stuck' && others.dry.unask(id)));
  };
  /** After the queue went out. A message still waiting after a failure is the next turn once the rest ends. */
  const after = (id: string, reply: string): void => {
    if (haltForQuestion(id, reply)) return;
    const c = get(id);
    // The end of a compaction comes back here.
    if (!c?.keepGoing || c.waitingOn || c.compacting) return;
    const last = c.messages.at(-1);
    if (s.turns.current(id) || last?.status === 'streaming' || last?.checks?.state === 'running' || planCard(last)) return;
    if (!queueWaits(c.queued)) return sendNext(id, reply);
    const waiting = c.queued?.find((q) => !q.held && !needsSend(q));
    if (!waiting || waiting.sending || permissionHoldsReturn(c, waiting)) return;
    moves.delete(id);
    edit(id, (kg) => delete kg.failedOn);
    send(id, reply, () => others.sendQueued(id, waiting.id));
  };
  /** Turned on after a reply that ended, or a wait that ended: a rest not over yet holds it, and so does a lack of room. */
  const goOnNow = (id: string, reply: string, known?: Barred): void => {
    if (haltForQuestion(id, reply)) return;
    const c = get(id);
    if (!c?.keepGoing) return;
    const last = c.messages.at(-1);
    if (c.queued?.length && last?.error === DELIVERY_UNKNOWN) return halt(id, reply, HALT_DELIVERY_UNKNOWN);
    if (c.waitingOn || c.keepGoing.waiting || planCard(last)) return;
    const go = (barred: Barred): void => {
      const why = room.nextTurn(id, barred);
      if (why !== null) return waitForRoom(id, reply, why, barred);
      if (get(id)?.keepGoing?.waitUntil !== undefined) {
        endRest(id);
        edit(id, (kg) => delete kg.waitUntil);
        moved(id);
      }
      after(id, reply);
    };
    if (known) go(known);
    else knowing(id, go);
  };

  // ---- The end of a turn ----

  /** The stop line leaves every reply, on or off: an agent told about it once may write it again later. */
  const takeStopLine = (id: string, m: Readonly<Message>): boolean => {
    const found = stripStop(m.text);
    if (!found) return false;
    const { text, at } = found;
    s.conversations.message(id, m.id, (one) => {
      one.text = text;
      if (one.activityEnd !== undefined) one.activityEnd = at(one.activityEnd);
      if (one.textBreaks) one.textBreaks = one.textBreaks.map(at).filter((b) => b < text.length);
      if (one.tools) one.tools = one.tools.map((tool) => (tool.at === undefined ? tool : { ...tool, at: at(tool.at) }));
      if (one.thinkingMarks) one.thinkingMarks = one.thinkingMarks.map((mark) => ({ ...mark, at: at(mark.at) }));
    });
    return true;
  };
  /**
   * The reply that ended is read before a message the person queued goes out, so a turn of theirs in between never hides it.
   * Answers the reply to go on from once the queue went out.
   */
  const read = (id: string, reply: string): string | null => {
    const m = get(id)?.messages.at(-1);
    if (m?.id !== reply || m.role !== 'assistant') return null;
    const stripped = takeStopLine(id, m);
    const c = get(id);
    if (!c?.keepGoing || c.waitingOn || planCard(m)) return null;
    const at = c.messages.length - 1;
    // Its own turn after a background command brings news: what follows it goes out at once.
    const news = c.messages[at - 1]?.wake?.why === 'wake.commandDone';
    const silentTwice = at >= 3 && emptyReply(c, at) && emptyReply(c, at - 2);
    const spoke = silentTwice ? c.messages.findLast((one, i) => one.role === 'assistant' && !emptyReply(c, i))?.id : undefined;
    const haltOn = spoke ?? reply;
    if (silentTwice) s.conversations.message(id, reply, (one) => void (one.halt = 'reason.keepGoing.silent'));
    const ok = m.status === 'done';
    // One already failed and decided on is not decided on twice.
    if (!ok && c.keepGoing.failedOn === reply) return null;
    endRest(id);
    moves.delete(id);
    edit(id, (kg) => {
      delete kg.waitUntil;
      delete kg.waiting;
    });
    if (!ok) {
      trouble(id, reply, m.error ?? 'error.turnFailed');
      return null;
    }
    const refused = m.conclusionError?.startsWith(REFUSED) ?? false;
    const command = others.work(id) !== null;
    // A quick turn that changed no file only waited or looked ("still compiling"), whatever tools it used to look.
    const waited = !news && !refused && !changedFiles(m) && s.clock.now() - m.at < QUICK_MS;
    const inRow = waited ? c.keepGoing.idle + 1 : 0;
    // One quick look is work like any other. With no tool at all, a command of its own still running, or for the second time
    // in a row, it is a wait, and a wait does not count toward the cap.
    const idle = waited && (!m.tools?.length || command || inRow >= 2);
    const decided = { ...c.keepGoing, idle: inRow, work: c.keepGoing.work + (idle ? 0 : 1) };
    edit(id, (kg) => {
      Object.assign(kg, { idle: decided.idle, work: decided.work, failed: 0 });
      delete kg.lastError;
    });
    noteAway(id, haltOn);
    const saidStop = !refused && (stripped || (m.wrapUp?.done ?? false));
    let then: Next;
    if (pendingQuestion(m)) then = { halt: 'reason.keepGoing.asked' };
    else if (silentTwice) then = { halt: 'reason.keepGoing.silent' };
    else if (m.wrapUp?.proof?.labelled) then = { halt: 'reason.keepGoing.checks' };
    else {
      const turn = { asked: false, saidStop, idle, command };
      const anyway = next(decided, turn, null);
      const stops = anyway !== 'continue' && 'halt' in anyway;
      if (!stops && room.unsure(id).length > 0) {
        knowing(id, (barred) => {
          const sure = next(decided, turn, room.nextTurn(id, barred));
          if (sure === 'continue') after(id, reply);
          else follow(id, reply, sure, barred);
        });
        return null;
      }
      then = next(decided, turn, room.nextTurn(id));
    }
    if (then === 'continue') return reply;
    follow(id, 'halt' in then ? haltOn : reply, then);
    return null;
  };

  /** The person's Stop, or the switch: nothing more goes out by itself. */
  const off = (id: string, away: boolean): void => {
    const kg = get(id)?.keepGoing;
    if (!kg) return;
    s.conversations.edit(id, 'waits', (c) => delete c.keepGoing);
    others.dropOwnTurns(id);
    const last = get(id)?.messages.findLast((m) => m.role === 'assistant')?.id;
    if (away && last !== undefined) noteAway(id, last, kg);
    letGo(id);
    s.turns.showQueue(id);
    if (last !== undefined) s.turns.show(id, last, true);
    moved(id);
    // A conversation an agent started reports once, when its list ends, not at every turn of it.
    t.settled(id);
  };

  const onCommand = (id: string): KeepWait | undefined => {
    const c = get(id);
    const waiting = c?.stopped || c?.archivedAt !== undefined ? undefined : c?.keepGoing?.waiting;
    return waiting?.why === 'command' ? waiting : undefined;
  };

  /** Its background commands began or ended. `told`: its CLI tells the agent itself, and Faber's turn is only the net. */
  const commandsMoved = (id: string, told: boolean): void => {
    const waiting = onCommand(id);
    const rest = rests.get(id);
    const reply = get(id)?.messages.at(-1);
    if (!waiting || !rest || reply?.role !== 'assistant') return;
    const works = others.work(id) !== null;
    const over = !works && rest.works;
    rest.works = works;
    if (over && rest.limit === undefined) arm(id, reply.id, told ? COMMAND_OWN : COMMAND_GRACE, 'command', waiting.until);
    if (!works || rest.limit === undefined) return;
    // Another one started: it waits again, for no longer than it would have.
    const left = rest.limit - t.secs();
    if (left > 0) return arm(id, reply.id, left, 'command');
    endRest(id);
    wake(id, reply.id);
  };

  return {
    read,
    after,
    halt,
    off: (id: string) => off(id, true),
    onCommand,
    async set(id: string, on: boolean): Promise<void> {
      const c = await s.conversations.open(id);
      if (on && c.area !== 'project') throw new Fail('error.keepGoing');
      if (on === (c.keepGoing !== undefined)) return;
      if (!on) return off(id, false);
      s.conversations.edit(id, 'waits', (r) => void (r.keepGoing = { turns: 0, work: 0, failed: 0, idle: 0, since: s.clock.now(), switches: 0, answered: 0 }));
      // The goal that a Stop held in Codex's own thread may go on again.
      (s.sessions as Partial<WithGoal>).rearmGoal?.(id);
      others.dropOwnTurns(id);
      s.turns.showQueue(id);
      moved(id);
      const last = c.messages.at(-1);
      // A compaction under way owns the continuation until it ends.
      if (last?.role === 'assistant' && last.status !== 'streaming' && !c.compacting && !s.turns.current(id)) goOnNow(id, last.id);
    },
    /** Faber just opened: it goes on after a short wait for the accounts. A rest it was in goes on for what is left of it. */
    async resume(id: string): Promise<void> {
      const c = await s.conversations.open(id);
      if (!c.keepGoing) return;
      const reply = c.messages.findLast((m) => m.role === 'assistant')?.id;
      if (reply === undefined) return void s.conversations.edit(id, 'waits', (r) => delete r.keepGoing);
      // The reports of the conversations it started wake it, not a timer.
      if (c.waitingOn) return edit(id, (kg) => delete kg.waiting);
      const saved = c.keepGoing.waiting;
      const left = (saved?.until ?? 0) - t.secs();
      // A command it waited for ended with the Faber that ran it.
      if (saved && saved.why !== 'command' && left > START_WAIT) arm(id, reply, left, saved.why);
      else arm(id, reply, START_WAIT, 'start');
    },
    /** A reply that never ran, or whose move failed: nothing will end it again, so what follows is decided here. */
    failed(id: string, reply: string): void {
      const c = get(id);
      const last = c?.messages.at(-1);
      if (!c?.keepGoing || c.keepGoing.waiting || c.keepGoing.waitUntil !== undefined || last?.id !== reply || last.status !== 'error') return;
      trouble(id, reply, last.error ?? 'error.turnFailed');
    },
    /** A turn started, whoever sent it: its end decides again. */
    started(id: string): void {
      const kg = get(id)?.keepGoing;
      if (!kg) return;
      endRest(id);
      if (kg.waiting || kg.waitUntil !== undefined)
        edit(id, (now) => {
          delete now.waiting;
          delete now.waitUntil;
        });
    },
    /** A quota reading came in: a conversation that waits for quota goes on now when an AI has room again. */
    recheck(): void {
      for (const c of [...s.conversations.loaded()]) {
        const { id } = c;
        const last = c.messages.at(-1);
        if (c.keepGoing?.waitUntil === undefined || last?.role !== 'assistant' || !atRest(id, last.id)) continue;
        if (c.projectId !== undefined && s.projects.paused(c.projectId)) continue;
        knowing(id, (barred) => void (room.nextTurn(id, barred) === null && goOnNow(id, last.id, barred)));
      }
    },
    commandsMoved,
    /**
     * The process of session `sid` went with the last command. While that session is still the conversation's, its next turn
     * would go to it: the rest waits for its end. Once another took its place, the rest may be that one's and keeps its time.
     */
    commandsLost(id: string, sid: number): void {
      const rest = rests.get(id);
      const live = s.sessions.live(id);
      if (!rest || !live || others.work(id) !== null) return;
      if (rest.works && live.sid === sid) rest.gone = sid;
      rest.works = false;
    },
    /** A session is over: a rest that waited for that, and is still the same one, is cut short. */
    sessionOver(id: string, sid: number): void {
      const rest = rests.get(id);
      if (rest?.gone !== sid) return;
      delete rest.gone;
      rest.works = true;
      commandsMoved(id, false);
    },
    /** Another move to an AI with room inside the turn that runs, while the count allows it. */
    anotherMove(id: string): boolean {
      if (!get(id)?.keepGoing) return false;
      const count = (moves.get(id) ?? 0) + 1;
      moves.set(id, count);
      return count <= MAX_MOVES;
    },
    /** The work moved to an AI of another vendor. */
    switched: (id: string): void => edit(id, (kg) => void (kg.switches += 1)),
    forget: letGo,
  };
};
export type Keeping = ReturnType<typeof keepGoing>;
