// The context of a conversation's own agent: the compaction it asks for, the one "Keep going" makes by itself between two
// tasks, the person's "Compact now", and a fresh start.
//
// Nothing happens inside a turn: the CLI replaces the conversation with a summary, so a turn that goes on would lose what it
// still needs. Once the turn ended well, `due` asks the CLI and the conversation counts as at work (`compacting`), so what
// anybody sends waits in the queue. At the end the agent's own `next` goes behind what already waited, and the queue and
// "Keep going" go on from there. A long run rereads its whole context at every turn, and that is most of what it costs.
//
// A piece of `sessions`, which passes it what the CLI says; `turns` asks `due` before anything else goes out. Cost: a small
// object for each conversation that asked, and one timer of 30 s while a compaction runs.
import type { EngineEvent } from '../contract/driver.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { contextMessages, queueWaits, vendorDriver } from '../core/model.ts';
import { asked, request } from '../core/proof.ts';
import { Fail } from '../shared/failure.ts';
import type { ContextFill, Conversation, Vendor, Wake } from '../shared/model.ts';
import { CLEAR_PLANNED, clearedText, compactedText, compactFailedText, compactPlanned, contextSize, pinnedText, recallText } from './compact/words.ts';
import { BOUND } from './silence.ts';
import { room as rooms } from './waits/room.ts';

/** After a reply that closed a task, a context is worth compacting from a quarter of its window... */
const TASK_END_SHARE = 4;
/** ...and never below this many tokens: a model's base context alone is about half of it. */
const FLOOR = 80_000;
/** Seconds after which the reply it follows says that it takes long, and after which it is stopped. */
const NOTICE = 300;
const DEADLINE = BOUND;
/** A model on this PC reads the whole conversation again at its own speed. */
const LOCAL = 8;
/** Seconds between two looks at a running compaction. */
const EVERY = 30;
/** Notes of its own request one request may get in the middle of a turn. */
const MAX_RECALLS = 3;

/** Whether "Keep going" compacts before its next turn. */
export const boundaryDue = ({ used, window }: ContextFill, closedTask: boolean): boolean =>
  used >= (closedTask ? Math.max(FLOOR, Math.floor(window / TASK_END_SHARE)) : Math.floor(window / 5) * 3);

/** What only `turns` can do. contract-request: these on the `Turns` port. */
export interface CompactHooks {
  /** A turn runs and no tool of it is open: a note joins it at once. */
  betweenSteps(conversation: string): boolean;
  /** Puts Faber's message behind all that waits, whatever holds the conversation. It starts nothing. */
  queue(conversation: string, text: string, wake: Wake): void;
  /** Starts the next queued turn. `cut`: the last reply was stopped only so that the compaction could begin, and holds nothing. */
  drain(conversation: string, cut: boolean): void;
  /** Sends what the person asked to go out once a stopped conversation is free, if anything. */
  sendAsked(conversation: string): void;
  /** Nothing goes on by itself: says `turnEnded` for the last reply, which its own end could not say. */
  ended(conversation: string): void;
}
interface Plan {
  /** All the agent needs to go on, sent back to it word for word. */
  readonly next?: string;
  /** A fresh context instead of a summary, only right after this very reply. */
  readonly fresh?: string;
}
/** A compaction the CLI runs. */
interface Run {
  /** Undefined until a process that was closed is open again. */
  sid?: number;
  since: number;
  looked: number;
  /** Faber stopped it for its time. */
  cut: boolean;
  /** Its process is gone. */
  died: boolean;
  cancel?: () => void;
}
interface Held {
  plan?: Plan;
  run?: Run;
  /** The turn of "Keep going" it already compacted at: one that failed is not asked again in a loop. */
  boundary?: number;
  /** The next message carries the person's earlier words. */
  pin?: boolean;
  /** The note that carries them into the running turn, until it is known to be read. */
  recall?: string;
  /** Both, as they were before the last message took them along. */
  took?: Pick<Held, 'pin' | 'recall'>;
}
export interface Answer {
  readonly ok: boolean;
  readonly text: string;
}
const no = (text: string): Answer => ({ ok: false, text });
const wordsOf = (e: unknown): string => (e instanceof Fail ? `${e.key} ${e.detail ?? ''}` : e instanceof Error ? (e.stack ?? e.message) : 'unknown');
const recalled = (one: { readonly wake?: Wake }): boolean => one.wake?.why === 'wake.recalled';

export const compaction = (s: Services, hooks: CompactHooks) => {
  const held = new Map<string, Held>();
  const { whyNoRoom } = rooms(s);
  let closing = false;
  const get = (id: string): Read | undefined => s.conversations.get(id);
  const lost = (e: unknown): void => s.log(`a compaction went wrong: ${wordsOf(e)}`);
  const secs = (): number => s.clock.now() / 1000;
  const of = (id: string): Held => {
    const known = held.get(id);
    if (known) return known;
    const made: Held = {};
    held.set(id, made);
    return made;
  };
  const paused = (c: Read): boolean => c.projectId !== undefined && s.projects.paused(c.projectId);
  const mark = (id: string, on: boolean): void => {
    s.conversations.edit(id, 'sessions', (c) => {
      if (on) c.compacting = true;
      else delete c.compacting;
    });
    s.news.say('listed', { conversation: id });
    s.news.say('work', { conversation: id });
  };

  // ---- How long it takes ----

  const showTime = (id: string, minutes?: number): void => {
    const last = get(id)?.messages.at(-1);
    if (last?.role !== 'assistant') return;
    const now = last.stall;
    if (minutes === undefined ? now?.kind !== 'compacting' : now?.kind === 'compacting' && now.minutes === minutes) return;
    s.conversations.message(id, last.id, (m) => {
      if (minutes === undefined) delete m.stall;
      else m.stall = { kind: 'compacting', minutes };
    });
    s.turns.show(id, last.id, true);
    s.news.say('work', { conversation: id });
  };
  const look = (id: string, run: Run): void => {
    const now = secs();
    const live = s.sessions.live(id);
    // A turn Codex began by itself may still run before the compaction takes effect: its own watcher has that time.
    if (s.turns.current(id)) {
      run.since = now;
      run.looked = now;
      return;
    }
    // A jump of the clock is the PC asleep.
    const gap = now - run.looked;
    run.looked = now;
    if (gap > 4 * EVERY) run.since += gap;
    const took = now - run.since;
    if (!run.cut && took >= DEADLINE * (live?.vendor === 'local' ? LOCAL : 1)) {
      // Its plan stays: the end the CLI reports is a compaction that failed, and everything goes on from there.
      run.cut = true;
      live?.session.interrupt();
    }
    if (took >= NOTICE) showTime(id, Math.floor(took / 60));
  };
  const watch = (id: string, run: Run): void => {
    run.cancel = s.clock.after(EVERY * 1000, () => {
      if (closing || held.get(id)?.run !== run) return;
      try {
        look(id, run);
      } catch (e) {
        lost(e);
      }
      watch(id, run);
    });
  };

  // ---- Its end ----

  /** Forgets the running compaction, and answers what was to follow it. */
  const over = (id: string): Plan | undefined => {
    const h = held.get(id);
    if (!h) return undefined;
    const { plan, run } = h;
    delete h.plan;
    delete h.run;
    if (run) {
      run.cancel?.();
      showTime(id);
      mark(id, false);
    }
    return plan;
  };
  const queueNext = (id: string, { next }: Plan, ok: boolean): void => {
    if (next !== undefined) hooks.queue(id, ok ? compactedText(next) : compactFailedText(next), { why: ok ? 'wake.compacted' : 'wake.compactFailed' });
  };
  const goOn = (id: string): void => {
    const c = get(id);
    const last = c?.messages.at(-1);
    if (!c || !last) return;
    const cut = last.vendor === 'codex' && last.status === 'stopped' && last.error === undefined;
    hooks.drain(id, cut);
    if ((cut || last.status === 'done') && c.keepGoing && last.role === 'assistant') s.waits.goOn(id, last.id);
    // The conversation that started this one hears of it now.
    else hooks.ended(id);
  };
  const ended = (id: string, ok: boolean): void => {
    if (!held.get(id)?.run) return;
    const plan = over(id);
    if (!get(id) || closing) return;
    // Stop took the plan: nothing goes out by itself after it but what the person sent since.
    if (!plan) return hooks.sendAsked(id);
    queueNext(id, plan, ok);
    goOn(id);
  };
  /** The request may still run on the old thread: that writer goes, and nothing uses it again by itself. */
  const unconfirmed = (id: string): void => {
    const plan = over(id);
    s.waits.off(id);
    s.sessions.retire(id, true);
    const last = get(id)?.messages.at(-1);
    if (!plan || !last) return;
    queueNext(id, plan, false);
    if (last.role !== 'assistant') return;
    s.conversations.message(id, last.id, (m) => void (m.error = 'error.rewind.stopUnconfirmed'));
    s.turns.show(id, last.id, true);
    s.turns.showQueue(id);
  };

  // ---- Its start ----

  const lastPick = (c: Read) => {
    const last = c.messages.findLast((m) => m.role === 'assistant' && m.vendor !== undefined);
    if (!last?.vendor) throw new Fail('error.compact.busy');
    return { vendor: last.vendor, model: last.model ?? null, effort: last.effort ?? 'medium', reason: '', pace: null };
  };
  const ask = (id: string, run: Run): void => {
    const live = s.sessions.live(id);
    if (!live) throw new Fail('error.compact.busy');
    run.sid = live.sid;
    run.since = run.looked = secs();
    live.session.compact();
    watch(id, run);
  };
  /** The CLI closed its idle process: another resumes the session of the last reply, which holds the context. */
  const reopen = async (id: string, run: Run, c: Read): Promise<void> => {
    // A temporary chat's CLI keeps no session to resume: a new one would compact an empty conversation.
    if (c.temporary) throw new Fail('error.compact.busy');
    // Stop takes the plan away: no model is loaded for a compaction nobody waits for.
    await s.sessions.start(id, lastPick(c), 'compact', () => held.get(id)?.run === run && held.get(id)?.plan !== undefined && !closing);
    if (held.get(id)?.run !== run || closing) return;
    // Stopped, or its project paused, while the process opened.
    const now = get(id);
    if (!held.get(id)?.plan || !now || paused(now)) return ended(id, false);
    ask(id, run);
  };
  const begin = (id: string): Run => {
    const run: Run = { since: secs(), looked: secs(), cut: false, died: false };
    of(id).run = run;
    mark(id, true);
    return run;
  };

  const clear = (id: string, { next }: Plan): void => {
    const c = get(id);
    if (!c || next === undefined) return;
    const h = of(id);
    delete h.plan;
    // The first turn of a fresh context has every request already.
    delete h.pin;
    delete h.recall;
    s.sessions.retire(id, false);
    const requests = c.messages.filter((m) => m.role === 'user' && !m.wake).map((m) => m.text);
    const after = c.messages.at(-1)?.id;
    s.sessions.forgetAll(id);
    s.conversations.edit(id, 'sessions', (r) => {
      if (after !== undefined) r.freshAfter = after;
      delete r.context;
    });
    hooks.queue(id, clearedText(requests, next), { why: 'wake.cleared' });
    s.tell({ type: 'context', conversationId: id, context: null });
    s.news.say('listed', { conversation: id });
  };
  /** Starts what was asked for, once the agent's turn ended well. True while it starts or runs: nothing else goes out. */
  const due = (id: string): boolean => {
    const c = get(id);
    if (c?.compacting) return true;
    const h = held.get(id);
    if (!c || !h?.plan || closing || s.turns.current(id) || s.changes.blocked(id) || paused(c)) return false;
    const last = c.messages.at(-1);
    if (last?.status !== 'done') {
      // A turn that failed or was stopped takes its own request with it.
      if (last?.status !== 'streaming') delete h.plan;
      return false;
    }
    const { plan } = h;
    if (plan.fresh !== undefined) {
      if (plan.fresh === last.id) clear(id, plan);
      else delete h.plan;
      return false;
    }
    const run = begin(id);
    if (s.sessions.live(id)) ask(id, run);
    else {
      reopen(id, run, c).catch((e: unknown) => {
        s.log(`a compaction could not start: ${wordsOf(e)}`);
        if (held.get(id)?.run === run) ended(id, false);
      });
    }
    return true;
  };

  const plan = (id: string, made: Plan, text: string): Answer => {
    if (!s.sessions.live(id)) return no('this conversation has no running agent');
    if (get(id)?.compacting) return no('it is being compacted already');
    of(id).plan = made;
    return { ok: true, text };
  };

  s.news.on('sessionEnded', ({ conversation: id, sid }) => {
    const run = held.get(id)?.run;
    if (!run || run.sid !== sid) return;
    if (!run.died || closing) return void over(id);
    // After whoever heard of the death: what starts now is a new session.
    queueMicrotask(() => {
      if (held.get(id)?.run === run) ended(id, false);
    });
  });
  s.news.on('gone', ({ conversation }) => {
    held.get(conversation)?.run?.cancel?.();
    held.delete(conversation);
  });

  return {
    /** The agent asks how full its context is. */
    size: (id: string): Answer => ({ ok: true, text: contextSize(get(id)?.context) }),
    /** The agent asks for a compaction when its turn ends. */
    plan: (id: string, next?: string): Answer => plan(id, next === undefined ? {} : { next }, compactPlanned(next !== undefined)),
    /** The agent asks for a fresh context when its turn ends. */
    planClear(id: string, next: string): Answer {
      const last = get(id)?.messages.at(-1);
      return last?.role === 'assistant' ? plan(id, { next, fresh: last.id }, CLEAR_PLANNED) : no('this conversation has no turn under way');
    },
    /** The turn was stopped or failed: what it asked for goes with it. A compaction already running only loses what follows it. */
    drop(id: string): void {
      const h = held.get(id);
      if (h) delete h.plan;
      // Its process is still opening, and may never be: nobody waits for that.
      if (h?.run && h.run.sid === undefined) ended(id, false);
    },
    /** The agent asked for one, and it did not begin yet. */
    planned: (id: string): boolean => held.get(id)?.plan !== undefined && !held.get(id)?.run,
    due,
    /** "Keep going" is about to send its next turn: a large context is compacted first, and its end sends that turn. */
    atBoundary(id: string, reply: string): boolean {
      const c = get(id);
      if (!c?.keepGoing || !c.context || c.compacting || (c.goalFix !== undefined && s.goals.outOfMoney(id))) return false;
      const { turns } = c.keepGoing;
      const h = held.get(id);
      if (h?.plan || h?.boundary === turns) return false;
      const last = c.messages.findLast((m) => m.role === 'assistant');
      if (!boundaryDue(c.context, last?.id === reply && last.wrapUp !== undefined && !last.wrapUp.done)) return false;
      // It runs on the session that holds the context, which must be one Faber may spend on by itself.
      const live = s.sessions.live(id);
      if (!live || whyNoRoom(live.vendor, live.model) !== null) return false;
      const mine = of(id);
      mine.plan = {};
      if (due(id)) {
        mine.boundary = turns;
        return true;
      }
      delete mine.plan;
      return false;
    },
    /** The person's "Compact now", with nothing to follow it. */
    async now(id: string): Promise<void> {
      const c = await s.conversations.open(id);
      if (paused(c)) throw new Fail('reason.project.paused');
      if (c.compacting || held.get(id)?.plan) return;
      if (closing || s.turns.current(id) || s.changes.blocked(id) || queueWaits(c.queued) || c.messages.at(-1)?.status !== 'done') throw new Fail('error.compact.busy');
      const { vendor } = lastPick(c);
      // One made ready for another AI, picked in the composer, does not hold the context.
      const live = s.sessions.live(id);
      if (live && live.vendor !== vendor) s.sessions.retire(id, false);
      of(id).plan = {};
      const run = begin(id);
      if (s.sessions.live(id)) return ask(id, run);
      try {
        await reopen(id, run, c);
      } catch (e) {
        if (held.get(id)?.run === run) ended(id, false);
        throw e;
      }
    },
    /** An event of its session while it runs. True: it was about the compaction, or belongs to no reply. */
    heard(id: string, vendor: Vendor, event: EngineEvent): boolean {
      const run = held.get(id)?.run;
      const fatal = event.type === 'error' && event.fatal;
      if (!run || (s.turns.current(id) && !fatal && event.type !== 'compactFinished')) return false;
      switch (event.type) {
        case 'context':
        case 'contextParts':
        case 'compacted':
        case 'quota':
        case 'signals':
        case 'background':
        // A turn it began by itself: `turns` takes it in or stops it.
        case 'ownTurn':
          return false;
        case 'compactFinished':
          if (event.outcome === 'unconfirmed') unconfirmed(id);
          else ended(id, event.outcome === 'applied');
          return true;
        case 'done':
          // Codex reports the result apart, also when a reply of its own was refused or could not be stopped.
          if (vendor !== 'codex') ended(id, event.ok);
          return true;
        case 'error':
          if (event.fatal) run.died = true;
          else if (vendor !== 'codex') ended(id, false);
          return !event.fatal;
        default:
          return true;
      }
    },

    // ---- The person's own words, whoever compacted ----

    /** The CLI holds a summary now. In the middle of a turn the request goes back at once; otherwise with the next message. */
    compacted(id: string): void {
      const c = get(id);
      if (!c) return;
      const h = of(id);
      const onItsWay = h.recall !== undefined && !c.messages.some((m) => m.id === h.recall);
      const left = !onItsWay && !c.queued?.some(recalled) && request(c as Conversation).filter(recalled).length < MAX_RECALLS;
      const text = !c.compacting && !h.run && left && hooks.betweenSteps(id) ? recallText(asked(c as Conversation)) : undefined;
      if (text === undefined) return void (h.pin = true);
      const note = s.newId();
      h.recall = note;
      s.turns.sendByItself(id, text, { why: 'wake.recalled' }, note).catch(() => {
        if (h.recall !== note) return;
        delete h.recall;
        h.pin = true;
      });
    },
    /** The message about to go out, after the person's earlier words when a compaction may have lost them. */
    pinned(id: string, text: string): string {
      const c = get(id);
      const h = held.get(id);
      if (!c || !h || text.startsWith('/')) return text;
      const missed = h.recall !== undefined && !c.messages.some((m) => m.id === h.recall);
      if (!h.pin && !missed) return text;
      // The last two are the message being sent and the reply that answers it.
      const earlier = contextMessages(c as Conversation).slice(0, -2);
      const pin = pinnedText(earlier.filter((m) => m.role === 'user' && !m.wake).map((m) => m.text));
      return pin === undefined ? text : `${pin}\n\n${text}`;
    },
    /** The session took this message: only then are the words said. A command of the CLI goes alone, and they wait. */
    handed(id: string, text: string): void {
      const h = held.get(id);
      if (!h || text.startsWith('/')) return;
      h.took = { ...(h.pin && { pin: true }), ...(h.recall !== undefined && { recall: h.recall }) };
      delete h.pin;
      delete h.recall;
    },
    /** That message never left: the words go with the next one. */
    returned(id: string): void {
      const h = held.get(id);
      if (h?.took) Object.assign(h, h.took);
    },
    /** Asks what fills the context, part by part, with no turn. False when no open process can say. */
    parts(id: string): boolean {
      const live = s.sessions.live(id);
      if (!live || vendorDriver(live.vendor) !== 'claude') return false;
      live.session.contextUsage();
      return true;
    },
    stop(): void {
      closing = true;
      for (const { run } of held.values()) run?.cancel?.();
    },
  };
};
export type Compaction = ReturnType<typeof compaction>;
// contract-request: `Sessions.context` and `Turns.compacting`. Until then the two modules find each other's half here.
export type WithContext = { readonly context?: Compaction };
export type WithHooks = { readonly compacting?: CompactHooks };
export const contextOf = (s: Services): Compaction | undefined => (s.sessions as WithContext).context;
