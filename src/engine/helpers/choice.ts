// Which AI does a piece of work: the job and its size against the table Auto uses, the quota each account has left, and the
// lead's own strength. Every refusal is a sentence the lead's agent reads.
import type { Permissions } from '../../contract/driver.ts';
import type { LiveSession, Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { familyOf, profileM, stepOk, uniform } from '../../core/budget.ts';
import { strictness } from '../../core/model.ts';
import { request } from '../../core/proof.ts';
import { candidates, type FactorOf, type Profile, PROFILES } from '../../core/route.ts';
import { LOCAL_CALLS, mayHelp, named, NO_ADVISER, other, type Piece, profile, readOnly, select } from '../../drivers/helper.ts';
import { isBlank, trim } from '../../lib/text.ts';
import type { Conversation, Effort, PermissionMode, Vendor } from '../../shared/model.ts';
import { askedOf } from '../auto/held.ts';
import { NoHelper } from './run.ts';

export interface Work {
  readonly conversation: string;
  readonly live: LiveSession;
  readonly input: unknown;
  readonly piece: Piece;
  /** The AI of a review: the one place where it is chosen outside. */
  readonly review?: Vendor;
}
export interface Chosen {
  readonly vendor: Vendor;
  readonly model: string | null;
  readonly effort: Effort;
}
const RUNNABLE: readonly Vendor[] = ['claude', 'codex', 'gemini'];
const NO_REVIEWER =
  'No reviewer model is connected. Disclose an unavailable optional review in result and finish verified work. If the request or project rules require review, report it in could_not_reach and do not claim done.';

export const codexIds = (s: Services): readonly string[] => s.routing.codexModels().map((m) => m.id);
export const refusalOf = (why: string): NoHelper =>
  new NoHelper(why === 'error.quotaOut' ? 'that AI has no quota left right now' : 'that AI may be billed per use, so Faber does not call it on its own', true);
/** Its sign-in is a confirmed plan, whatever is left of it now. */
export const subscribed = (s: Services, vendor: Vendor): boolean => s.routing.vendors().includes(vendor) && (vendor === 'gemini' || s.routing.snap(vendor).billing === 'subscription');

/** contract-request: `Routing.factor` (`RoutingPlus`): the hours of the week and the weights each account learned are inside `routing`. */
export const factorOf = (s: Services): FactorOf => {
  const { factor } = s.routing as { readonly factor?: FactorOf };
  if (factor) return factor;
  const now = s.clock.now();
  const offset = -new Date(now).getTimezoneOffset() * 60;
  return ({ vendor, model }) => {
    const its = s.routing.snap(vendor);
    return { m: profileM(its, familyOf(model), uniform(), offset, now / 1000), w: 1, stepOk: stepOk(its, now / 1000), read: 0 };
  };
};
/** This request already gave that AI a piece: the next one need not mix. */
const hadMaker = (record: Read | undefined, vendor: Vendor): boolean => {
  const messages = record?.messages ?? [];
  const from = messages.findLastIndex((m) => m.role === 'user' && m.wake === undefined);
  return messages.slice(from + 1).some((m) => m.acts?.some(({ kind, actor }) => kind === 'helper' && actor.who === 'ai' && actor.role === 'helper' && actor.vendor === vendor));
};

/**
 * The person's words, for a brief a model on this PC writes. Refused when there are none to send, or when this request
 * already handed over all it may.
 */
export const askedHere = (s: Services, conversation: string): string => {
  const record = s.conversations.get(conversation);
  if (!record) throw new NoHelper('the conversation is gone');
  // What it was told came from another AI, never from the person.
  if (record.startedBy !== undefined) throw new NoHelper('another AI started this conversation, so this piece stays with you');
  // The call under way is already on the reply.
  const calls = request(record as Conversation).flatMap((m) => m.tools ?? []).filter((t) => t.parent === undefined && ['Helper', 'Review'].includes(t.name));
  if (calls.length > LOCAL_CALLS) throw new NoHelper('this request already used every helper it may; finish it yourself or tell the person what is left');
  const said = record.messages.filter((m) => m.role === 'user' && m.wake === undefined).map((m) => trim(m.text)).join('\n\n');
  if (isBlank(said)) throw new NoHelper('there are no words from the person to send with it, so this piece stays with you');
  return said;
};
export const strongestOf = (rows: readonly Profile[]): Profile | null =>
  rows.reduce<Profile | null>((best, p) => (best && (best.iq > p.iq || (best.iq === p.iq && best.agent > p.agent)) ? best : p), null);

export const choose = (s: Services, { conversation, live, input, piece, review }: Work, permissions: PermissionMode, asked: string | undefined): Chosen => {
  const { job } = piece;
  const lead = strongestOf(PROFILES.filter((p) => p.vendor === live.vendor && p.model === askedOf(live)));
  const economy = s.plans.economy(conversation);
  const project = s.conversations.get(conversation)?.projectId;
  // Its default mode does not promise a request for every command: where publishing waits for the person it does not start.
  const toPublish = project !== undefined && s.projects.asksToPublish(project);
  const may = (vendor: Vendor): boolean => vendor !== 'local' && mayHelp(vendor, permissions) && !(vendor === 'gemini' && toPublish);
  const connected = (vendor: Vendor): boolean => s.launcher.cli(vendor) !== undefined;
  const local = live.vendor === 'local';
  // Only a model on this PC has a field for the AI the person named.
  const wanted = asked === undefined ? null : named(input, asked);
  const reviewer = review ?? wanted?.[0] ?? RUNNABLE.find((v) => (!local || subscribed(s, v)) && v !== live.vendor && may(v) && connected(v)) ?? live.vendor;
  const vendors = s.routing.vendors();
  let out: string | undefined;
  const able = candidates(vendors, codexIds(s)).filter((p) => {
    if (!may(p.vendor) || (job === 'review' && p.vendor !== reviewer)) return false;
    if (wanted && !(p.vendor === wanted[0] && p.model.includes(wanted[1]))) return false;
    const why = s.routing.whyNot(p.vendor, p.model, false, 'turn');
    if (why !== null) out ??= why;
    return why === null;
  });
  const only = review ?? (job === 'review' && local ? reviewer : undefined);
  const alternative = other(live.vendor);
  const pick = (): Profile | null => {
    if (only !== undefined) return profile(able, only, economy);
    const makers = [live.vendor, hadMaker(s.conversations.get(conversation), alternative) ? alternative : live.vendor];
    return select(piece, { lead, leadVendor: live.vendor, candidates: able, makers, factor: factorOf(s), economy });
  };
  // The AI the person named does the piece even below the bar Faber would have picked by.
  const selected = pick() ?? (wanted ? strongestOf(able) : null);
  // Before the account lists its models, an independent review still has the recommended one.
  const recommended = job === 'review' && reviewer === 'codex' && vendors.includes('codex') ? s.routing.codexModels().find((m) => m.isDefault)?.id : undefined;
  let chosen: Chosen;
  if (selected && (recommended === undefined || selected.vendor === 'codex')) chosen = selected;
  else if (recommended !== undefined) chosen = { vendor: 'codex', model: recommended, effort: economy ? 'low' : 'medium' };
  else if (selected) chosen = selected;
  else if (!wanted && job === 'advise') throw new NoHelper(NO_ADVISER);
  else if (out !== undefined) throw refusalOf(out);
  else if (wanted) throw new NoHelper('that AI is not connected, or cannot do this job here; tell the person');
  else throw new NoHelper(job === 'review' ? NO_REVIEWER : 'no connected AI has a model for this');
  const { vendor, model, effort } = chosen;
  if (!connected(vendor)) throw new NoHelper('the AI is not connected');
  const why = s.routing.whyNot(vendor, model ?? undefined, false, 'turn');
  if (why !== null) throw refusalOf(why);
  return { vendor, model, effort };
};
/** The level of a piece, from its conversation's: reading and reviewing never change a file, and a helper is never looser than its lead. */
export const modeOf = (piece: Piece, review: boolean, lead: Permissions) => (mode: PermissionMode): PermissionMode => {
  if (review || readOnly(piece) || lead === 'isolated') return 'plan';
  return strictness(lead) > strictness(mode) ? lead : mode;
};
