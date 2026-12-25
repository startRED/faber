// A piece handed out by a lead that keeps ending with nothing changed. Faber counts it, not the agent: at the second such end
// in a row the lead's report names the next stronger model of the same AI and what it costs. Moving costs the person's quota,
// so Faber moves it by itself only with "Stronger AI if stuck" on, once, and never on time alone.
import type { Services } from '../contract/ports.ts';
import { outcomeOf } from '../core/conversation_state.ts';
import { edited, strongerModel } from '../core/nudge.ts';
import { candidates } from '../core/route.ts';
import type { Effort, Message, Pick, RunStateName } from '../shared/model.ts';

const NARROWER =
  'Faber sends this, not the person: your last two turns on this task ended without changing anything, so you now run on a stronger model. Do only the first step of your task that can be checked: make that change, run the check that proves it, then end with the <|faber-wrap-up|> JSON block and say what is left.';
/** Faber cut the reply for its silence. */
const SILENT = 'reason.silent';
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];

export interface Stronger {
  /**
   * Counts the end of a handed-out conversation's latest turn. Answers the line its report adds at the second empty end in a
   * row, or null.
   */
  emptyEnd(conversation: string, state: RunStateName): Promise<string | null>;
}

/** Nothing changed and nothing concluded: left open, failed, blocked, or cut for its silence. */
const isEmpty = (reply: Readonly<Message>, state: RunStateName): boolean => {
  if (reply.tools?.some((t) => t.ok === true && !t.declined && !t.interrupted && edited(t).length > 0)) return false;
  if (state === 'unconcluded' || state === 'failed') return true;
  if (state === 'stopped') return reply.error === SILENT;
  return state === 'waiting' && reply.wrapUp !== undefined && outcomeOf(reply.wrapUp) === 'blocked';
};

export const strongerOf = (s: Services): Stronger => {
  /** False when it could not go (stopped, no money left, no room in its queue): the report then leaves it to the lead. */
  const moveUp = async (id: string, up: Pick): Promise<boolean> => {
    const c = s.conversations.get(id);
    if (!c || c.stopped || c.archivedAt !== undefined) return false;
    const before = c.choice;
    const effort = EFFORTS.find((e) => e === up.effort);
    s.conversations.edit(id, 'turns', (r) => void (r.choice = { vendor: up.vendor, ...(up.model === null ? {} : { model: up.model }), ...(effort && { effort }) }));
    try {
      await s.turns.sendByItself(id, NARROWER, { why: 'wake.stronger' });
      return true;
    } catch (e) {
      s.log(`a piece was not moved to a stronger model: ${e instanceof Error ? e.message : 'unknown'}`);
      s.conversations.edit(id, 'turns', (r) => {
        if (before === undefined) delete r.choice;
        else r.choice = { ...before };
      });
      return false;
    }
  };
  return {
    async emptyEnd(id, state) {
      const c = s.conversations.get(id);
      const reply = c?.messages.findLast((m) => m.role === 'assistant');
      if (!c || !reply || c.startedBy === undefined) return null;
      // The person's own Stop is theirs: it neither counts nor starts the count again.
      if (state === 'stopped' && reply.error !== SILENT) return null;
      const ends = c.emptyEnds ?? [];
      if (!isEmpty(reply, state)) {
        if (ends.length > 0) s.conversations.edit(id, 'siblings', (r) => void delete r.emptyEnds);
        return null;
      }
      const fresh = !ends.includes(reply.id);
      // Only the count matters past the third; the ids keep a reply from counting twice.
      const counted = fresh ? [...ends, reply.id].slice(-3) : ends;
      if (fresh) s.conversations.edit(id, 'siblings', (r) => void (r.emptyEnds = [...counted]));
      const count = counted.length;
      if (count < 2 || reply.vendor === undefined) return null;
      const now: Pick = { vendor: reply.vendor, model: reply.model ?? null, effort: reply.effort ?? 'medium', reason: '', pace: null };
      const found = strongerModel(now, candidates(s.routing.vendors(), s.routing.codexModels().map((m) => m.id)));
      if (!found) {
        return `It ended ${count} times in a row without changing anything, and no stronger model of the same AI is available: narrow its task to one checkable step, try the other AI, or ask the person.`;
      }
      const [up, times] = found;
      const [name, cost] = [`${up.model ?? '?'} at ${up.effort} effort`, `about ${times.toFixed(1)}x the quota a turn costs now`];
      if (count === 2 && fresh && s.store.settings.now().strongerWhenStuck && (await moveUp(id, up))) {
        return `It ended twice in a row without changing anything, so Faber moved it to ${name} (${cost}) with a narrower instruction; its next report comes when that turn ends.`;
      }
      return `It ended ${count} times in a row without changing anything. The next step up is ${name} on the same AI (${cost}): start the piece again on that model with one checkable step, or ask the person; the same brief again rarely helps.`;
    },
  };
};
