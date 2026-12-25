// What Faber knows of each account now: the ledger with what is only known while it runs, the one door before a request
// reaches a CLI, and the few things that change either.
//
// The ledger in memory is this file's own and every decision reads it at once. The disk follows through the store's file, at
// most every half minute for readings and at once for money.
import type { Services } from '../../contract/ports.ts';
import type { Signals } from '../../contract/driver.ts';
import type { LedgerFile } from '../../store/budget.ts';
import { AGY_BACKOFF, type Billing, type Purpose, type Snap, type Why, familyOf, familyOut, gate, windowsShowRoom } from '../../core/budget.ts';
import { claudeEnvBilled } from '../../core/signals.ts';
import { limitedFamily } from '../../core/failure.ts';
import { type Account, type Books, type Ledger, learnWeights, newBooks, of, planDetected, planFailed, planMissing, plausible, primary, record, settleLatePart, snap as snapOf, span, spendPart, spendSaved, worked } from '../../store/ledger.ts';
import { recoverUnbounded } from '../../store/project_budget.ts';
import type { UsagePart, Vendor } from '../../shared/model.ts';

/** Between two writes of readings, in seconds. */
const LEDGER_EVERY = 30;
/** How long one model family is out when nothing said until when. */
const FAMILY_BACKOFF = 3600;

export interface Reading {
  readonly window: string;
  readonly used: number;
  readonly resetsAt: number;
}
export interface Work {
  readonly part: UsagePart;
  readonly vendor: Vendor;
  readonly model: string;
  /** Unix milliseconds. */
  readonly startedAt: number;
  readonly costUsd?: number;
  readonly incomplete: boolean;
  /** The price of a call that was counted when it was stopped: only the money is added. */
  readonly late?: boolean;
}
/** What a test may put in place of the PC's own. */
export interface AccountParts {
  readonly env?: () => Iterable<[string, string | undefined]>;
  /** Seconds east of UTC. */
  readonly offset?: (ms: number) => number;
}
export interface Accounts {
  /** Unix seconds. */
  now(): number;
  offset(): number;
  ledger(): Ledger;
  account(vendor: Vendor): Account;
  /** One of its turns runs now. */
  running(vendor: Vendor): boolean;
  /** The account's quota as every decision and the screen see it: a floor while one of its turns runs. */
  snap(vendor: Vendor): Snap;
  /** The one door before a request reaches a CLI. Null lets it in. */
  gate(vendor: Vendor, family: string | null, purpose: Purpose, approved?: boolean): Why | null;
  /** The same for one model, as the key the person reads. */
  whyNot(vendor: Vendor, model: string | null, purpose: Purpose, approved?: boolean): string | null;
  quota(vendor: Vendor, reading: Reading): boolean;
  /** Every window of the account was just read: room in all of them ends a limit nobody gave an end to. */
  readingDone(vendor: Vendor): void;
  /** Answers whether paid credit was spent since it last said how much is left. */
  signals(vendor: Vendor, signals: Signals): boolean;
  limited(vendor: Vendor, words: string): void;
  /** A limit nobody gave an end to is only known to be over by trying: the flag goes, and the next turn finds out. */
  retry(vendors: readonly Vendor[]): void;
  spent(work: Work): void;
  /** What a check of the Claude account said; null when it failed. */
  claudePlan(found: Signals | null): void;
  billing(vendor: Vendor): Billing;
  save(force: boolean): void;
  /** The count of answers in flight cannot be trusted any more: nothing more is written over the file. */
  closeOnDamage(change: () => void): void;
  /** What was spent is known, so work nobody asked for may spend. Never with a damaged ledger, nor while its copy is kept. */
  mayWorkAlone(): boolean;
  open(): Promise<void>;
  /** Everything learned so far is on the disk. */
  close(): Promise<void>;
}

// contract-request: `Routing.mayWorkAlone`.
export type WithAlone = Pick<Accounts, 'mayWorkAlone'>;
/** Asked by everything that starts work by itself. Who cannot say it is known says no. */
export const mayWorkAlone = (s: Services): boolean => (s.routing as Partial<WithAlone>).mayWorkAlone?.() === true;

const localOffset = (ms: number): number => -new Date(ms).getTimezoneOffset() * 60;

export const accountsOf = (s: Services, { env = () => Object.entries(process.env), offset = localOffset }: AccountParts = {}): Accounts => {
  let known: Books | undefined;
  /** The file was read and is whole. Until then nothing is written over it. */
  let trusted = false;
  let closed = false;
  let unsaved = false;
  let savedAt = Number.NEGATIVE_INFINITY;
  let writing: Promise<void> | undefined;
  let again = false;
  const envBilled = claudeEnvBilled(env());
  const now = (): number => s.clock.now() / 1000;
  /** Read at the first question, so a turn that starts before this module does finds what the last run knew. */
  const books = (): Books => {
    if (known) return known;
    known = newBooks({ ...s.store.ledger.now() });
    closeOnDamage(() => {
      if (recoverUnbounded(books().ledger, spendSaved)) save(true);
    });
    return known;
  };
  const account = (vendor: Vendor): Account => of(books(), vendor);

  const alone = (): boolean => trusted && !closed;
  const write = (): void => {
    if (writing) {
      again = true;
      return;
    }
    unsaved = false;
    writing = s.store.ledger
      .change(() => ({ ...books().ledger }))
      .then(
        () => void (savedAt = now()),
        // The next reading tries again.
        (e: unknown) => {
          savedAt = Number.NEGATIVE_INFINITY;
          unsaved = true;
          s.log(`the quota ledger was not saved: ${e instanceof Error ? e.message : 'unknown'}`);
        },
      )
      .finally(() => {
        writing = undefined;
        if (!again) return;
        again = false;
        write();
      });
  };
  const save = (force: boolean): void => {
    const since = now() - savedAt;
    unsaved = true;
    if (alone() && (force || !(since >= 0 && since < LEDGER_EVERY))) write();
  };
  const closeOnDamage = (change: () => void): void => {
    try {
      change();
    } catch {
      closed = true;
      s.log('the quota ledger on the disk is damaged: nothing more is written over it');
    }
  };

  const turnRuns = (vendor: Vendor): boolean => {
    for (const { id } of s.conversations.loaded()) if (s.turns.current(id) && s.sessions.live(id)?.vendor === vendor) return true;
    return false;
  };
  const snap = (vendor: Vendor): Snap => {
    const seen = snapOf(account(vendor), now());
    if (vendor === 'claude' && envBilled) seen.billing = 'usageBilled';
    seen.counting ||= turnRuns(vendor);
    return seen;
  };
  const allowed = (vendor: Vendor, family: string | null, purpose: Purpose, approved = false): Why | null => {
    // The person's own PC: no plan, no window and nothing billed.
    if (vendor === 'local') return null;
    const alone = typeof purpose === 'object' && !purpose.userTurn.byHand;
    if (vendor === 'gemini' && alone && account(vendor).live.planSeenAt === null) return 'billing';
    return gate(snap(vendor), family, purpose, approved, now());
  };

  const signals = (vendor: Vendor, said: Signals): boolean => {
    const { saved, live } = account(vendor);
    const spent = live.creditBalance !== null && said.creditBalance !== undefined && said.creditBalance < live.creditBalance;
    if (said.creditBalance !== undefined) live.creditBalance = said.creditBalance;
    if (said.reach !== undefined) live.reach = said.reach;
    if (said.overageActive !== undefined) live.overageActive = said.overageActive;
    if (said.billing !== undefined) live.billing = said.billing;
    if (said.paidFallback !== undefined) [saved.paid_fallback, saved.paid_fallback_at] = [said.paidFallback, now()];
    if (said.plan !== undefined) planDetected(account(vendor), said.plan, now());
    return spent;
  };

  return {
    now,
    offset: () => offset(s.clock.now()),
    ledger: () => books().ledger,
    account,
    running: turnRuns,
    snap,
    gate: allowed,
    whyNot(vendor, model, purpose, approved) {
      const why = allowed(vendor, model === null ? null : familyOf(model), purpose, approved);
      if (why === null) return null;
      if (why !== 'billing') return 'error.quotaOut';
      return snap(vendor).billing === 'unknown' ? 'error.billingUnknown' : 'error.billedPerUse';
    },
    billing: (vendor) => snap(vendor).billing,
    quota(vendor, { window, used, resetsAt }) {
      // A reading that cannot be real is shown nowhere and nobody learns from it.
      if (vendor === 'local' || !plausible(used, resetsAt)) return false;
      record(account(vendor), window, used, resetsAt, now(), offset(s.clock.now()));
      save(false);
      return true;
    },
    readingDone(vendor) {
      const { live } = account(vendor);
      if (live.reach === 'clear' || live.reach.out !== null || !windowsShowRoom(snap(vendor), now())) return;
      live.reach = 'clear';
      save(true);
    },
    signals,
    retry(vendors) {
      for (const vendor of vendors) {
        const { live } = account(vendor);
        if (live.reach === 'clear' || live.reach.out !== null) continue;
        live.reach = 'clear';
        save(true);
      }
    },
    limited(vendor, words) {
      const held = account(vendor);
      const { live, saved } = held;
      const family = limitedFamily(words);
      const until = live.reach === 'clear' ? null : live.reach.out;
      if (vendor === 'gemini') live.reach = { out: until !== null && until > now() ? until : now() + AGY_BACKOFF };
      else if (family === null) live.reach = { out: until !== null && until > now() ? until : null };
      else if (!familyOut(snap(vendor), family, now())) {
        const window = `seven_day_${family}`;
        const resets = saved.readings[window]?.resets_at ?? 0;
        record(held, window, 1, resets > now() ? resets : now() + FAMILY_BACKOFF, now(), offset(s.clock.now()));
      }
      save(true);
    },
    spent({ part, vendor, model, startedAt, costUsd, incomplete, late }) {
      const [at, start, cost] = [now(), startedAt / 1000, costUsd ?? null];
      const held = account(vendor);
      if (late) {
        settleLatePart(held, part, cost, at, offset(s.clock.now()));
        return save(true);
      }
      const main = primary(held, at);
      const read = main === null ? undefined : held.saved.readings[main]?.read_at;
      const end = read !== undefined && read >= start && read <= at ? read : at;
      spendPart(held, part, cost, incomplete, at, offset(s.clock.now()));
      span(held, { start, end, model, cost, incomplete });
      worked(held, { start, finished: at, model, cost, incomplete }, at);
      learnWeights(held, at);
      save(true);
    },
    claudePlan(found) {
      const held = account('claude');
      if (found === null) return planFailed(held);
      const said: Signals = envBilled && found.billing === 'subscription' ? { ...found, billing: 'usageBilled' } : found;
      signals('claude', said);
      if (said.plan === undefined && said.billing !== 'usageBilled') planMissing(held);
    },
    save,
    closeOnDamage,
    mayWorkAlone: alone,
    async open() {
      books();
      // contract-request: `Store.ledger.forSpending`.
      await (s.store.ledger as LedgerFile).forSpending().then(
        () => void (trusted = true),
        (e: unknown) => s.log(`the quota ledger cannot be trusted, so nothing starts by itself and it is not written: ${e instanceof Error ? e.message : 'unknown'}`),
      );
      if (alone() && unsaved) write();
      while (writing) await writing;
    },
    async close() {
      while (writing) await writing;
      if (alone() && unsaved) write();
      while (writing) await writing;
    },
  };
};
