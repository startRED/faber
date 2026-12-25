// Stand-ins for the modules that are not ported yet, so a turn can run from end to end. They exist only in tests: the
// program itself refuses what it cannot decide (`error.host.notPorted`).
import type { ModuleFactory, PortName, Services } from '../../../../src/contract/ports.ts';
import type { ToolDelivery } from '../../../../src/contract/driver.ts';
import { shownSettings, tuningOf, VENDOR_ORDER } from '../../../../src/core/model.ts';
import { pickModel } from '../../../../src/core/router.ts';
import { PROFILES } from '../../../../src/core/route.ts';
import type { Engine } from '../../../../src/engine/build.ts';
import type { AllHandlers } from '../../../../src/contract/handlers.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import type { VendorUsage } from '../../../../src/shared/model.ts';
import look from './look.json' with { type: 'json' };

const NO_TOOLS: ToolDelivery = {
  manifestStacks: [], catalogReady: true, servers: [], disabledServers: [], own: { servers: [], folder: '' }, guide: { kind: 'off' }, agentOverrides: [], ownConfig: true, release: () => {},
};
const vendorsOf = (s: Services) => VENDOR_ORDER.filter((vendor) => vendor !== 'local' && s.launcher.cli(vendor) !== undefined);
const usageOf = (s: Services): VendorUsage[] =>
  vendorsOf(s).map((vendor) => ({ vendor, state: 'unknown', windows: [], plan: null, askForPlan: false, billedPerUse: false, billingUnknown: true, counting: false, foreignUse: false, learning: true, outsideShare: null, overageOn: false, ownSpendUsd: 0, paidPossible: true, relearning: false, spendDays: [], unmetered: 0 }));

type Replaced = { readonly [N in PortName]?: ModuleFactory<N> };
export const standIns: Replaced = {
  approvals: (s) => ({
    port: {
      mode: () => s.store.settings.now().permissions ?? 'dontAsk',
      granted: () => false,
      asked: async () => {
        throw new Fail('error.host.notPorted', 'cards');
      },
      withdrawn: () => {},
      parked: () => {},
      turnOver: () => {},
      whyAsk: () => null,
    },
  }),
  waits: () => ({ port: { read: () => null, goOn: () => {}, halt: () => {}, off: () => {}, waitForCommand: () => {}, waitingCommand: () => null, carryOn: () => false, wait: () => {}, whyNoRoom: () => null } }),
  routing: (s) => ({
    port: {
      route: async () => null,
      fallback(choice) {
        const pick = pickModel(choice, vendorsOf(s), null);
        if (!pick) throw new Fail('error.notConnected');
        return pick;
      },
      given: () => {},
      pickFor: () => null,
      whyNot: () => null,
      snap: () => ({}) as never,
      usage: () => usageOf(s),
      vendors: () => vendorsOf(s),
      codexModels: () => [],
      quota(vendor, { window, used, resetsAt }) {
        s.tell({ type: 'quota', vendor, window, used, resetsAt });
        s.tell({ type: 'usage', vendors: usageOf(s) });
      },
      signals: () => {},
      limited: () => {},
      recover: async () => false,
      spent: () => s.tell({ type: 'usage', vendors: usageOf(s) }),
    },
  }),
  helpers: () => ({ port: { running: () => [], stop: () => {}, settle: () => {}, stopLooser: () => {}, start: () => {} } }),
  plans: (s) => ({
    port: {
      shown: () => null,
      economy: () => false,
      spend: (id, usd) => void s.conversations.edit(id, 'plans', (c) => void (c.spentUsd = (c.spentUsd ?? 0) + (usd ?? 0))),
      moved: () => {},
      holds: () => false,
      followUps: () => [],
      whyNotConcluded: () => null,
    },
  }),
  checks: () => ({ port: { running: () => false, stop: () => {}, holdsEnd: () => false, picture: () => {} } }),
  changes: () => ({ port: { capture: async () => {}, seal: () => {}, blocked: () => false, writers: () => {}, writing: () => false, notice: () => null } }),
  tools: (s) => ({ port: { delivery: async () => NO_TOOLS, tuning: async () => tuningOf(s.store.settings.now()), servers: () => {}, busy: () => false } }),
};

/** The commands of modules that nothing calls, which `replaced` cannot reach. */
export const standInHandlers = ({ services: s }: Engine): AllHandlers => ({
  state: () =>
    ({
      background: { items: [], revision: 0 },
      conversations: s.conversations.listed(),
      groups: [],
      look,
      models: [],
      profiles: PROFILES,
      projects: [],
      quotas: [],
      running: s.turns.running(),
      settings: shownSettings(s.store.settings.now()),
      storageChoice: { ask: false, custom: false, folder: s.dataDir, locked: true, notice: null },
      usage: usageOf(s),
      vendors: vendorsOf(s),
      version: s.version,
    }) as never,
});
