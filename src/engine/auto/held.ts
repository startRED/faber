// What an Auto conversation runs on: the model of its last answer, why it was picked, and whether it may change now.
import type { LiveSession, Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { endsByItself } from '../../core/nudge.ts';
import { outcomeOf } from '../../core/conversation_state.ts';
import { PROFILES, type Profile } from '../../core/route.ts';
import { sameModel } from '../../core/router.ts';
import { trim } from '../../lib/text.ts';
import type { Message, Pick, Vendor } from '../../shared/model.ts';

export type Messages = readonly Readonly<Message>[];

export const rank = (p: Profile): readonly [number, number] => [p.iq, p.agent];
export const stronger = (a: Profile, b: Profile): boolean => a.iq > b.iq || (a.iq === b.iq && a.agent > b.agent);

/** The table's row of a model as a conversation keeps it, which may carry the CLI's context size (`…[1m]`). */
export const profileOf = (vendor: Vendor, model: string | null | undefined, effort: string): Profile | undefined =>
  PROFILES.find((p) => p.vendor === vendor && model != null && sameModel(p.model, model) && p.effort === effort);

/** Why the model of an answer was picked. A plan limit writes its wait over that reason; the answer's route act keeps it. */
export const pickedFor = (m: Readonly<Message>): string | undefined =>
  m.reason === 'reason.waiting' ? (m.acts?.findLast((a) => a.why?.startsWith('reason.'))?.why ?? m.reason) : m.reason;

/** The model to ask a live process for again: another spelling of it would start the process anew. */
export const askedOf = (live: LiveSession): string | null | undefined => (live.asked === undefined ? live.model : live.asked);

/**
 * What the conversation runs on: its last answer of an account. A model on this PC settles nothing, since Auto goes back to
 * the one before it. A live process keeps the model and the effort it was asked for, whatever spelling its CLI answered.
 */
export const heldBy = (earlier: Messages, live: LiveSession | undefined): Pick | null => {
  const last = earlier.findLast((m) => m.role === 'assistant' && m.vendor !== undefined && m.vendor !== 'local');
  if (!last?.vendor) return null;
  const own = live?.vendor === last.vendor ? live : undefined;
  const reason = pickedFor(last);
  const kept = reason !== undefined && reason !== 'reason.routing' && !reason.startsWith('reason.autoEffort') ? reason : undefined;
  return {
    vendor: last.vendor,
    model: (own ? askedOf(own) : last.model) ?? null,
    effort: (own ? own.effort : last.effort) ?? 'medium',
    reason: kept ?? last.acts?.findLast((a) => a.why?.startsWith('reason.route.'))?.why ?? 'reason.autoDefault',
    pace: null,
  };
};

/** Faber asked only to finish the answer before it: nothing new was asked, so it runs on the model that answered. */
export const finishesAnswer = (question: Readonly<Message> | undefined): boolean =>
  question?.wake?.why === 'wake.conclusion' || question?.wake?.why === 'wake.checksFixing';

/**
 * Whether the conversation began on the lighter row of a small request Faber read by itself and every answer since ran below
 * the `usual` row, with nobody asking for another model. It still moves up when a message needs more.
 */
export const lightStart = (earlier: Messages, vendor: Vendor, usual: Profile | undefined): boolean => {
  const ran = earlier.filter((m) => m.role === 'assistant' && m.model !== undefined && m.vendor !== 'local');
  if (!usual || ran[0] === undefined || pickedFor(ran[0]) !== 'reason.autoSimple') return false;
  return ran.every((m) => {
    const why = pickedFor(m) ?? '';
    const byAuto = why === 'reason.autoSimple' || why.startsWith('reason.route.') || why.startsWith('reason.autoEffort');
    // An answer that never reached its CLI has no effort and settles nothing, nor does a model the table lost.
    const row = m.effort === undefined ? undefined : profileOf(vendor, m.model, m.effort);
    return byAuto && (row === undefined || stronger(usual, row));
  });
};

const SERVING = ['dev', 'serve', 'server', 'runserver', 'http.server', 'http-server', 'live-server', 'start', 'preview', 'watch', '--watch'];
const OWN_SERVER = /(?:^|[/\\])server\.(?:js|mjs|cjs|ts|py)$/;
/** A command that stays up until somebody ends it. */
export const serves = (command: string): boolean => {
  const words = command.toLowerCase().split(/[\s:"']+/u);
  return words.some((w) => SERVING.includes(w) || OWN_SERVER.test(w)) || (words.includes('vite') && !words.includes('build'));
};

/** Older than this, a command is not waited for. */
const COMMAND_LIMIT = 21_600_000;
export interface Busy {
  /** Something of the agent's still runs in the background. */
  background(id: string): boolean;
  /** Work that ends by itself, whose end a new process would not hear. */
  toLose(id: string, earlier: Messages): boolean;
}
export const busyOf = (s: Services): Busy => ({
  background: (id) => s.sessions.background(id) !== null,
  toLose(id, earlier) {
    const now = s.sessions.background(id);
    if (!now) return false;
    // Only the oldest command is named here: with more than one, the others count as work.
    if (now.agents > 0 || now.commands !== 1) return true;
    const box = earlier.findLast((m) => m.role === 'assistant' && m.status !== 'streaming')?.wrapUp;
    const closed = box !== undefined && (outcomeOf(box) === 'blocked' || trim(box.summary?.notDone ?? '') === '');
    return now.since > s.clock.now() - COMMAND_LIMIT && !serves(now.label) && (!closed || endsByItself(now.label));
  },
});
/** A conversation somebody else's code is writing in, or whose session is not free, is not restarted to save effort. */
export const sessionBusy = (s: Services, c: Read): boolean => {
  const asked = (what: () => boolean): boolean => {
    try {
      return what();
    } catch {
      // A module that cannot answer may be hiding work.
      return true;
    }
  };
  return (
    (c.compacting ?? false) || c.keepGoing !== undefined || s.sessions.background(c.id) !== null || asked(() => s.helpers.running(c.id).length > 0) || asked(() => s.changes.writing(c.id))
  );
};
