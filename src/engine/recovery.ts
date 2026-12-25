// A turn whose account ran out goes on: on another model of the same AI, on another AI with room, or on its own when the quota
// is back. What the person picked by hand moves only when they say so, and paid credits need their yes for that one reply.
import type { Dispatch, Services } from '../contract/ports.ts';
import type { Read, TurnRef } from '../contract/state.ts';
import { recovery as recoveryAct } from '../core/act.ts';
import { familyOf, QUEUE_SECS, recoveryFor } from '../core/budget.ts';
import { isEmpty, partialOf, plan, recent, SUMMARY_WORDS, withFull, withSummary } from '../core/handover.ts';
import { contextMessages, resumable } from '../core/model.ts';
import { type Asked, BEST_SCOPES, candidates, CHECKS, KINDS, LEVELS, pick as pickOf, ROUTER, SCOPES } from '../core/route.ts';
import { words } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, Message, Pick, Recovery, Vendor } from '../shared/model.ts';
import type { Auto } from './auto.ts';
import { computerOf } from './computer.ts';
import type { Accounts } from './routing/books.ts';
import { byHand as pickedByHand } from './routing/paid.ts';

const SUMMARY_LIMIT = 30_000;
const SUMMARISE = 'Summarise the conversation in at most 600 words. Keep goals, decisions, file changes, tool effects and unfinished work. Do not execute tools or answer the user.';
const QUOTA = new Set(['error.quotaOut', 'error.quotaWait']);
const MOVED = 'act.recovery.moved';
const ALONE = { userTurn: { byHand: false } } as const;

/** contract-request: `whole` on `Dispatch`. The text already carries the conversation: nothing said before goes in front of it. */
type Work = Dispatch & { readonly whole?: true };
/** contract-request: these two on `Waits`, whose record of "Keep going" counts the moves. */
interface Moves {
  anotherMove(conversation: string): boolean;
  switched(conversation: string): void;
}

/** What one reply was asked to do, kept while it is the last one. */
interface Transfer {
  readonly reply: string;
  pick: Pick;
  /** The request without the conversation before it. */
  readonly request: string;
  readonly byHand: boolean;
  retried: boolean;
  /** It runs on another AI than `pick` now. */
  moving: boolean;
  readonly check: Asked['check'];
  readonly scope: Asked['scope'];
  readonly confidence: number;
}
export interface RecoveryParts {
  readonly accounts: Accounts;
  readonly auto: Auto;
  readonly mayRun: (conversation: string, vendor: Vendor) => Promise<boolean>;
  /** Faber may ask this model something on the side now. */
  readonly mayAsk: (vendor: Vendor, model: string) => boolean;
  readonly confidence: (conversation: string) => number | undefined;
}
export interface Recover {
  /** False when there is nothing more to do for the reply: the caller ends it. */
  recover(conversation: string, reply: string): Promise<boolean>;
  /** The person moves it to another AI, also when they had picked the model. */
  move(conversation: string, reply: string): void;
  waitForReset(conversation: string, reply: string): Promise<void>;
  /** The person's yes to paid credits, for this one reply on this one vendor. */
  approve(conversation: string, reply: string, vendor: Vendor): Promise<void>;
  /** The reply that is about to start has that yes. Without `reply`, only while this file starts it. */
  allowed(vendor: Vendor, reply: string | undefined): boolean;
  /** The turn that runs has it. */
  approved(turn: OfTurn, vendor: Vendor): boolean;
  /** The person chose this model for this request, and Faber did not send it again by itself. */
  chosen(turn: OfTurn): boolean;
  /** Its account stopped paying in the middle: a turn that may go on elsewhere does. */
  goOn(turn: TurnRef): boolean;
  /** A turn that moved did not end well on its new AI: its reply is put back as it was and says so. False when it did not move, or
   * when its limit ended it with "Keep going" on, which moves it again. */
  moveBroke(turn: OfTurn, limit: boolean): boolean;
  /** Stop: the last reply neither waits, moves nor may go on any more. True when it had ended for its quota and offered that. */
  stopWaiting(conversation: string): boolean;
  /** Replies whose hour came while the PC slept. */
  due(): void;
  close(): void;
}
type OfTurn = Readonly<{ conversation: string; reply: string }>;

const keyOf = (e: unknown): string => (e instanceof Fail ? e.key : 'error.driverStopped');
const oneOf = <T extends string>(known: readonly T[], said: string | undefined, otherwise: T): T => known.find((k) => k === said) ?? otherwise;

export const recoveryOf = (s: Services, { accounts, auto, mayRun, mayAsk, confidence }: RecoveryParts): Recover => {
  const transfers = new Map<string, Transfer>();
  const consents = new Map<string, { readonly reply: string; readonly vendor: Vendor; sent: boolean }>();
  /** Replies Faber started again by itself. */
  const alone = new Map<string, string>();
  const timers = new Map<string, () => void>();
  /** The summaries being written for another AI. */
  const writing = new Map<string, AbortController>();
  /** Set only while `turns.dispatch` asks whether it may start. */
  let allowing: Vendor | undefined;
  let closing = false;

  const soft = <T>(ask: () => T, otherwise: T): T => {
    try {
      return ask();
    } catch (e) {
      s.log(`a step of a turn's recovery was left out: ${keyOf(e)}`);
      return otherwise;
    }
  };
  const moves = s.waits as unknown as Partial<Moves>;
  const lastOf = (id: string): Readonly<Message> | undefined => s.conversations.get(id)?.messages.at(-1);
  const change = (id: string, reply: string, make: (m: Message) => void): void => {
    s.conversations.message(id, reply, make);
    s.turns.show(id, reply, true);
  };
  const keepsGoing = (id: string): boolean => s.conversations.get(id)?.keepGoing !== undefined;
  /** The reply is still the one at work: nobody stopped it, ended it or sent another. */
  const active = (id: string, reply: string): boolean => {
    const last = lastOf(id);
    return !closing && last?.id === reply && last.status === 'streaming';
  };

  // ---- What was asked ----

  const placeOf = (c: Read) => (file: string): string => (c.area === 'chat' ? `attachments/${file}` : `${s.dataDir}/attachments/${c.id}/${file}`);
  const questionOf = (c: Read, reply: string): Readonly<Message> | undefined => c.messages.slice(0, c.messages.findLastIndex((m) => m.id === reply)).findLast((m) => m.role === 'user');
  const requestOf = (c: Read, asked: Readonly<Message>): string => {
    const files = asked.attachments ?? [];
    if (files.length === 0) return asked.text;
    return `${asked.text}\n\nAttached files${c.area === 'chat' ? ' (in your working folder)' : ''}:\n${files.map((file) => `- ${placeOf(c)(file)}`).join('\n')}`;
  };
  /** `saved`: the reply comes from an earlier run of Faber. An older file says nothing of who chose the model: then the person did. */
  const transferOf = (id: string, reply: string, saved = false): Transfer | undefined => {
    const held = transfers.get(id);
    if (held?.reply === reply) return held;
    const c = s.conversations.get(id);
    const m = c?.messages.at(-1);
    const asked = c && questionOf(c, reply);
    if (!c || m?.id !== reply || m.vendor === undefined || !asked) return undefined;
    const sized = m.acts?.findLast((a) => a.kind === 'route')?.params;
    const kept = m.recovery;
    const made: Transfer = {
      reply,
      pick: kept?.pick ?? { vendor: m.vendor, model: m.askedModel ?? m.model ?? null, effort: m.effort ?? 'medium', reason: m.reason ?? 'reason.chosen', pace: m.pace ?? null },
      request: requestOf(c, asked),
      byHand: kept?.by_hand ?? (saved || chosen({ conversation: id, reply })),
      retried: kept?.retried ?? false,
      moving: false,
      check: oneOf(CHECKS, kept?.check ?? sized?.check, 'glance'),
      scope: oneOf([...SCOPES, ...BEST_SCOPES], kept?.scope ?? sized?.scope, 'tight'),
      confidence: kept?.confidence ?? confidence(id) ?? 0.95,
    };
    transfers.set(id, made);
    return made;
  };
  const kept = (t: Transfer): Recovery => ({ pick: t.pick, text: t.request, by_hand: t.byHand, retried: t.retried, check: t.check, scope: t.scope, confidence: t.confidence });
  const verdictOf = (t: Transfer): Asked => {
    const said = t.pick.reason.split('.');
    return { kind: KINDS.find((k) => said.includes(k)) ?? 'chat', difficulty: LEVELS.find((l) => said.includes(l)) ?? 'medium', check: t.check, scope: t.scope, confidence: t.confidence };
  };
  /** The same request, with what the cut turn had already done. */
  const continuation = (id: string, t: Transfer): string => {
    const last = lastOf(id);
    const done = last && partialOf(last as Message);
    return !done || isEmpty(done) ? t.request : withFull('', t.request, done);
  };
  const limited = (m: Readonly<Message> | undefined): boolean => m?.waitUntil !== undefined || QUOTA.has(m?.error ?? '');
  /** The reply waits for quota or ended for it, and nothing of it runs. */
  const pending = (id: string, reply: string): Transfer => {
    const last = lastOf(id);
    const running = s.turns.current(id);
    const t = last?.id === reply && limited(last) && (running === undefined || (running.reply === reply && !s.sessions.live(id))) ? transferOf(id, reply, last.status === 'error') : undefined;
    if (!t) throw new Fail('error.permission.stale');
    return t;
  };

  // ---- Starting it again ----

  const start = async (id: string, t: Transfer, pick: Pick, text: string, byHand: boolean, whole = false): Promise<void> => {
    if (byHand) alone.delete(id);
    else alone.set(id, t.reply);
    const c = s.conversations.get(id);
    const work: Work = { conversation: id, reply: t.reply, pick, text, images: (c && questionOf(c, t.reply)?.images) ?? [], byHand, ...(whole ? { whole } : {}) };
    const consent = consents.get(id);
    allowing = consent?.reply === t.reply && !consent.sent ? consent.vendor : undefined;
    let started: Promise<void>;
    try {
      started = s.turns.dispatch(work);
    } finally {
      allowing = undefined;
    }
    s.conversations.message(id, t.reply, (m) => delete m.recovery);
    await started;
  };
  const fail = (id: string, reply: string, error: string): void => {
    if (lastOf(id)?.id === reply && !closing) s.turns.fail({ conversation: id, reply }, error);
  };
  const again = async (id: string, t: Transfer, pick: Pick): Promise<void> => {
    t.moving = false;
    try {
      await start(id, t, pick, continuation(id, t), false);
      t.pick = pick;
    } catch (e) {
      if (active(id, t.reply)) fail(id, t.reply, keyOf(e));
    }
  };

  // ---- Moving it to another AI ----

  const moveFailed = (id: string, t: Transfer): void => {
    if (s.sessions.live(id)) s.sessions.retire(id, true);
    s.conversations.message(id, t.reply, (m) => {
      m.vendor = t.pick.vendor;
      if (t.pick.model === null) delete m.model;
      else m.model = t.pick.model;
      m.reason = t.pick.reason;
      delete m.movedFrom;
      delete m.movedFromModel;
      if (m.acts?.at(-1)?.what === MOVED) m.acts = m.acts.slice(0, -1);
      delete m.waitUntil;
      delete m.permissions;
    });
    fail(id, t.reply, 'error.moveFailed');
    transfers.delete(id);
  };
  const goTo = async (id: string, t: Transfer, pick: Pick, text: string, carried: 'full' | 'summary' | 'recent', whole: boolean): Promise<void> => {
    const from = lastOf(id)?.vendor;
    t.moving = true;
    // An account not confirmed yet is not one that bills: it keeps the words about quota.
    const reason = `reason.moved.${from !== undefined && accounts.billing(from) === 'usageBilled' ? 'billed.' : ''}${carried}`;
    s.conversations.message(id, t.reply, (m) => {
      if (m.vendor !== undefined) m.movedFrom = m.vendor;
      if (m.model !== undefined) m.movedFromModel = m.model;
      m.reason = reason;
      m.acts = [...(m.acts ?? []), recoveryAct(MOVED, pick.vendor)];
    });
    try {
      await start(id, t, { ...pick, reason, pace: null }, text, false, whole);
    } catch (e) {
      s.log(`a turn did not start on the AI it moved to: ${keyOf(e)}`);
      if (active(id, t.reply)) moveFailed(id, t);
    }
  };
  const moveTo = async (id: string, t: Transfer, pick: Pick): Promise<void> => {
    const c = s.conversations.get(id);
    const last = c?.messages.at(-1);
    if (!c || !last) return;
    const [history, done] = [contextMessages(c as Conversation).slice(0, -2), partialOf(last as Message)];
    const place = placeOf(c);
    const pictures = history.reduce((n, m) => n + (m.images?.length ?? 0), 0);
    // Kept outside the summary, whose length in words would cut them.
    const files = history.flatMap((m) => m.attachments ?? []).map((file) => `\n[attached file: ${place(file)}]`).join('') + (pictures > 0 ? `\n[${pictures} image(s) sent here are not included]` : '');
    const how = plan(history);
    if ('full' in how) {
      // A new session is told the conversation where every turn's text is made; one that goes on from an old one is not.
      const resumed = resumable(c as Conversation, pick.vendor) !== null;
      return goTo(id, t, pick, resumed ? withFull(how.full + files, t.request, done) : continuation(id, t), 'full', resumed);
    }
    const writers = ROUTER.filter(([vendor, model]) => mayAsk(vendor, model));
    const [vendor, model, effort] = writers.find(([v]) => v === pick.vendor) ?? writers[0] ?? [];
    if (vendor === undefined || model === undefined || effort === undefined) return goTo(id, t, pick, withFull(recent(history) + files, t.request, done), 'recent', true);
    const stop = new AbortController();
    writing.set(id, stop);
    const summary = await s.sessions
      .ask({ vendor, model, effort, instructions: SUMMARISE, text: how.summarise, part: 'recovery', withinMs: SUMMARY_LIMIT, conversation: id, stop: stop.signal })
      .finally(() => void (writing.get(id) === stop && writing.delete(id)));
    if (!active(id, t.reply)) return;
    if (summary === null || summary.trim() === '') return moveFailed(id, t);
    return goTo(id, t, pick, withSummary(words(summary).slice(0, SUMMARY_WORDS).join(' ') + files, t.request, done), 'summary', true);
  };

  // ---- Waiting for the quota ----

  /** The reply is as it was, whether it runs or had ended: nobody stopped it, sent it again or answered for it meanwhile. */
  const unchanged = (id: string, t: Transfer): (() => boolean) => {
    const status = lastOf(id)?.status;
    return () => !closing && transfers.get(id) === t && lastOf(id)?.id === t.reply && lastOf(id)?.status === status;
  };
  const queue = async (id: string, t: Transfer): Promise<void> => {
    const same = unchanged(id, t);
    const own = t.byHand && !keepsGoing(id);
    const now = accounts.now();
    const among: Vendor[] = [];
    for (const v of auto.vendors()) if (accounts.billing(v) === 'subscription' && (v === t.pick.vendor || (!own && (await mayRun(id, v))))) among.push(v);
    if (!same()) return;
    const back = own
      ? [recoveryFor(accounts.snap(t.pick.vendor), t.pick.model === null ? null : familyOf(t.pick.model), now)]
      : candidates(among, auto.codexIds()).map((p) => recoveryFor(accounts.snap(p.vendor), familyOf(p.model), now));
    const at = back.reduce<number | null>((min, one) => (one === null || (min !== null && min <= one) ? min : one), null);
    const queued = at !== null && at - now <= QUEUE_SECS;
    // One that had ended goes on being over: no turn ends a second time.
    const over = !queued && lastOf(id)?.status === 'error' && !keepsGoing(id);
    change(id, t.reply, (m) => {
      m.status = over ? 'error' : 'streaming';
      if (over) m.error = 'error.quotaWait';
      else delete m.error;
      if (over) m.recovery = kept(t);
      else delete m.recovery;
      if (at === null) delete m.waitUntil;
      else m.waitUntil = at;
      m.reason = 'reason.waiting';
      m.acts = [...(m.acts ?? []), recoveryAct('act.recovery.waited', null)];
      delete m.permissions;
    });
    if (!queued && !over) return fail(id, t.reply, 'error.quotaWait');
    s.news.say('listed', { conversation: id });
    if (!queued) return;
    timers.get(id)?.();
    timers.set(id, s.clock.after(Math.max(1, (at - now) * 1000), () => void wake(id, t.reply, at)));
  };
  const wake = async (id: string, reply: string, at: number): Promise<void> => {
    if (!active(id, reply) || lastOf(id)?.waitUntil !== at || s.sessions.live(id)) return;
    const c = s.conversations.get(id);
    const t = transferOf(id, reply);
    if (!c || !t) return;
    try {
      if (at > accounts.now()) return await queue(id, t);
      // Faber's own message does not go on once the day's money for fixes is gone; the person's, and an approved plan, do.
      const why = c.messages.at(-2)?.wake?.why;
      const byItself = why !== undefined && why !== 'wake.approvedPlan' && why !== 'wake.goalBroke';
      if (byItself && c.goalFix !== undefined && soft(() => s.goals.outOfMoney(id), true)) return fail(id, reply, 'reason.goal.cap');
      // The person may have left since: what goes on by itself never operates their computer.
      computerOf(s)?.unattended(id);
      // What is sent again by itself counts as Faber's, also when the person had picked the model.
      if (t.pick.vendor === 'local' || accounts.whyNot(t.pick.vendor, t.pick.model, ALONE) === null) await again(id, t, t.pick);
      else await recover(id, reply, false);
    } catch (e) {
      if (active(id, reply)) fail(id, reply, keyOf(e));
    }
  };

  // ---- Deciding which ----

  const recover = async (id: string, reply: string, explicit: boolean): Promise<boolean> => {
    soft(() => s.helpers.stop(id), undefined);
    consents.delete(id);
    if (s.conversations.get(id)?.stopped && !explicit) return false;
    const t = transferOf(id, reply);
    if (!t) throw new Fail('error.quotaOut');
    // What was asked of the model on this PC never goes to another AI by itself.
    if (t.pick.vendor === 'local') return fail(id, reply, 'error.driverStopped'), true;
    // While "Keep going" is on nobody clicks "move": the work goes to an AI with room, more than once in a turn if it must.
    const unattended = keepsGoing(id);
    if (t.byHand && !explicit && !unattended) return fail(id, reply, 'error.quotaOut'), true;
    if (t.retried && !(unattended && soft(() => moves.anotherMove?.(id) ?? false, false))) return moveFailed(id, t), true;
    const same = unchanged(id, t);
    const project = s.conversations.get(id)?.area === 'project';
    const verdict = verdictOf(t);
    let routed = auto.table(verdict, { only: t.pick.vendor, project });
    for (const vendor of (['claude', 'codex', 'gemini'] as const).filter((v) => v !== t.pick.vendor)) {
      if (routed) break;
      const row = auto.table(verdict, { only: vendor, project });
      if (row && (await mayRun(id, vendor))) routed = row;
    }
    if (!same()) return true;
    if (!routed) return await queue(id, t), true;
    const pick = pickOf(routed);
    change(id, reply, (m) => {
      m.status = 'streaming';
      for (const field of ['finishedAt', 'error', 'permissions', 'waitUntil', 'recovery'] as const) delete m[field];
      if (m.reason === 'reason.waiting') m.reason = t.pick.reason;
    });
    t.retried = true;
    if (s.sessions.live(id)) s.sessions.retire(id, true);
    if (pick.vendor === t.pick.vendor) return await again(id, t, pick), true;
    if (unattended) soft(() => moves.switched?.(id), undefined);
    return await moveTo(id, t, pick), true;
  };
  const inBackground = (id: string, reply: string, explicit: boolean): void =>
    void recover(id, reply, explicit).then(
      (goesOn) => void (!goesOn && fail(id, reply, 'error.quotaOut')),
      (e: unknown) => fail(id, reply, keyOf(e)),
    );

  const chosen = (turn: OfTurn): boolean => alone.get(turn.conversation) !== turn.reply && pickedByHand(s, turn);

  s.news.on('turnStarted', ({ conversation, reply }) => {
    timers.get(conversation)?.();
    timers.delete(conversation);
    if (transfers.get(conversation)?.reply !== reply) transfers.delete(conversation);
    if (alone.get(conversation) !== reply) alone.delete(conversation);
    const consent = consents.get(conversation);
    // The yes was for one start: another one asks again.
    if (consent && (consent.sent || consent.reply !== reply)) consents.delete(conversation);
    else if (consent) consent.sent = true;
  });
  s.news.on('turnEnded', ({ conversation, reply }) => {
    consents.delete(conversation);
    const last = lastOf(conversation);
    if (last?.id !== reply || last.status !== 'error' || !QUOTA.has(last.error ?? '')) return;
    // The buttons on it still work after Faber was closed.
    const t = transferOf(conversation, reply);
    if (!t) return;
    s.conversations.message(conversation, reply, (m) => void (m.recovery = kept(t)));
  });
  const forget = (id: string): void => {
    timers.get(id)?.();
    writing.get(id)?.abort();
    for (const held of [timers, writing, transfers, consents, alone]) held.delete(id);
  };
  s.news.on('gone', ({ conversation }) => forget(conversation));

  return {
    recover: (id, reply) => recover(id, reply, false),
    move(id, reply) {
      pending(id, reply);
      inBackground(id, reply, true);
    },
    async waitForReset(id, reply) {
      await queue(id, pending(id, reply));
    },
    async approve(id, reply, vendor) {
      const t = pending(id, reply);
      if (t.pick.vendor !== vendor || accounts.billing(vendor) !== 'subscription' || !(accounts.account(vendor).saved.paid_fallback ?? true)) throw new Fail('error.permission.stale');
      consents.set(id, { reply, vendor, sent: false });
      try {
        await start(id, t, t.pick, continuation(id, t), t.byHand);
      } catch (e) {
        consents.delete(id);
        // Refused before it began, the reply stands as it was, with its buttons.
        if (active(id, reply) && lastOf(id)?.waitUntil === undefined) fail(id, reply, keyOf(e));
        throw e;
      }
    },
    allowed(vendor, reply) {
      if (reply === undefined) return allowing === vendor;
      return [...consents.values()].some((c) => c.reply === reply && c.vendor === vendor && !c.sent);
    },
    approved: ({ conversation, reply }, vendor) => {
      const consent = consents.get(conversation);
      return consent?.reply === reply && consent.vendor === vendor;
    },
    chosen,
    goOn(turn) {
      const { conversation, reply } = turn;
      if (chosen(turn) && !keepsGoing(conversation)) return false;
      s.sessions.retire(conversation, true);
      inBackground(conversation, reply, false);
      return true;
    },
    moveBroke({ conversation, reply }, limit) {
      const t = transfers.get(conversation);
      if (t?.reply !== reply || !t.moving || (limit && keepsGoing(conversation))) return false;
      soft(() => s.helpers.stop(conversation), undefined);
      moveFailed(conversation, t);
      return true;
    },
    stopWaiting(id) {
      const last = lastOf(id);
      const offered = last !== undefined && transfers.get(id)?.reply === last.id && limited(last);
      forget(id);
      return offered;
    },
    due() {
      for (const c of s.conversations.loaded()) {
        const last = c.messages.at(-1);
        if (last?.waitUntil !== undefined && last.status === 'streaming' && last.waitUntil <= accounts.now()) void wake(c.id, last.id, last.waitUntil);
      }
    },
    close() {
      closing = true;
      for (const cancel of timers.values()) cancel();
    },
  };
};
