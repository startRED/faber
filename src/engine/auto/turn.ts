// Auto's pick for a sent message: the first of a conversation, or a later one inside the subscription it runs on. Once a
// message needed more than an easy model the conversation stays with it; this file says when it still moves.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { route as routeAct } from '../../core/act.ts';
import { resumable } from '../../core/model.ts';
import { type Asked, chooseEffort, clearsBar, lighterRead, oneReadFromAsked, type OneRead, pick as pickOf, PLANNING, PROFILES, type Profile, type Reading, readingOf, type Routed, scoped, type TurnRole, turnRole, usual, weakerThan } from '../../core/route.ts';
import { pinned, resolved } from '../../core/router.ts';
import type { Actor, Conversation, Effort, Message, Pick, Vendor } from '../../shared/model.ts';
import type { Auto } from '../auto.ts';
import type { Answer, Guesses } from './guess.ts';
import { type QueuedReads, queuedReads } from './queued.ts';
import { type Busy, finishesAnswer, heldBy, lightStart, type Messages, profileOf, sessionBusy, stronger } from './held.ts';

const FABER: Actor = { who: 'faber' };
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];

export interface Request {
  readonly conversation: string;
  readonly text: string;
  readonly attached: number;
  readonly images?: number;
  readonly fileBytes: number;
  readonly only?: Vendor;
  readonly before?: Pick;
}
/** One reply that waits for its model. `earlier` is the conversation before it and its question. */
interface Turn {
  readonly c: Read;
  readonly id: string;
  readonly reply: string;
  readonly question: Readonly<Message> | undefined;
  readonly earlier: Messages;
  readonly project: boolean;
  readonly guarded: boolean;
}
interface Chosen {
  readonly pick: Pick;
  readonly actor: Actor;
  /** The router was asked and did not answer in time. */
  readonly failed: boolean;
}
export interface Router {
  route(request: Request): Promise<Pick | null>;
  /** What a lead already said about the work: nothing is asked for it. */
  given(conversation: string, asked: Asked): void;
  /** What the conversation runs on, when a next message may be read against it; undefined when it may not be read. */
  next(conversation: string): Pick | null | undefined;
  /** It runs on the lighter model a small request started it on. */
  light(conversation: string, vendor: Vendor): boolean;
  /** What was read of the messages that wait. */
  readonly queued: QueuedReads;
  /** The router's last whole read of this conversation. */
  lastRead(conversation: string): OneRead | undefined;
  forget(conversation: string): void;
}

/** What else becomes of a request that was read. */
export interface Readers {
  /** Nobody routes it, so nobody read whether it is clear. Settles when its answer may start. */
  unread(conversation: string, reply: string, text: string): Promise<void>;
  /** The router's one read said it all. */
  read(conversation: string, reply: string, text: string, read: OneRead): void;
  /** A later message is clearly about something else, which this names. */
  newSubject(conversation: string, title: string): void;
}
export const routerOf = (s: Services, auto: Auto, guesses: Guesses, busy: Busy, readers: Readers): Router => {
  const givens = new Map<string, Asked>();
  /** The read of each conversation's last request that had one, with the reply it was for: a later request is unread until its own. */
  const lastReads = new Map<string, { readonly reply: string; readonly read: OneRead }>();

  const lastRead: Router['lastRead'] = (id) => {
    const last = lastReads.get(id);
    return last && s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant')?.id === last.reply ? last.read : undefined;
  };
  const turnOf = (id: string): Turn | undefined => {
    const c = s.conversations.get(id);
    const at = c?.messages.findLastIndex((m) => m.role === 'assistant') ?? -1;
    const reply = c?.messages[at];
    if (!c || c.stopped || reply?.status !== 'streaming') return undefined;
    const before = c.messages[at - 1];
    const question = before?.role === 'user' ? before : undefined;
    return { c, id, reply: reply.id, question, earlier: c.messages.slice(0, question ? at - 1 : at), project: c.area === 'project', guarded: auto.guarded(c.projectId) };
  };
  /** The model the conversation goes on with, when its account can still take a turn nobody attends. */
  const heldOf = (c: Read, earlier: Messages): Pick | null => {
    const held = heldBy(earlier, s.sessions.live(c.id));
    if (!held || !s.launcher.cli(held.vendor)) return null;
    if (held.vendor === 'gemini' && (auto.guarded(c.projectId) || !auto.antigravityReady(s.approvals.mode(c.id)))) return null;
    // Its account stopped offering the model: the conversation goes on with the one it offers instead.
    const listed = held.vendor === 'codex' ? auto.codexIds() : [];
    if (held.model !== null && listed.length > 0 && !listed.includes(held.model)) return resolved({ ...held, model: null }, auto.recommended(), listed);
    return held;
  };
  const usualRow = (project: boolean, vendor: Vendor): Profile | undefined => auto.table(usual(project), { only: vendor, project })?.profile;
  const isLight = (t: Settled, vendor: Vendor): boolean => lightStart(t.earlier, vendor, usualRow(t.project, vendor));

  /** A new process takes the turn, and the agent no longer hears how the old one's commands ended. */
  const stepUpWaits = (t: Turn): boolean => {
    const byFaber = t.question === undefined || (t.question.wake !== undefined && t.question.wake.why !== 'wake.approvedPlan');
    return busy.toLose(t.id) || (byFaber && busy.background(t.id));
  };

  /**
   * The table's pick for a verdict: a first model, or a new effort inside the held one. Only a conversation that so far had
   * easy answers may still change its model here.
   */
  const tableAt = (t: Turn, verdict: Asked, held: Pick | null, only: Vendor | undefined, reading: Reading): Routed | null => {
    if (held) {
      const eased = (m: Readonly<Message>): boolean => m.reason === undefined || m.reason === 'reason.routing' || m.reason.endsWith('.easy');
      const locked = !isLight(t, held.vendor) && t.earlier.some((m) => m.role === 'assistant' && m.model !== undefined && !eased(m));
      if (locked) return effortAt(t, verdict, held);
    }
    const routed = auto.table(verdict, { only, project: t.project, reading, learned: held === null, guarded: t.guarded });
    return routed && held && weakerThan(routed, held) ? null : routed;
  };
  const effortAt = (t: Turn, verdict: Asked, held: Pick): Routed | null => {
    const current = PROFILES.find((p) => p.vendor === held.vendor && p.model === held.model && p.effort === held.effort);
    const routed = current && chooseEffort(verdict, t.project, current);
    if (!routed) return null;
    const stay = (r: Routed): Routed => ({ ...r, profile: current, price: current.cost });
    const claude = held.vendor === 'claude';
    const lowers = routed.profile.cost < current.cost;
    // A lower effort is only worth a restart that loses nothing.
    const kept = lowers && ((claude && sessionBusy(s, t.c)) || resumable(t.c as Conversation, held.vendor) === null) ? stay(routed) : routed;
    const wanted = kept.profile.effort;
    const previous = t.earlier.findLast((m) => m.role === 'assistant' && m.effort !== undefined);
    const twice = previous?.acts?.some((a) => a.params?.wantedEffort === wanted) ?? false;
    // Claude starts again for it, which two messages in a row must ask for.
    const once = claude && kept.profile.cost < current.cost && !twice;
    return { ...(once ? stay(kept) : kept), wantedEffort: wanted };
  };

  /**
   * A later message's model by what the turn does, and the lighter one it wants, which is only recorded: a change makes the
   * CLI read the whole conversation again, so a lighter model is taken on the second turn in a row that wants it.
   */
  const byRole = (t: Turn, held: Pick, routed: Routed | null, late: Asked | null): { readonly pick?: Pick; readonly wanted?: string } => {
    const { question, project } = t;
    const steps = t.c.plan?.steps ?? [];
    const helpers = (): boolean => {
      try {
        return s.helpers.running(t.id).length > 0;
      } catch {
        return false;
      }
    };
    const switched = held.reason === 'reason.chosen';
    const light = isLight(t, held.vendor);
    const current = profileOf(held.vendor, held.model, held.effort);
    const row = (verdict: Asked): Profile | undefined => auto.table(verdict, { only: held.vendor, project, reading: readingAt(t.c, 0, 0, 0, held) })?.profile;
    const said = turnRole({
      text: question?.text ?? '',
      byFaber: question === undefined || question.wake !== undefined,
      project,
      underWay: (steps.some((p) => p.state !== 'pending') && steps.some((p) => p.state !== 'done')) || helpers(),
      openHard: routed !== null && scoped(routed.kind, routed.difficulty, routed.scope) === 'expert',
    }, held.vendor);
    // A named model this account cannot run now says nothing about the work, so the rest decides.
    const role: TurnRole | null = isNamed(said) && !auto.profiles(held.vendor, t.guarded).some((p) => same(p, said.named)) ? null : said;
    const raises = (p: Profile | undefined): Profile | undefined =>
      p && (current ? stronger(p, current) : light) && (!routed || stronger(p, routed.profile)) ? p : undefined;
    const [target, reason] = ((): readonly [Profile | undefined, string] => {
      if (isNamed(role)) return [role.named, 'reason.autoNamed'];
      if (role === 'planning') return [row(PLANNING), 'reason.autoPlanning'];
      if (role === 'conducting') return [row(usual(project)), 'reason.autoConducting'];
      if (switched) return [row(usual(project)), 'reason.autoTookOver'];
      if (finishesAnswer(question)) return [undefined, 'reason.autoImmediate'];
      // Nobody asked for another model, so only a raise is worth it.
      const after = late && raises(row(late));
      if (after) return [after, 'reason.autoLate'];
      // The light model answers the small request Faber read, not the ones after it.
      const attached = (question?.images?.length ?? 0) + (question?.attachments?.length ?? 0);
      const small = question !== undefined && lighterRead(question.text, attached) !== null;
      const judged = routed !== null || lastRead(t.id) !== undefined;
      return [!small && !judged && light ? raises(row(usual(project))) : undefined, 'reason.autoImmediate'];
    })();
    if (!target || (current && same(target, current) && !switched)) return {};
    const lighter = current !== undefined && stronger(current, target);
    if (lighter && role === 'planning') return {};
    const wanted = lighter ? { wanted: target.model } : {};
    const previous = t.earlier.findLast((m) => m.role === 'assistant' && m.effort !== undefined);
    const twice = previous?.acts?.findLast((a) => a.params?.wantedModel !== undefined)?.params?.wantedModel === target.model;
    const stepUp = (role === null && !switched) || (light && !lighter);
    const waits = stepUp ? stepUpWaits(t) : busy.background(t.id);
    if (waits || (!(switched || isNamed(role)) && lighter && !twice)) return wanted;
    return { pick: { vendor: target.vendor, model: target.model, effort: target.effort, reason, pace: null }, ...wanted };
  };

  /** The only row that may run now answers, when it is no step down from the pick. */
  const singleRow = (t: Turn, pick: Pick): Pick | undefined => {
    const only = t.earlier.length > 0 ? pick.vendor : undefined;
    const rows = auto.profiles(only, t.guarded);
    const [row] = rows;
    if (!row || rows.length !== 1) return undefined;
    if (only !== undefined && !(row.model === pick.model && row.effort === pick.effort)) return undefined;
    return { vendor: row.vendor, model: row.model, effort: row.effort, reason: 'reason.autoSingleProfile', pace: null };
  };

  /** The model of this reply, written on it with the line that says why. */
  const settle = (t: Turn, verdictPick: Routed | null, fallback: Chosen): Pick => {
    const later = t.earlier.some((m) => m.role === 'assistant' && m.effort !== undefined);
    const waits = later && (finishesAnswer(t.question) || stepUpWaits(t));
    const late = waits ? null : guesses.late(t.id);
    const role = later || isLight(t, fallback.pick.vendor) ? byRole(t, fallback.pick, verdictPick, late) : {};
    let routed = role.pick ? null : verdictPick;
    const base: Chosen = role.pick ? { pick: role.pick, actor: FABER, failed: false } : fallback;
    let pick = routed ? pickOf(routed) : base.pick;
    const byRouter = routed !== null;
    const routeReason = pick.reason.startsWith('reason.route.') ? pick.reason : undefined;
    const previous = t.earlier.findLast((m) => m.role === 'assistant' && m.effort !== undefined);
    const single = previous ? undefined : singleRow(t, pick);
    if (single) pick = single;
    else if (!previous && !byRouter && !base.failed && pick.reason !== 'reason.autoSimple' && auto.profiles(t.earlier.length > 0 ? pick.vendor : undefined, t.guarded).length > 1) {
      pick = { ...pick, reason: 'reason.autoImmediate' };
    }
    const held = auto.offAntigravity(s.approvals.mode(t.id), pick);
    if (held !== pick) [routed, pick] = [null, held];
    const shown = resolved(pick, auto.recommended(), auto.codexIds());
    // The difficulty stays readable for later messages, whatever the line on the screen says.
    const reason = routeReason ?? pick.reason;
    const sameModel = previous !== undefined && previous.vendor === pick.vendor && (previous.model ?? null) === pick.model;
    const moved = sameModel && !role.pick && previous?.effort !== undefined && previous.effort !== pick.effort;
    const raised = moved && EFFORTS.indexOf(pick.effort) > EFFORTS.indexOf(previous.effort as Effort);
    const act = routeAct(shown, byRouter ? base.actor : FABER);
    if (sameModel) delete act.change;
    act.params = {
      ...act.params,
      ...(routed && { kind: routed.kind, difficulty: routed.difficulty, scope: routed.scope, check: routed.check }),
      ...(routed?.wantedEffort && { wantedEffort: routed.wantedEffort, ...(clearsBar(routed) ? {} : { modelBar: 'unmet' }) }),
      ...(role.wanted !== undefined && { wantedModel: role.wanted }),
    };
    if (base.failed && shown.reason !== 'reason.autoSingleProfile' && shown.reason !== 'reason.autoSimple') act.why = 'act.why.routerTimeout';
    const last: Pick = { ...pick, reason: moved ? (raised ? 'reason.autoEffortRaised' : 'reason.autoEffortLowered') : reason };
    s.conversations.message(t.id, t.reply, (m) => {
      m.vendor = last.vendor;
      if (last.model === null) delete m.model;
      else m.model = last.model;
      m.reason = last.reason;
      if (last.pace) m.pace = last.pace;
      else delete m.pace;
      m.acts = [...(m.acts ?? []).filter((a) => a.kind !== 'route'), act];
    });
    return last;
  };

  /** What the next answer must read: the new message, and the context its agent holds on the model it answered with. */
  const readingAt = (c: Read, chars: number, images: number, fileBytes: number, held: Pick | null): Reading =>
    readingOf(chars, images, fileBytes, c.context?.used ?? 0, held?.model ? pinned(held.vendor, held.model) : null);

  const next: Router['next'] = (id) => {
    const c = s.conversations.get(id);
    if (!c || c.messages.length === 0) return null;
    const held = heldOf(c, c.messages);
    return held && !held.reason.startsWith('reason.moved') ? held : undefined;
  };

  const light: Router['light'] = (id, vendor) => {
    const c = s.conversations.get(id);
    return c !== undefined && isLight({ earlier: c.messages, project: c.area === 'project' }, vendor);
  };
  const queued = queuedReads(s, auto, guesses, next, light);

  return {
    next, light, queued,
    given: (id, asked) => void givens.set(id, asked),
    lastRead,
    forget(id) {
      givens.delete(id);
      lastReads.delete(id);
      guesses.forget(id);
    },
    async route({ conversation: id, text, attached, images = 0, fileBytes, only, before }) {
      const asked = turnOf(id);
      if (!asked) return null;
      const first = asked.earlier.length === 0;
      const held = before ?? (first ? null : heldOf(asked.c, asked.earlier));
      const without = (): Pick => {
        const area = asked.c.area;
        return held ?? auto.unjudged(area, auto.plain({ vendor: 'auto' }, area, asked.c.projectId), { text: first ? text : '', attached, guarded: asked.guarded });
      };
      // A conversation that a plan limit moved stays where it went; one with nothing to go on starts on the table's usual.
      if (!first && (!held || held.reason.startsWith('reason.moved'))) return without();
      const inside = only ?? held?.vendor;
      const lead = givens.get(id);
      givens.delete(id);
      const drafts = [id, ...(asked.question && first ? [`new:${asked.c.area}:${asked.c.projectId ?? ''}`] : [])];
      const waited = asked.question && queued.take(asked.question.id, inside);
      const read = async (): Promise<{ readonly answer: Answer | null; readonly failed: boolean }> => {
        if (lead && first) return { answer: { read: oneReadFromAsked(lead), actor: FABER }, failed: false };
        // No verdict at Send means none, also when the read ended since then.
        if (waited !== undefined) return { answer: waited, failed: waited !== null && waited.read === null };
        return guesses.sent({ conversation: id, text, attached, only: inside, guarded: asked.guarded, first }, drafts);
      };
      const unread = first && (lead !== undefined || s.switches.off('router') || auto.profiles(inside, asked.guarded).length <= 1);
      const [{ answer, failed }] = await Promise.all([read(), unread ? readers.unread(id, asked.reply, text) : undefined]);
      // The person may have stopped it meanwhile, and the quota may have moved.
      const now = turnOf(id);
      if (now?.reply !== asked.reply) return null;
      const verdict = answer?.read ?? null;
      const reading = readingAt(now.c, Array.from(text).length, images, fileBytes, held);
      const routed = verdict && tableAt(now, verdict.asked, held, inside, reading);
      if (verdict) {
        lastReads.set(id, { reply: now.reply, read: verdict });
        if (first && !unread) readers.read(id, now.reply, text, verdict);
        if (!first && verdict.newSubject && verdict.title !== null) readers.newSubject(id, verdict.title);
      }
      return settle(now, routed, { pick: without(), actor: answer?.actor ?? FABER, failed });
    },
  };
};

type Settled = { readonly earlier: Messages; readonly project: boolean };
const isNamed = (role: TurnRole | null): role is { named: Profile } => typeof role === 'object' && role !== null;
const same = (a: Profile, b: Profile): boolean => a.vendor === b.vendor && a.model === b.model && a.effort === b.effort;
