// Auto, the quota windows, the ledger and moving work to another vendor.
import type { Area, Choice, Pick as ModelPick, Vendor } from '../shared/model.ts';
import type { Built, Routing, Services } from '../contract/ports.ts';
import type { ModelInfo } from '../shared/engine.ts';
import { claudeAccount } from '../drivers/account.ts';
import { pick as pickOf, type Asked } from '../core/route.ts';
import type { EngineEvent } from '../contract/driver.ts';
import { Fail } from '../shared/failure.ts';
import { autoOf } from './auto.ts';
import { guesses as guessesOf } from './auto/guess.ts';
import { busyOf } from './auto/held.ts';
import { routerOf } from './auto/turn.ts';
import { type AccountParts, accountsOf } from './routing/books.ts';
import { paidStop } from './routing/paid.ts';
import { unbounded } from './unbounded.ts';
import { usageOf } from './usage_view.ts';

const CHECK_LIMIT = 20_000;

/** The one reply a question about money is for. */
export interface OfReply {
  readonly conversation: string;
  readonly reply: string;
}
/** contract-request: these belong in the port. Until then a caller narrows `services.routing` to this. */
export interface RoutingPlus extends Routing {
  /** `project`: where publishing waits for the person, Auto leaves Antigravity out. */
  fallback(choice: Choice, area: Area, project?: string): ModelPick;
  /** `reply`: the credits the person approved count for that one reply. */
  whyNot(vendor: Vendor, model: string | undefined, byHand: boolean, purpose: 'turn' | 'background', reply?: OfReply): string | null;
  /** Reads the accounts again (after a sign-in). */
  checkPlans(): Promise<void>;
}

export const routingWith = (parts: AccountParts = {}) => (s: Services): Omit<Built<'routing'>, 'port' | 'handlers'> & { readonly port: RoutingPlus } => {
  const accounts = accountsOf(s, parts);
  const auto = autoOf(s, accounts);
  let models: readonly ModelInfo[] = [];
  let closing = false;

  const usage: Routing['usage'] = () => {
    // A confirmed Antigravity plan shows before its CLI was looked for again.
    const shown = new Set([...auto.vendors(), ...(accounts.account('gemini').live.planSeenAt === null ? [] : (['gemini'] as const))]);
    return [...shown].map((v) => usageOf(v, accounts.account(v), accounts.snap(v), accounts.gate(v, null, { userTurn: { byHand: false } }) !== null, accounts.now(), accounts.offset()));
  };
  const tellUsage = (): void => s.tell({ type: 'usage', vendors: [...usage()] });
  /** What an account can do now is different: the screen and whoever waits hear of it. */
  const changed = (vendor: Vendor): void => {
    tellUsage();
    s.news.say('quota', { vendor });
  };
  const listed = (model: string): boolean => models.some((m) => m.id === model);
  const mayAsk = (vendor: Vendor, model: string): boolean =>
    s.launcher.cli(vendor) !== undefined && (vendor !== 'codex' || listed(model)) && accounts.whyNot(vendor, model, 'router') === null;

  const guesses = guessesOf(s, auto, mayAsk);
  const router = routerOf(s, auto, guesses, busyOf(s), () => {});
  const stopPaid = paidStop(s, accounts, () => false, () => false);

  const spent: Routing['spent'] = (work) => {
    if (work.part === 'main') flight.settled(work.vendor, work.startedAt);
    accounts.spent(work);
    tellUsage();
  };
  const flight = unbounded(s, accounts, (vendor, at, model) => spent({ part: 'main', vendor, model, startedAt: at, incomplete: true }));

  const quota: Routing['quota'] = (vendor, reading) => {
    if (!accounts.quota(vendor, reading)) return;
    s.tell({ type: 'quota', vendor, window: reading.window, used: reading.used, resetsAt: reading.resetsAt });
    stopPaid(vendor, false);
    changed(vendor);
  };
  const signals: Routing['signals'] = (vendor, said) => {
    if (vendor === 'local') return;
    stopPaid(vendor, accounts.signals(vendor, said));
    accounts.save(false);
    changed(vendor);
  };
  const heard = (vendor: Vendor, events: readonly EngineEvent[]): void => {
    for (const event of events) {
      if (event.type === 'quota') quota(vendor, event);
      if (event.type === 'signals') signals(vendor, event.signals);
    }
  };

  const readModels = async (): Promise<void> => {
    if (!s.launcher.cli('codex')) models = [];
    else models = (await s.drivers.codex.models?.()) ?? models;
    if (!closing) s.tell({ type: 'list' });
  };
  const checkClaude = async (): Promise<void> => {
    const cli = s.launcher.cli('claude');
    if (!cli) return;
    accounts.claudePlan(await claudeAccount({ programs: s.programs, cli, cwd: s.dataDir, withinMs: CHECK_LIMIT }));
    stopPaid('claude', false);
    accounts.save(true);
    changed('claude');
  };
  const checkCodex = async (): Promise<void> => {
    if (s.launcher.cli('codex')) heard('codex', (await s.drivers.codex.readAccount?.()) ?? []);
  };
  /** One account that does not answer never keeps the others from being read. */
  const check = async (vendors: readonly Vendor[]): Promise<void> => {
    const jobs = [...(vendors.includes('claude') ? [checkClaude] : []), ...(vendors.includes('codex') ? [checkCodex, readModels] : [])];
    for (const end of await Promise.allSettled(jobs.map((job) => job()))) {
      if (end.status === 'rejected') s.log(`an account was not read: ${end.reason instanceof Error ? end.reason.message : 'unknown'}`);
    }
  };

  const port: RoutingPlus = {
    route: (request) => router.route(request),
    fallback: (choice, area, project) => auto.fallback(choice, area, project),
    given: router.given,
    pickFor(asked: Asked, { only, project }) {
      const routed = auto.table(asked, { only, project });
      return routed && pickOf(routed);
    },
    whyNot(vendor, model, byHand, purpose) {
      const why = accounts.whyNot(vendor, model ?? null, purpose === 'background' ? 'summary' : { userTurn: { byHand } });
      if (why !== null) return why;
      // What the person picked is asked of the CLI as it is. Until the list was read only a background question waits for it.
      const unlisted = vendor === 'codex' && model !== undefined && !listed(model) && (purpose === 'background' || (!byHand && models.length > 0));
      return unlisted ? 'error.noSubscription' : null;
    },
    snap: accounts.snap,
    usage,
    vendors: auto.vendors,
    codexModels: () => models,
    quota,
    signals,
    limited(vendor, words) {
      accounts.limited(vendor, words);
      changed(vendor);
    },
    // Until a turn can move, a limit is said and never waited for in silence.
    recover: async () => {
      throw new Fail('error.quotaOut');
    },
    spent,
    checkPlans: () => check(['claude', 'codex']),
  };

  s.news.on('gone', ({ conversation }) => router.forget(conversation));
  s.news.on('clis', ({ vendors }) => void check(vendors));
  return {
    port,
    async start() {
      await accounts.open();
      // Nobody waits for the CLIs: until an account answered, Auto does not spend on it.
      void check(['claude', 'codex']);
    },
    async stop() {
      closing = true;
      guesses.close();
      await accounts.close();
    },
  };
};
export const routing = routingWith();
