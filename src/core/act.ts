// A line saying what Faber did by itself.
import { byCodePoint, type KitReport, type Vendor, type Wake } from './pending_a.ts';
import type { Pick } from './router.ts';

export type ActKind =
  | 'route'
  | 'kit'
  | 'wake'
  | 'recovery'
  | 'helper'
  /** The person saved a local commit from the Changes tab. */
  | 'commit'
  /** An agent's `Ask` command ran without the person's yes, because the conversation is in Full Access (R587). */
  | 'reach';

export type ActorRole = 'router' | 'helper';
export type Actor = { who: 'faber' } | { who: 'ai'; vendor: Vendor; model?: string; role: ActorRole };
export type ActChange = 'composerModel' | 'keepGoing' | 'toolKit' | 'checks' | 'settings';

export interface FaberAct {
  kind: ActKind;
  actor: Actor;
  what: string;
  why?: string;
  /** Kept in key order, as the engine writes it; absent when empty. */
  params?: Record<string, string>;
  change?: ActChange;
  sent?: string;
}

interface Extra {
  actor?: Actor;
  why?: string | null;
  params?: Record<string, string>;
  change?: ActChange | null;
  sent?: string;
}

/** The fields in the order they are written, the empty ones left out. */
function build(kind: ActKind, what: string, extra: Extra = {}): FaberAct {
  const { actor = { who: 'faber' }, why, params = {}, change, sent } = extra;
  const keys = Object.keys(params).sort(byCodePoint);
  return {
    kind,
    actor,
    what,
    ...(why != null && { why }),
    ...(keys.length > 0 && { params: Object.fromEntries(keys.map((k) => [k, params[k]])) }),
    ...(change != null && { change }),
    ...(sent !== undefined && { sent }),
  };
}

const WAKE_WHY: Record<string, string> = {
  'wake.keepGoing': 'act.why.keepGoing',
  'wake.asked': 'act.why.asked',
  'wake.childDone': 'act.why.childDone',
  'wake.compacted': 'act.why.compacted',
  'wake.compactFailed': 'act.why.compactFailed',
};

export function wake(from: Wake, sent: string): FaberAct {
  const params: Record<string, string> = {};
  if (from.pr != null) params.pr = String(from.pr);
  if (from.checks?.length) params.checks = from.checks.join(', ');
  return build('wake', from.why, {
    why: Object.hasOwn(WAKE_WHY, from.why) ? WAKE_WHY[from.why] : null,
    params,
    change: from.why === 'wake.keepGoing' ? 'keepGoing' : from.why === 'wake.checksFixing' ? 'checks' : null,
    sent: Array.from(sent).slice(0, 4000).join(''),
  });
}

export function route(pick: Pick, actor: Actor): FaberAct {
  const params: Record<string, string> = { vendor: pick.vendor, effort: pick.effort };
  if (pick.model !== null) params.model = pick.model;
  return build('route', 'act.route.chose', { actor, why: pick.reason, params, change: 'composerModel' });
}

export const kit = (report: KitReport): FaberAct =>
  build('kit', 'act.kit.chose', { params: { ids: report.ids.join(', ') }, change: 'toolKit' });

/** Faber moved a reply to another subscription (`vendor` is the one it moved to) or waited for quota. */
export const recovery = (what: string, vendor: Vendor | null): FaberAct =>
  build('recovery', what, { params: vendor ? { vendor } : {} });

/** The person saved a local commit of chosen files from the Changes tab: a quiet line, never a reason. */
export const committed = (): FaberAct => build('commit', 'act.commit.saved');

const GROUPS = ['wake', 'settings', 'projects', 'environments', 'rewind', 'panel'];

/**
 * Faber ran an agent's `Ask` command without asking, because the conversation is in Full Access (R587); `done` is false
 * when the command failed. `label` is the group the request card would have named.
 */
export function ranUnasked(label: string, done: boolean): FaberAct {
  const group = GROUPS.includes(label) ? label : 'organize';
  return build('reach', done ? `act.reach.${group}` : `act.reach.failed.${group}`, { why: 'act.why.fullAccess', change: 'settings' });
}
