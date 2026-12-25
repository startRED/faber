// The desk with the real routing over accounts the test sets: for turns whose account runs out while they work.
import type { SideQuestion } from '../../../../src/contract/ports.ts';
import { routingWith, type RoutingPlus } from '../../../../src/engine/routing.ts';
import type { Conversation, Vendor } from '../../../../src/shared/model.ts';
import { newLedger } from '../../../../src/store/ledger.ts';
import { type Desk, type DeskOptions, openDesk, settled } from './desk.ts';
import { CODEX, NOW } from './routing_desk.ts';

export interface QuotaDesk extends Desk {
  readonly routing: RoutingPlus;
  /** What was asked on the side; nobody answers. */
  readonly asked: SideQuestion[];
  /** The person's own message, on the model they picked or in Auto. */
  readonly send: (id: string, text: string, vendor: Vendor | 'auto') => Promise<void>;
  readonly chat: (more?: Partial<Conversation>) => string;
  /** The account has no room until then. */
  readonly out: (vendor: Vendor, at: number) => void;
  /** What each session was sent, in order. */
  readonly texts: () => string[];
}
const nothing = { code: 1, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false };
const MODELS: Partial<Record<Vendor, string>> = { claude: 'claude-sonnet-5-6', codex: CODEX[0]?.id ?? '' };

/** `accounts` are the ones with a plan and room. Without `installed` they are the CLIs of the PC too. */
export const quotaDesk = async (folder: string, accounts: readonly Vendor[] = ['claude', 'codex'], more: Partial<DeskOptions> = {}): Promise<QuotaDesk> => {
  const kept = <T>(first: T) => {
    let now = first;
    return { now: () => now, forSpending: async () => now, change: async (change: (now: T) => T) => (now = change(now)) };
  };
  const asked: SideQuestion[] = [];
  const d = await openDesk({
    folder, start: NOW * 1000, ...more,
    world: {
      launcher: { cli: (vendor: Vendor) => (accounts.includes(vendor) ? { command: 'none', prefix: [] } : undefined), refresh: async () => {} },
      programs: { run: async () => nothing }, drivers: { codex: { models: async () => CODEX } }, ...more.world,
    } as never,
    replaced: {
      routing: (s) => {
        Object.assign(s.store, { ledger: kept(newLedger()), learned: kept({ kinds: {} }), localModels: kept({ models: [] }) });
        return routingWith({ env: () => [], offset: () => 0 })(s);
      },
      ...more.replaced,
    },
  });
  Object.assign(d.s.sessions, { ask: async (question: SideQuestion) => (asked.push(question), null) });
  await settled();
  const routing = d.s.routing as RoutingPlus;
  for (const vendor of accounts) routing.signals(vendor, { billing: 'subscription', paidFallback: false, plan: 'max' });
  return {
    ...d, routing, asked,
    async send(id, text, vendor) {
      const area = d.s.conversations.get(id)?.area ?? 'chat';
      await d.s.turns.send({ conversationId: id, area, text, images: [], files: [], choice: { vendor, ...(vendor === 'auto' ? {} : { model: MODELS[vendor] ?? null }) } } as never);
      await settled();
    },
    chat: (extra = {}) => d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' }, ...extra }).id,
    out(vendor, at) {
      routing.quota(vendor, { window: 'five_hour', used: 1, resetsAt: at });
      routing.signals(vendor, { reach: { out: at } });
    },
    texts: () => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : [])),
  };
};
