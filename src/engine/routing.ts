// Auto, the quota windows, the ledger and moving work to another vendor.
import type { Choice, Message, QuotaReading, Vendor } from '../shared/model.ts';
import type { WithLast } from './build.ts';
import type { Built, Routing, Services } from '../contract/ports.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { ModelInfo } from '../shared/engine.ts';
import { type AccountStatus, accountStatus } from '../drivers/account.ts';
import { pick as pickOf, type Asked, type Factor, type OneRead, type Profile } from '../core/route.ts';
import type { EngineEvent } from '../contract/driver.ts';
import { VENDOR_ORDER } from '../core/model.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { type Auto, autoOf } from './auto.ts';
import { clarifyOf } from './clarify.ts';
import { expiringQuota } from './expiring_quota.ts';
import { overloadOf } from './overload.ts';
import { type Stronger, strongerOf } from './stronger.ts';
import { cleanTitle } from './turns/naming.ts';
import type { QueuedReads } from './auto/queued.ts';
import type { TurnRef } from '../contract/state.ts';
import { guesses as guessesOf } from './auto/guess.ts';
import { busyOf } from './auto/held.ts';
import { learning } from './auto/learned.ts';
import { routerOf } from './auto/turn.ts';
import { quotaWatch } from './quota_watch.ts';
import { recoveryOf } from './recovery.ts';
import { type AccountParts, type WithAlone, accountsOf } from './routing/books.ts';
import { antigravityOf } from './routing/antigravity.ts';
import { mayRunOf } from './routing/may_run.ts';
import { paidStop, type QuotaNews } from './routing/paid.ts';
import { unbounded } from './unbounded.ts';
import { usageOf } from './usage_view.ts';

/** How long the person waits for "is it signed in?". */
const SIGN_IN_LIMIT = 20_000;
/** Seconds a list of Codex's models serves before a sign-in check asks for it again. */
const MODELS_FOR = 600;

/** contract-request: these belong in the port. Until then a caller narrows `services.routing` to this. */
export interface RoutingPlus extends Routing, WithAlone {
  /** Reads the accounts again (after a sign-in). */
  checkPlans(): Promise<void>;
  /** The rest of a wait for quota is over: a limit the CLI gave no reset for is tried again. */
  retry(): void;
  /** Asks Codex for its models in the background, while there are none or they were read long ago. */
  renewModels(): void;
  /** The reply of a plan limit waits in its place until the quota is back. */
  waitForReset(conversation: string, reply: string): Promise<void>;
  /** Asks the CLI whether it is signed in, and learns its plan on the way. For the setup's own check. */
  account(vendor: Vendor): Promise<AccountStatus>;
  /** The models Antigravity listed at its last check. */
  antigravityModels(): readonly ModelInfo[] | undefined;
  /** The latest reading of each quota window. */
  quotas(): QuotaReading[];
  /** An answer was asked again (`again`: the first request, word for word) on this choice. */
  redone(answer: Readonly<Message>, again: boolean, choice: Choice): void;
  /** The turn ended for `why` (`reason.fail.*`). True: it rests and goes on by itself in the same session and reply. */
  overloaded(turn: TurnRef, why: string | undefined): boolean;
  /** Nobody waits for that any more. True while it rested: the caller ends the reply, for no CLI is at work. */
  stopRest(conversation: string): boolean;
  /** Stop on a reply no CLI works on: it no longer waits for its quota or moves. True when it had ended for its quota with a way to go on. */
  stopWaiting(conversation: string): boolean;
  /** The turn did not end well. True: it had moved to this AI, and its reply was ended as a move that failed. */
  moveBroke(turn: Pick<TurnRef, 'conversation' | 'reply'>, limit: boolean): boolean;
  /** The text that goes to the CLI, with what the read of a first request adds after the person's words. */
  noted(conversation: string, reply: string, text: string): string;
  /** What was read of the messages that wait. `sent`: right after one was added. */
  readonly queued: Pick<QueuedReads, 'sent' | 'newSubject' | 'apart' | 'drop' | 'tidy'>;
  /** The pick, or another AI's when it is Antigravity and that level is not one it may run at. Throws when there is no other. */
  offAntigravity: Auto['offAntigravity'];
  /** Counts the end of a handed-out conversation's turn; answers the line its report adds, or null. */
  emptyEnd: Stronger['emptyEnd'];
  /** What a row of the table costs the quota of this moment: a helper's model is priced as Auto prices it. */
  factor(profile: Profile): Factor;
  /** The router's one read of the request the last reply answers: its risk and size say how deep the review goes. Undefined when
   * nothing read it, as for a model picked by hand. */
  lastRead(conversation: string): OneRead | undefined;
}

/** Letters kept of a plan's name the person typed. */
const PLAN_NAME = 40;
type Handlers = Pick<HandlersOf<'routing'>, 'quota' | 'quota_attention' | 'answer_plan' | 'approve_credits' | 'move_turn' | 'forget_auto_learned' | 'route_draft'>;

export const routingWith = (parts: AccountParts = {}) => (s: Services): Omit<Built<'routing'>, 'port' | 'handlers'> & WithLast & { readonly port: RoutingPlus; readonly handlers: Handlers } => {
  const accounts = accountsOf(s, parts);
  const auto = autoOf(s, accounts);
  let models: readonly ModelInfo[] = [];
  let modelsReadAt = Number.NEGATIVE_INFINITY;
  let readingModels = false;
  let closing = false;
  /** The latest reading of each window, as its CLI said it: what an earlier run read counts until its window is over. */
  const readings = new Map<string, QuotaReading>();
  for (const vendor of VENDOR_ORDER) {
    for (const [window, { used, resets_at: resetsAt }] of Object.entries(accounts.account(vendor).saved.readings)) {
      if (resetsAt > accounts.now()) readings.set(`${vendor} ${window}`, { vendor, window, used, resetsAt });
    }
  }
  const quotas = (): QuotaReading[] => [...readings.values()].toSorted((a, b) => VENDOR_ORDER.indexOf(a.vendor) - VENDOR_ORDER.indexOf(b.vendor) || byteOrder(a.window, b.window));

  const usage: Routing['usage'] = () => {
    // A confirmed Antigravity plan shows before its CLI was looked for again.
    const shown = new Set([...auto.vendors(), ...(accounts.account('gemini').live.planSeenAt === null ? [] : (['gemini'] as const))]);
    return [...shown].map((v) => usageOf(v, accounts.account(v), accounts.snap(v), accounts.gate(v, null, { userTurn: { byHand: false } }) !== null, accounts.now(), accounts.offset()));
  };
  const tellUsage = (): void => s.tell({ type: 'usage', vendors: [...usage()] });
  /** What an account can do now is different: the screen and whoever waits hear of it. */
  const changed = (vendor: Vendor, spent = false): void => {
    tellUsage();
    const news: QuotaNews = { vendor, ...(spent ? { spent } : {}) };
    s.news.say('quota', news);
  };
  const listed = (model: string): boolean => models.some((m) => m.id === model);
  const mayAsk = (vendor: Vendor, model: string): boolean =>
    s.launcher.cli(vendor) !== undefined && (vendor !== 'codex' || listed(model)) && accounts.whyNot(vendor, model, 'router') === null;

  const guesses = guessesOf(s, auto, mayAsk);
  const clarify = clarifyOf(s, mayAsk);
  const rename = (id: string, title: string, why: 'router' | 'newSubject'): void => {
    const name = cleanTitle(title);
    if (name !== '' && !s.switches.off('title') && s.switches.automatic('title')) s.conversations.title(id, name, why);
  };
  const titled = (id: string, title: string | null): void => {
    const c = s.conversations.get(id);
    if (c?.messages.length === 2 && c.branchOf === undefined && c.startedBy === undefined) rename(id, title ?? '', 'router');
  };
  const router = routerOf(s, auto, guesses, busyOf(s), {
    unread: clarify.ask,
    read(id, reply, text, read) {
      clarify.read(id, reply, text, read.clarify);
      titled(id, read.title);
    },
    // Never over a name the person gave it.
    newSubject: (id, title) => rename(id, title, 'newSubject'),
  });
  const recovery = recoveryOf(s, { accounts, auto, mayRun: mayRunOf(s, auto.guarded), mayAsk, confidence: (id) => router.lastRead(id)?.asked.confidence });
  const stopPaid = paidStop(s, accounts, recovery);
  const overload = overloadOf(s, {
    accounts,
    approved: recovery.approved,
    paying: (id, vendor) => flight.begin(id, vendor),
  });
  const expiring = expiringQuota(s, { accounts, vendors: auto.vendors });

  const spent: Routing['spent'] = (work) => {
    const began = work.part === 'main' && work.conversation !== undefined ? flight.settled(work.vendor, work.conversation) : undefined;
    accounts.spent({ ...work, startedAt: began ?? work.startedAt });
    tellUsage();
  };
  const flight = unbounded(s, accounts, (vendor, at, model, conversation) => spent({ part: 'main', conversation, vendor, model, startedAt: at, incomplete: true }));

  const quota: Routing['quota'] = (vendor, reading) => {
    if (!accounts.quota(vendor, reading)) return;
    readings.set(`${vendor} ${reading.window}`, { vendor, window: reading.window, used: reading.used, resetsAt: reading.resetsAt });
    s.tell({ type: 'quota', vendor, window: reading.window, used: reading.used, resetsAt: reading.resetsAt });
    stopPaid(vendor, false);
    changed(vendor);
  };
  const signals: Routing['signals'] = (vendor, said) => {
    if (vendor === 'local') return;
    const credit = accounts.signals(vendor, said);
    stopPaid(vendor, credit);
    accounts.save(false);
    changed(vendor, credit);
  };
  const heard = (vendor: Vendor, events: readonly EngineEvent[]): void => {
    for (const event of events) {
      if (event.type === 'quota') quota(vendor, event);
      if (event.type === 'signals') signals(vendor, event.signals);
    }
  };

  /** The other windows of this account are not there any more. */
  const keepWindows = (vendor: Vendor, windows: ReadonlySet<string>): void => {
    for (const [key, held] of readings) if (held.vendor === vendor && !windows.has(held.window)) readings.delete(key);
    const { saved } = accounts.account(vendor);
    for (const held of [saved.readings, saved.zero_turn_readings]) for (const window of Object.keys(held)) if (!windows.has(window)) delete held[window];
  };
  const watch = quotaWatch(s, {
    accounts, heard,
    vendors: auto.vendors,
    running: accounts.running,
    changed(vendor) {
      stopPaid(vendor, false);
      changed(vendor);
    },
    keepWindows,
    ticks: [recovery.due, expiring.tick],
  });

  const learned = learning(s);
  const antigravity = antigravityOf(s, accounts, () => keepWindows('gemini', new Set()), () => {
    changed('gemini');
    s.tell({ type: 'list' });
  });

  /** Its one server tells the account too. Asked for again while it runs, it starts no second one: that answer serves both. */
  const readModels = async (): Promise<void> => {
    if (!s.launcher.cli('codex')) models = [];
    else {
      if (readingModels) return;
      readingModels = true;
      try {
        const found = (await s.drivers.codex.models?.(watch.codexSaid)) ?? models;
        models = s.launcher.cli('codex') ? found : [];
        modelsReadAt = accounts.now();
      } finally {
        readingModels = false;
      }
    }
    if (!closing) s.tell({ type: 'list' });
  };
  const readModelsAside = (): void => void readModels().catch((e: unknown) => s.log(`the models of an account were not read: ${e instanceof Error ? e.message : 'unknown'}`));
  /** One account that does not answer never keeps the others from being read. */
  const check = async (jobs: readonly (() => Promise<void>)[]): Promise<void> => {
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
    whyNot(vendor, model, byHand, purpose, reply) {
      const turn = purpose === 'turn';
      const why = accounts.whyNot(vendor, model ?? null, turn ? { userTurn: { byHand } } : 'summary', turn && recovery.allowed(vendor, reply?.reply));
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
    retry() {
      accounts.retry(auto.vendors());
      // A fresh reading may show room nobody knows of yet; when it comes, it wakes who waits.
      watch.again();
    },
    recover: recovery.recover,
    waitForReset: recovery.waitForReset,
    paying: flight.aside,
    spent,
    checkPlans: () => check([() => watch.checkClaude(true), watch.checkCodex]),
    renewModels() {
      if (s.launcher.cli('codex') && (models.length === 0 || accounts.now() - modelsReadAt > MODELS_FOR)) readModelsAside();
    },
    async account(vendor) {
      if (vendor === 'gemini') return antigravity.check(SIGN_IN_LIMIT);
      const cli = s.launcher.cli(vendor);
      return cli ? accountStatus(vendor, { programs: s.programs, cli, cwd: s.dataDir, withinMs: SIGN_IN_LIMIT }) : 'unknown';
    },
    antigravityModels: antigravity.models,
    quotas,
    redone: learned.redone,
    overloaded: overload.again,
    stopRest: overload.stop,
    stopWaiting: recovery.stopWaiting,
    moveBroke: recovery.moveBroke,
    noted: clarify.noted,
    queued: router.queued,
    emptyEnd: strongerOf(s).emptyEnd,
    factor: auto.factor,
    offAntigravity: auto.offAntigravity,
    lastRead: router.lastRead,
    mayWorkAlone: accounts.mayWorkAlone,
  };

  s.news.on('gone', ({ conversation }) => {
    router.forget(conversation);
    clarify.forget(conversation);
  });
  s.news.on('clis', ({ vendors }) => {
    if (vendors.includes('claude')) void check([() => watch.checkClaude(true)]);
    if (vendors.includes('codex')) readModelsAside();
  });
  const handlers: Handlers = {
    // Without the conversation no turn of it waits for this answer: the card is stale.
    async approve_credits({ id, turnId, vendor }) {
      await s.conversations.open(id).catch(() => undefined);
      await recovery.approve(id, turnId, vendor);
    },
    async move_turn({ id, turnId }) {
      await s.conversations.open(id).catch(() => undefined);
      recovery.move(id, turnId);
    },
    quota: () => ({ quotas: quotas(), usage: [...usage()] }),
    quota_attention({ visible, focused }) {
      if (focused) s.news.say('focused', {});
      return watch.attention(visible, focused);
    },
    /** It never changes how the sign-in is billed, and a plan the CLI names later takes its place. */
    answer_plan({ vendor, plan }) {
      const name = plan.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, PLAN_NAME);
      if (name === '') return;
      accounts.account(vendor).saved.typed_plan = name;
      accounts.save(true);
      tellUsage();
    },
    forget_auto_learned: learned.forget,
    /** While the person types in Auto: the answer comes sooner when the read is over before Send. */
    async route_draft({ req, text }) {
      if (req.choice.vendor !== 'auto' || text.trim() === '' || !s.switches.automatic('readDraft')) return;
      const id = req.conversationId ?? undefined;
      const c = id === undefined ? undefined : await s.conversations.open(id).catch(() => undefined);
      const { area, projectId } = c ?? req;
      // A project whose folder is gone, or leads elsewhere, starts nothing.
      if (area === 'project' && (!projectId || !(await s.projects.folder(projectId).then(() => true, () => false)))) return;
      const next = c ? router.next(c.id) : null;
      if (next !== undefined) guesses.typing(c?.id ?? `new:${area}:${projectId ?? ''}`, text, next?.vendor);
    },
  };
  return {
    port,
    handlers,
    async start() {
      await accounts.open();
      // Nobody waits for the CLIs: until an account answered, Auto does not spend on it.
      readModelsAside();
      watch.start();
      // The first-run cards check their own account. A person coming back gets one check in the background, so Antigravity
      // and its models are in the picker without a visit to Settings.
      if (s.launcher.cli('gemini') && s.store.settings.now().setup) void antigravity.check(SIGN_IN_LIMIT).catch((error: unknown) => s.log(`Antigravity was not checked: ${String(error)}`));
    },
    async stop() {
      closing = true;
      guesses.close();
      recovery.close();
      overload.close();
      expiring.close();
      watch.stop();
      await accounts.close();
    },
    // A reply that the close cuts is counted by whoever ran it, after this module stopped.
    last: () => accounts.close(),
  };
};
export const routing = routingWith();
