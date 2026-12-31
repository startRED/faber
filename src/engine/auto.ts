// Auto: the table's pick for a request, on the quota of this moment, and what stands when nobody judged it.
import type { Services } from '../contract/ports.ts';
import type { Permissions } from '../contract/driver.ts';
import { familyOf, profileM, type Snap, stepOk } from '../core/budget.ts';
import { supportsAntigravity } from '../core/model.ts';
import { type Asked, candidates, choosePacedScoped, type Factor, lifted, lighterRead, limitNote, NEUTRAL, pick as pickOf, type Profile, readCost, type Reading, readingOf, type Routed, usual, weakerThan } from '../core/route.ts';
import { pickModel } from '../core/router.ts';
import { Fail } from '../shared/failure.ts';
import type { Area, Choice, Pick, Vendor } from '../shared/model.ts';
import { lifted as isLifted } from '../store/auto_learned.ts';
import { shape } from '../store/ledger.ts';
import type { Accounts } from './routing/books.ts';

export const NOTHING_READ: Reading = readingOf(0, 0, 0, 0, null);
const ALONE = { userTurn: { byHand: false } } as const;

export interface TableAsk {
  /** A conversation under way stays inside its own subscription, where the CLI keeps the history. */
  readonly only?: Vendor | undefined;
  readonly project: boolean;
  readonly reading?: Reading;
  /** Only the start of a conversation follows what the person's redoing taught. */
  readonly learned?: boolean;
  /** Publishing there waits for the person, which Antigravity cannot do. */
  readonly guarded?: boolean;
}
export interface Auto {
  /** The accounts Auto, helpers and reviews choose among. */
  vendors(): readonly Vendor[];
  codexIds(): readonly string[];
  recommended(): string | null;
  /** Antigravity may take a turn nobody attends, at this level. */
  antigravityReady(level?: Permissions): boolean;
  guarded(project: string | undefined): boolean;
  /** The rows that may run now. */
  profiles(only: Vendor | undefined, guarded: boolean): readonly Profile[];
  table(verdict: Asked, ask: TableAsk): Routed | null;
  /** What a row costs the quota of this moment, as the table prices it; for who chooses among rows of its own. */
  factor(profile: Profile): Factor;
  /** A pick for the choice, before anyone judged the request. Throws the key of why nobody answers. */
  fallback(choice: Choice, area: Area, project?: string): Pick;
  /** The same before the table was asked: the everyday default, for `unjudged`. */
  plain(choice: Choice, area: Area, project?: string): Pick;
  /** `first`: a conversation's first message, which may be plainly small. */
  unjudged(area: Area, fallback: Pick, first?: { readonly text: string; readonly attached: number; readonly guarded: boolean }): Pick;
  /** The same pick, or Auto's pick without Antigravity when it cannot run at this level. */
  offAntigravity(level: Permissions, pick: Pick): Pick;
}

export const autoOf = (s: Services, accounts: Accounts): Auto => {
  const vendors = (): readonly Vendor[] =>
    (['claude', 'codex', 'gemini'] as const).filter((v) => s.launcher.cli(v) !== undefined && (v !== 'gemini' || accounts.account(v).live.planSeenAt !== null));
  const codexIds = (): readonly string[] => s.routing.codexModels().map((m) => m.id);
  const recommended = (): string | null => s.routing.codexModels().find((m) => m.isDefault)?.id ?? null;
  const antigravityReady = (level: Permissions = s.store.settings.now().permissions ?? 'dontAsk'): boolean =>
    s.launcher.cli('gemini') !== undefined && supportsAntigravity(level) && accounts.gate('gemini', null, ALONE) === null;
  /** A project whose record cannot be found may ask to publish: Antigravity stays out. */
  const guarded = (project: string | undefined): boolean => {
    if (project === undefined) return false;
    const known = s.store.projects.now().find((p) => p.id === project);
    return known === undefined || (known.limits?.requirePublishApproval ?? false);
  };
  /** One the caller names was held to its conversation's own level already. */
  const among = (only: Vendor | undefined, without: boolean): readonly Vendor[] =>
    vendors().filter((v) => (v !== 'gemini' || !without) && (only === undefined ? v !== 'gemini' || antigravityReady() : v === only));

  const profiles: Auto['profiles'] = (only, without) =>
    candidates(among(only, without), codexIds()).filter((p) => accounts.gate(p.vendor, familyOf(p.model), ALONE) === null);

  /** Many rows of one account are priced on one look at it. */
  const pricing = (offset: number, now: number): ((p: Profile) => Factor) => {
    const known = new Map<Vendor, { readonly snap: Snap; readonly shape: ReturnType<typeof shape>; readonly weights: Readonly<Record<string, number>> }>();
    return (p) => {
      let its = known.get(p.vendor);
      if (!its) {
        const account = accounts.account(p.vendor);
        its = { snap: accounts.snap(p.vendor), shape: shape(account), weights: account.saved.weights.w };
        known.set(p.vendor, its);
      }
      return { m: profileM(its.snap, familyOf(p.model), its.shape, offset, now), w: its.weights[p.model] ?? 1, stepOk: stepOk(its.snap, now), read: 0 };
    };
  };

  const table: Auto['table'] = (verdict, { only, project, reading = NOTHING_READ, learned = false, guarded: without = false }) => {
    const [now, offset] = [accounts.now(), accounts.offset()];
    const asked = candidates(among(only, without), codexIds()).map((p) => ({ p, why: accounts.gate(p.vendor, familyOf(p.model), ALONE) }));
    const usable = asked.filter(({ why }) => why === null).map(({ p }) => p);
    // What only the quota keeps out: an account whose billing nobody confirmed is no quota brake.
    const account = asked.filter(({ why }) => why !== 'billing').map(({ p }) => p);
    const priced = pricing(offset, now);
    const open = new Set(usable.map((p) => p.vendor));
    const factor = (p: Profile): Factor => (open.has(p.vendor) ? { ...priced(p), read: readCost(p, reading) } : NEUTRAL);
    const { kind, difficulty, check, scope, confidence } = verdict;
    const chosen = choosePacedScoped(kind, difficulty, check, scope, confidence, project, usable, factor);
    if (!chosen) return null;
    const routed = learned && isLifted(s.store.learned.now(), chosen.kind, now) ? lifted(chosen, usable, factor) : chosen;
    return { ...routed, pace: routed.pace ?? limitNote(routed, account) };
  };

  const unjudged: Auto['unjudged'] = (area, fallback, first) => {
    if (fallback.reason !== 'reason.autoDefault' && fallback.reason !== 'reason.autoOnly') return fallback;
    const project = area === 'project';
    const row = (verdict: Asked): Routed | null => table(verdict, { project, learned: true, guarded: first?.guarded ?? false });
    const everyday = row(usual(project));
    if (!everyday) return fallback;
    const pick: Pick = { ...pickOf(everyday), reason: 'reason.autoImmediate' };
    // Only a project's everyday row is made for hard code: a plainly small first request starts on a lighter one.
    const small = first && project ? lighterRead(first.text, first.attached) : null;
    const lighter = small && row(small);
    return lighter && weakerThan(lighter, pick) ? { ...pickOf(lighter), reason: 'reason.autoSimple' } : pick;
  };

  /** When the caller does not say which project it is, one that waits to publish keeps Antigravity out of all of them. */
  const without = (area: Area, project?: string): boolean =>
    project !== undefined ? guarded(project) : area === 'project' && s.store.projects.now().some((p) => guarded(p.id));
  const plain: Auto['plain'] = (choice, area, project) => {
    if (choice.vendor !== 'auto') {
      if (choice.vendor === 'local') {
        const why = s.local.whyMissing(choice.model);
        if (why !== null) throw new Fail(why);
      }
      // The person's own choice needs only the program: Antigravity's account answers some seconds after the start, and one that
      // is signed out says so when the conversation opens.
      const pick = pickModel(choice, s.launcher.cli(choice.vendor) ? [choice.vendor] : [], recommended());
      if (!pick) throw new Fail('error.noSubscription');
      return pick;
    }
    const waits = without(area, project);
    const pick = pickModel(choice, among(undefined, waits), recommended());
    if (!pick) throw new Fail(waits && s.launcher.cli('gemini') ? 'error.antigravity.publishApproval' : 'error.noSubscription');
    return pick;
  };

  return {
    vendors, codexIds, recommended, antigravityReady, guarded, profiles, table, plain, unjudged,
    factor: (profile) => pricing(accounts.offset(), accounts.now())(profile),
    fallback: (choice, area, project) => unjudged(area, plain(choice, area, project), { text: '', attached: 0, guarded: without(area, project) }),
    offAntigravity(level, pick) {
      if (pick.vendor !== 'gemini' || antigravityReady(level)) return pick;
      const other = pickModel({ vendor: 'auto' }, vendors().filter((v) => v !== 'gemini'), recommended());
      if (!other) throw new Fail('error.access.noAi');
      return other;
    },
  };
};
