// The card of a finished plan: keep planning, or start the work in the mode the person picked, with their own version of the
// plan if they rewrote it. Only the person approves one, and only under the mode it was shown with. The work is a turn of its
// own; the one that planned ends here.
import { vendorDriver } from '../../core/model.ts';
import { charCount, isBlank, trim } from '../../lib/text.ts';
import { field, isRecord } from '../../lib/json.ts';
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Message, Permission, PermissionMode, Vendor } from '../../shared/model.ts';
import type { Answering } from '../answer.ts';
import type { Levels } from './access.ts';
import { type Cards, stale } from './cards.ts';

const PLAN = 'ExitPlanMode';
const MAX_EDITED = 100_000;
/** As many as the queue of a conversation takes. */
const MAX_QUEUED = 10;
const GO_AHEAD = 'Go ahead with the plan.';
/** What the agent reads ahead of a plan the person rewrote. */
const EDITED = 'Go ahead with the plan below. The person edited your plan: this is their version, and it replaces yours wherever they differ.';
const REWRITTEN = 'The person rewrote your plan. Do not start yours: their version comes in the next message.';

export interface PlanCards {
  /** The mode on the plan card of the last reply, when `request` is one. */
  modeOf(id: string, reply: string, request: string): PermissionMode | undefined;
  /** No mode keeps planning. */
  approve(id: string, reply: string, request: string, mode: PermissionMode | undefined, edited: string | undefined): Promise<void>;
  /** Another turn started: a plan of an earlier one waits no more, after a restart too. */
  clearOlder(id: string, reply: string): void;
}
export const planCards = (s: Services, levels: Levels, cards: Cards, answers: Answering, held: () => boolean): PlanCards => {
  const find = (id: string, reply: string, request: string): { readonly card: Permission; readonly vendor: Vendor } | undefined => {
    const last = s.conversations.get(id)?.messages.at(-1);
    const card = last?.id === reply ? last.permissions?.find((p) => p.tool === PLAN && p.requestId === request) : undefined;
    return card && last?.vendor !== undefined ? { card, vendor: last.vendor } : undefined;
  };
  /** Whether the work could start now. The folder was looked at just before. */
  const checkSend = (id: string): void => {
    if (held() || s.tools.busy()) throw new Fail('error.update.activeOperations');
    const c = s.conversations.get(id);
    if (!c?.choice) throw stale();
    const pick = s.routing.fallback(c.choice, c.area, c.projectId);
    const why = c.choice.vendor === 'auto' ? null : s.routing.whyNot(pick.vendor, pick.model ?? undefined, true, 'turn');
    if (why !== null) throw new Fail(why);
    if ((c.queued?.length ?? 0) >= MAX_QUEUED) throw new Fail('error.queueFull');
  };
  /** Claude waits for the answer: it only leaves planning, and its process ends before it can start on the work. */
  const endPlanning = (id: string, reply: string, request: string, rewritten: boolean): void => {
    const known = cards.known(id, reply, request);
    const turn = s.turns.current(id);
    const live = s.sessions.live(id);
    if (!known || known.answering || turn?.reply !== reply || live?.sid !== turn.sid || known.sid !== live.sid) throw stale();
    live.session.answer(request, !rewritten, rewritten ? { planEdited: REWRITTEN } : undefined).cancel();
    live.session.interrupt();
    live.session.close();
    // With a reason they still report what they found, for up to ten seconds: the work that starts now reads it.
    s.helpers.stop(id, 'the calling turn ended during plan approval');
  };
  const start = async (id: string, reply: string, mode: PermissionMode, card: Permission, edited: string | undefined): Promise<void> => {
    const words = edited === undefined ? GO_AHEAD : `${EDITED}\n\n${trim(edited)}`;
    s.conversations.message(id, reply, (m) => {
      m.status = 'done';
      if (field(card.input, 'retryEdited') === true) delete m.error;
      delete m.permissions;
      m.finishedAt ??= s.clock.now();
    });
    // One that followed the default before Plan follows it again when the plan is approved at the default.
    const back = s.conversations.get(id)?.access?.wasDefault === true && mode === (s.store.settings.now().permissions ?? 'dontAsk');
    const change = levels.put(id, back ? undefined : mode);
    const message = s.newId();
    // Said before the message that goes out under it.
    let told = levels.applied(id, change, true);
    try {
      // The save that takes the message in has the level in it too.
      await s.turns.sendByItself(id, words, { why: 'wake.approvedPlan' }, message);
    } catch (e) {
      const c = s.conversations.get(id);
      if (c?.messages.some((m) => m.id === message) || c?.queued?.some((q) => q.id === message)) throw e;
      // Nothing was approved: a save that failed had the level in it.
      const why = e instanceof Fail && !e.key.startsWith('error.chat.save') ? e : new Fail('error.settings.saveFailed');
      change.undo();
      if (s.conversations.get(id)) told = levels.applied(id, { ...change, stricter: false }, true);
      s.conversations.message(id, reply, (m) => {
        m.error = why.key;
        if (edited !== undefined && c?.messages.at(-1)?.id === reply && isRecord(card.input)) {
          m.permissions = [{ ...card, requestId: s.newId(), input: { ...card.input, mode, plan: edited, shown: false, retryEdited: true } }];
        }
      });
      throw why;
    } finally {
      if (s.conversations.get(id)) {
        await told;
        s.turns.show(id, reply, true);
      }
    }
    s.turns.drain(id);
  };
  return {
    modeOf(id, reply, request) {
      const mode = field(find(id, reply, request)?.card.input, 'mode');
      if (!find(id, reply, request)) return undefined;
      return mode === 'dontAsk' || mode === 'auto' || mode === 'acceptEdits' || mode === 'plan' ? mode : 'ask';
    },
    async approve(id, reply, request, mode, edited) {
      if (edited !== undefined && (isBlank(edited) || charCount(edited) > MAX_EDITED)) throw new Fail('error.plan.edited');
      if (mode === 'plan') throw stale();
      await s.conversations.open(id).catch(() => {
        throw stale();
      });
      const first = find(id, reply, request);
      if (!first) throw stale();
      if (mode === undefined) {
        if (vendorDriver(first.vendor) === 'claude' && field(first.card.input, 'retryEdited') !== true) return answers.answer(id, reply, request, { allow: false, always: false });
        cards.drop(id, reply, [request]);
        return s.turns.drain(id);
      }
      const checkRevision = ({ input }: Permission): void => {
        if (!isRecord(input) || !Object.hasOwn(input, 'modeRevision') || input['modeRevision'] !== (levels.revision(id) ?? null)) throw new Fail('error.permission.planChanged');
      };
      checkRevision(first.card);
      await s.conversations.folder(id);
      // From here to the message nothing waits: a second click finds no card.
      const found = find(id, reply, request);
      if (!found) throw stale();
      checkRevision(found.card);
      checkSend(id);
      // The first attempt ended the session. An unchanged retry sends no draft from the screen.
      const kept = field(found.card.input, 'retryEdited') === true ? field(found.card.input, 'plan') : undefined;
      if (typeof kept === 'string') edited ??= kept;
      else if (vendorDriver(found.vendor) === 'claude') endPlanning(id, reply, request, edited !== undefined);
      cards.drop(id, reply, [request]);
      await start(id, reply, mode, found.card, edited);
    },
    clearOlder(id, reply) {
      const waits = (m: Readonly<Message>): boolean => m.id !== reply && (m.permissions?.some((p) => p.tool === PLAN && (m.vendor === 'codex' || field(p.input, 'retryEdited') === true)) ?? false);
      for (const m of (s.conversations.get(id)?.messages ?? []).filter(waits)) cards.drop(id, m.id, (m.permissions ?? []).filter((p) => p.tool === PLAN).map((p) => p.requestId));
    },
  };
};
