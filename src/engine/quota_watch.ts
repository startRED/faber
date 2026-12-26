// Keeps the quota readings fresh without asking a model. Claude Code and Antigravity answer `/usage` themselves and Codex's
// server its rate limits; short hidden runs of them follow `src/core/cadence.ts`: at start, on a timer, after a turn ends, on
// focus and after the PC slept. What a turn's own stream says on the way goes through the same port.
import type { Services } from '../contract/ports.ts';
import type { EngineEvent } from '../contract/driver.ts';
import { STALE_SECS } from '../core/budget.ts';
import { Cadence, EVERY, FAST_FOR, gap, TICK } from '../core/cadence.ts';
import { antigravityQuota, type Asking, claudeAccount, claudeLimits, claudeProbe, claudeUsage, type UsageWindow } from '../drivers/account.ts';
import type { Vendor } from '../shared/model.ts';
import { type Account, canonicalReset, counting, planFailed, planMissing, plausible } from '../store/ledger.ts';
import type { Accounts } from './routing/books.ts';

const CLAUDE_LIMIT = 45_000;
const ANTIGRAVITY_LIMIT = 12_000;
const STATUS_LIMIT = 20_000;
/** Between two looks at which plan the account has, in seconds. */
const PLAN_EVERY = 15 * 60;
/** How old the CLI's word that extra usage is off may be for a probe to rely on it. Every turn and every probe renews it. */
const PROBE_FRESH = 3600;
const ORDER: readonly Vendor[] = ['claude', 'codex', 'gemini'];

const within = (span: number, limit: number): boolean => span >= 0 && span < limit;

/**
 * Whether a vendor is read at its short gap instead of every quarter of an hour: one of its turns runs, or work of its own
 * that ended lately is not in the reading yet; and a window expired or was read before the gap. Without the bound an account
 * whose readings keep failing would be read fast for good.
 */
export const readsFast = (account: Account, running: boolean, wait: number, now: number): boolean => {
  const { readings, work, folded } = account.saved;
  const newest = Math.max(Number.NEGATIVE_INFINITY, ...work.map((w) => w.finished), folded?.finished ?? Number.NEGATIVE_INFINITY);
  const held = Object.values(readings);
  const expired = held.some((r) => r.resets_at <= now);
  const recent = (expired || counting(account, now)) && now - newest >= 0 && now - newest <= FAST_FOR;
  return (running || recent) && (expired || held.some((r) => now - r.read_at >= wait));
};
/**
 * Whether a request made only to read the windows can never be charged: not billed by use, not drawing on extra usage, and
 * extra usage said to be off within the last hour and no earlier than the last probe that gave no clean reading. Nothing
 * known is no probe: it waits for a real turn to say so.
 */
export const probeIsFree = (account: Account, billing: string, now: number, unfinishedAt: number): boolean => {
  const { paid_fallback: possible, paid_fallback_at: at } = account.saved;
  return billing !== 'usageBilled' && !account.live.overageActive && possible === false && typeof at === 'number' && at >= unfinishedAt && within(now - at, PROBE_FRESH);
};

export interface QuotaWatch {
  /** Something may have changed for the accounts: reads them, as after a turn. */
  again(): void;
  start(): void;
  stop(): void;
  /** The window was shown, hidden or focused. */
  attention(visible: boolean, focused: boolean): void;
  /** Asks Claude Code which plan the account has, and its windows when nothing can be charged for them. */
  checkClaude(withWindows?: boolean): Promise<void>;
  checkCodex(): Promise<void>;
  /** What another question to Codex told of its account. One that told nothing counts for nothing. */
  codexSaid(events: readonly EngineEvent[]): void;
}
export interface WatchParts {
  readonly accounts: Accounts;
  readonly vendors: () => readonly Vendor[];
  readonly running: (vendor: Vendor) => boolean;
  /** The readings and account facts of a run, as a turn's own would be taken in. */
  readonly heard: (vendor: Vendor, events: readonly EngineEvent[]) => void;
  /** The screen hears of the account as it is now. */
  readonly changed: (vendor: Vendor) => void;
  readonly keepWindows: (vendor: Vendor, windows: ReadonlySet<string>) => void;
  readonly ticks: readonly (() => void)[];
}

export const quotaWatch = (s: Services, { accounts, vendors, running, heard, changed, keepWindows, ticks }: WatchParts): QuotaWatch => {
  const cadence = new Cadence();
  const wanted = new Set<Vendor>();
  let reading: Vendor | undefined;
  let watching = false;
  let closed = false;
  /** This Claude Code asked a model when given `/usage`: it is never used for a reading again. */
  let usageSpends = false;
  /** When Claude Code last told no window; minus infinity once it tells them again. */
  let blindAt = Number.NEGATIVE_INFINITY;
  let probeUnfinishedAt = Number.NEGATIVE_INFINITY;
  let codexFailedAt = Number.NEGATIVE_INFINITY;
  let planCheckedAt = Number.NEGATIVE_INFINITY;
  let cancel = (): void => {};

  const now = accounts.now;
  const asking = (vendor: Vendor, withinMs: number): Asking | undefined => {
    const cli = s.launcher.cli(vendor);
    return cli && { programs: s.programs, cli, cwd: s.dataDir, withinMs };
  };
  const quotas = (vendor: Vendor, windows: readonly UsageWindow[]): EngineEvent[] =>
    windows.map(([window, used, resetsAt]) => ({ type: 'quota', window, used, resetsAt: canonicalReset(accounts.account(vendor), window, resetsAt, now()) }));
  /** Readings no model was asked for are kept apart too: they prove what the account had with nothing of Faber's in it. */
  const evidence = (vendor: Vendor, events: readonly EngineEvent[]): void => {
    const { saved } = accounts.account(vendor);
    for (const event of events) {
      if (event.type !== 'quota' || !plausible(event.used, event.resetsAt) || event.resetsAt <= now()) continue;
      saved.zero_turn_readings[event.window] = { used: Math.round(event.used * 1000) / 1000, resets_at: Math.round(event.resetsAt), read_at: Math.round(now()) };
    }
    heard(vendor, events);
    accounts.save(true);
  };

  /** Every window was just read: room in all of them ends a limit nobody gave an end to. */
  const whole = (): void => {
    blindAt = Number.NEGATIVE_INFINITY;
    accounts.readingDone('claude');
    changed('claude');
  };
  const readClaude = async (): Promise<void> => {
    const ask = asking('claude', CLAUDE_LIMIT);
    if (!ask) return;
    // The server limits how often an account may ask, for up to an hour: a reading that told nothing waits for the timer.
    const free = (): boolean => probeIsFree(accounts.account('claude'), accounts.billing('claude'), now(), probeUnfinishedAt);
    const askedAt = now();
    // A tick less than the timer, or the timer's own next reading would be the one left out.
    if (within(askedAt - blindAt, EVERY - TICK) && !free()) return;
    // Half a second and no model; the usage command also reads every transcript, for some 14 seconds.
    const said = await claudeLimits({ launcher: s.launcher, clock: s.clock, ...ask });
    if (closed) return;
    if (typeof said !== 'string' && said.length > 0) {
      evidence('claude', said);
      return whole();
    }
    if (blindAt === Number.NEGATIVE_INFINITY) s.log('Claude Code told no quota window: the last reading stays');
    blindAt = askedAt;
    if (typeof said !== 'string') {
      if (usageSpends) return;
      // An older one does not know the request, and prints the percentages instead.
      const read = await claudeUsage(ask, now(), accounts.offset());
      if (closed) return;
      if (read === 'spent') return void (usageSpends = true);
      if (typeof read !== 'string') {
        evidence('claude', quotas('claude', read));
        return whole();
      }
      if (read !== 'noWindows') return;
    }
    if (!free()) return;
    // The smallest real request, whose windows are never evidence of an account at rest.
    const probed = await claudeProbe(ask);
    if (closed) return;
    if (probed.windows.length === 0) probeUnfinishedAt = now();
    if (probed.signals) heard('claude', [{ type: 'signals', signals: probed.signals }]);
    if (probed.windows.length === 0) return;
    heard('claude', quotas('claude', probed.windows));
    whole();
  };
  const codexPlan = (events: readonly EngineEvent[]): void => {
    const held = accounts.account('codex');
    if (events.length === 0) return planFailed(held);
    evidence('codex', events);
    if (held.saved.plan === null && held.live.billing !== 'usageBilled') planMissing(held);
  };
  const askCodex = async (): Promise<readonly EngineEvent[] | undefined> => {
    if (!s.launcher.cli('codex')) return undefined;
    const events = (await s.drivers.codex.readAccount?.().catch(() => [])) ?? [];
    return closed ? undefined : events;
  };
  const readCodex = async (): Promise<void> => {
    const events = await askCodex();
    if (!events) return;
    // A reading every few minutes must not make three quick failures ask the person which plan they have.
    if (events.length > 0 || !within(now() - codexFailedAt, PLAN_EVERY)) {
      codexFailedAt = now();
      codexPlan(events);
    }
    changed('codex');
  };
  const readAntigravity = async (): Promise<void> => {
    const ask = asking('gemini', ANTIGRAVITY_LIMIT);
    const windows = ask && (await antigravityQuota(ask));
    const cli = s.launcher.cli('gemini');
    // Another program took its place meanwhile, or the account signed out: the answer is not about this one.
    if (closed || !windows || cli?.command !== ask?.cli.command || accounts.account('gemini').live.planSeenAt === null) return;
    const live = windows.filter(([, , resetsAt]) => resetsAt > now());
    keepWindows('gemini', new Set(live.map(([window]) => window)));
    if (live.length === 0) return changed('gemini');
    evidence('gemini', live.map(([window, used, resetsAt]) => ({ type: 'quota', window, used, resetsAt })));
  };
  const READ: Readonly<Partial<Record<Vendor, () => Promise<void>>>> = { claude: readClaude, codex: readCodex, gemini: readAntigravity };

  /** One reading at a time, of any vendor; one asked for while it runs comes after it. */
  const read = (due: readonly Vendor[]): void => {
    if (closed) return;
    for (const vendor of due) if (vendor !== reading) wanted.add(vendor);
    if (reading !== undefined) return;
    const next = ORDER.find((vendor) => wanted.delete(vendor) && s.launcher.cli(vendor) !== undefined);
    if (next === undefined) return;
    reading = next;
    void READ[next]?.()
      .catch((e: unknown) => s.log(`the quota of ${next} was not read: ${e instanceof Error ? e.message : 'unknown'}`))
      .finally(() => {
        reading = undefined;
        read([]);
      });
  };
  const look = (): void => {
    const [at, all] = [now(), vendors()];
    const due = cadence.tickCounting(at, all, all.filter((v) => readsFast(accounts.account(v), running(v), gap(v), at)));
    const woke = due.filter(([, reason]) => reason === 'wake').map(([vendor]) => vendor);
    for (const vendor of woke) {
      // Anybody may have used the account while the PC slept: what was read before it is old.
      const { saved } = accounts.account(vendor);
      saved.outside_since = Math.round(at);
      for (const held of Object.values(saved.readings)) held.read_at = Math.min(held.read_at, at - STALE_SECS - 1);
      saved.zero_turn_readings = {};
      changed(vendor);
    }
    read(due.map(([vendor]) => vendor));
  };
  /** A wake is seen before this event can use up the pause between two readings. */
  const event = (due: () => readonly Vendor[]): void => {
    if (!watching || closed) return;
    look();
    read(due());
  };

  /** The person may have installed git, or taken it away, in another window. */
  let lookingForGit = false;
  const lookForGit = async (): Promise<void> => {
    if (lookingForGit || closed) return;
    lookingForGit = true;
    try {
      const before = s.git.missing();
      await s.git.refresh();
      if (!closed && s.git.missing() !== before) s.tell({ type: 'list' });
    } catch {
      s.log('git could not be located');
    } finally {
      lookingForGit = false;
    }
  };

  const checkClaude = async (withWindows = false): Promise<void> => {
    const ask = asking('claude', STATUS_LIMIT);
    if (!ask) return;
    const found = await claudeAccount(ask);
    if (closed) return;
    accounts.claudePlan(found);
    accounts.save(true);
    changed('claude');
    if (!withWindows || found?.billing !== 'subscription') return;
    const said = await claudeLimits({ launcher: s.launcher, clock: s.clock, ...ask });
    if (closed || typeof said === 'string' || said.length === 0) return;
    evidence('claude', said);
  };
  const beat = (): void => {
    if (closed) return;
    look();
    for (const tick of ticks) {
      try {
        tick();
      } catch (e) {
        s.log(`a look at the clock failed: ${e instanceof Error ? e.message : 'unknown'}`);
      }
    }
    if (!within(now() - planCheckedAt, PLAN_EVERY)) {
      planCheckedAt = now();
      void checkClaude().catch((e: unknown) => s.log(`the plan was not read: ${e instanceof Error ? e.message : 'unknown'}`));
    }
    cancel = s.clock.after(TICK * 1000, beat);
  };

  s.news.on('turnEnded', () => event(() => cadence.event(now(), vendors())));
  return {
    start() {
      if (watching || closed) return;
      watching = true;
      beat();
    },
    stop() {
      closed = true;
      cancel();
    },
    attention(visible, focused) {
      if (focused) void lookForGit();
      event(() => cadence.attention(now(), vendors(), visible, focused));
    },
    again: () => event(() => cadence.event(now(), vendors())),
    checkClaude,
    codexSaid(events) {
      if (closed || events.length === 0) return;
      codexPlan(events);
      changed('codex');
    },
    async checkCodex() {
      const events = await askCodex();
      if (!events) return;
      codexPlan(events);
      changed('codex');
    },
  };
};
