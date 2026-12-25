// Whether an AI has room for a turn Faber sends by itself, and when one has it again. The same door as the rest of the engine
// with nothing picked by hand, so an AI billed per use is never spent on by itself. How fast the week's quota is spent never
// holds it back: whoever started the work trusts Faber to go on.
import { backgroundGate, familyOf, fullUntil, gate, type Purpose, recoveryFor, vendorWide } from '../../core/budget.ts';
import { candidates } from '../../core/route.ts';
import { supportsAntigravity } from '../../core/model.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { Vendor } from '../../shared/model.ts';
import { MAX_WAIT } from './next.ts';

/** An account not read yet: a rest like a failure, never shown. */
export const UNKNOWN = 'reason.keepGoing.unknown';
export const QUOTA = 'reason.keepGoing.quota';
export const BILLED = 'reason.keepGoing.billed';
/** Somebody else is using the account now. */
export const ACCOUNT = 'reason.keepGoing.account';
/** Over this share of a window, the person decides how to spend the rest. */
const NEAR = 0.9;
const BY_ITSELF: Purpose = { userTurn: { byHand: false } };

export const room = (s: Services) => {
  const secs = (): number => s.clock.now() / 1000;
  const family = (model: string | null | undefined): string | null => (model ? familyOf(model) : null);

  const whyNoRoom = (vendor: Vendor, model?: string): string | null => {
    // The person's own PC: no plan, no window and nothing billed.
    if (vendor === 'local') return null;
    const snap = s.routing.snap(vendor);
    const why = gate(snap, family(model), BY_ITSELF, false, secs());
    if (why === 'billing') return snap.billing === 'unknown' ? UNKNOWN : BILLED;
    if (why !== null) return QUOTA;
    return backgroundGate(snap, family(model), BY_ITSELF, secs()) === null ? null : ACCOUNT;
  };
  // contract-request: `Routing.mayRun(conversation, vendor)`, which also reads whether the folder's own settings are trusted.
  // Until then such a turn is sent and refused where it starts, and counts as one that failed.
  const mayRun = (id: string, vendor: Vendor): boolean => {
    if (vendor !== 'gemini') return true;
    const project = s.conversations.get(id)?.projectId;
    return supportsAntigravity(s.approvals.mode(id)) && !(project !== undefined && s.projects.asksToPublish(project));
  };
  const lastAccount = (c: Read) => c.messages.findLast((m) => m.role === 'assistant' && m.vendor !== undefined && m.vendor !== 'local');
  /** The vendor the next turn starts on, as far as it is known. */
  const vendorNext = (c: Read): Vendor | undefined => {
    const asked = c.choice?.vendor ?? 'auto';
    if (asked === 'auto') return lastAccount(c)?.vendor;
    return asked === 'local' || s.routing.vendors().includes(asked as Vendor) ? (asked as Vendor) : undefined;
  };

  return {
    whyNoRoom,
    /**
     * Why no AI may take the next turn, or null. One picked by hand counts like the rest: a turn of Faber's that finds it out
     * moves to another AI, so only every AI being out holds it back.
     */
    nextTurn(id: string): string | null {
      const c = s.conversations.get(id);
      if (!c) return null;
      const chosen = vendorNext(c);
      // It stays on this PC, whatever room the accounts have.
      if (chosen === 'local') return null;
      const vendors = s.routing.vendors();
      if ((chosen ? [chosen] : vendors).some((v) => whyNoRoom(v) === ACCOUNT && mayRun(id, v))) return ACCOUNT;
      let why: string | null = null;
      for (const vendor of vendors) {
        const reason = whyNoRoom(vendor);
        // Room on an AI this conversation cannot run on is no room.
        if (reason === null && mayRun(id, vendor)) return null;
        // Quota out comes first, as it is the one that comes back by itself.
        if (reason !== null && (why === null || reason === QUOTA)) why = reason;
      }
      return why;
    },
    /** When the first AI that is only out of quota has it again, in seconds, if that is known and within reason. */
    backAt(id: string): number | null {
      const now = secs();
      const vendors = s.routing.vendors().filter((v) => whyNoRoom(v) === QUOTA && mayRun(id, v));
      const times = candidates(vendors, s.routing.codexModels().map((m) => m.id)).flatMap((p) => {
        const snap = s.routing.snap(p.vendor);
        return recoveryFor(snap, familyOf(p.model), now) ?? fullUntil(snap, now) ?? [];
      });
      const at = Math.min(...times);
      return Number.isFinite(at) && at - now <= MAX_WAIT ? at : null;
    },
    /** Why a turn Faber would start by itself may not go out, or null. */
    spendBlocker(id: string): string | null {
      const c = s.conversations.get(id);
      if (!c) return 'error.conversationGone';
      if (c.projectId !== undefined && s.projects.paused(c.projectId)) return 'reason.project.paused';
      // The vendor `send` will use: the one picked by hand, or under Auto the one the conversation runs on.
      const last = (c.choice?.vendor ?? 'auto') === 'auto' ? lastAccount(c) : undefined;
      let pick: { readonly vendor: Vendor; readonly model?: string | null | undefined };
      if (last?.vendor && s.routing.vendors().includes(last.vendor)) {
        const live = s.sessions.live(id);
        pick = { vendor: last.vendor, model: live?.vendor === last.vendor ? live.model : last.model };
      } else {
        try {
          pick = s.routing.fallback(c.choice ?? { vendor: 'auto' }, c.area, c.projectId);
        } catch {
          return 'error.noSubscription';
        }
      }
      if (pick.vendor === 'local') return null;
      const [snap, own, now] = [s.routing.snap(pick.vendor), family(pick.model), secs()];
      const why = gate(snap, own, BY_ITSELF, false, now);
      if (why === 'billing') return 'error.noSubscription';
      const tight = snap.windows.some(([name, w]) => w.used > NEAR && w.resetsAt > now && (vendorWide(name) || (own !== null && familyOf(name) === own)));
      return why === null && !tight ? null : 'reason.budget.other';
    },
  };
};
export type Room = ReturnType<typeof room>;
