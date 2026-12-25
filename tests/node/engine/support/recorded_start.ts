// An agent started by the real sessions, over drivers that only write down what they are opened with.
import { type EngineEvent, sessionFrom, type SessionOpen } from '../../../../src/contract/driver.ts';
import type { Services } from '../../../../src/contract/ports.ts';
import { snap } from '../../../../src/core/budget.ts';
import { PROFILES } from '../../../../src/core/route.ts';
import { sessions } from '../../../../src/engine/sessions.ts';
import type { Conversation, Vendor } from '../../../../src/shared/model.ts';
import { NOTHING } from '../../drivers/open_support.ts';
import { temporaryFolder } from '../../temp.ts';
import { type DeskOptions, openDesk } from './desk.ts';
import { standIns } from './modules.ts';

const MODELS = { claude: 'claude-opus-5-6', codex: 'gpt-6.1-sol', local: 'mine', gemini: null } as const;
interface Around {
  /** Before anything starts, publishing in its project waits for the person. */
  readonly publish?: boolean;
  /** The accounts bill each use. */
  readonly billed?: boolean;
  readonly area?: Conversation['area'];
  readonly record?: Partial<Conversation>;
  readonly replaced?: DeskOptions['replaced'];
  readonly settings?: DeskOptions['settings'];
}
export const recordedStart = async (vendor: Vendor, { publish, billed, area = 'project', record = {}, replaced = {}, settings }: Around = {}) => {
  const opened: SessionOpen[] = [];
  const driver = { vendor, probe: async () => {}, runs: (mode: unknown) => mode, canFork: () => false, close: async () => {}, open: (start: SessionOpen) => (opened.push(start), sessionFrom(() => {})) };
  const d = await openDesk({
    folder: temporaryFolder('recorded-start'), vendor, ...(settings ? { settings } : {}),
    world: { drivers: { claude: driver, codex: driver, local: driver }, launcher: { cli: () => ({ command: 'c', prefix: [] }), refresh: async () => {} } } as unknown as Partial<Services>,
    replaced: {
      sessions,
      local: () => ({ port: { serve: async () => null, untilLoaded: (session: unknown) => session, whyMissing: () => null } as never }),
      tools: () => ({ port: { busy: () => false, servers: () => {}, tuning: async () => ({}), standing: async () => ({ all: '' }), own: async () => undefined, delivery: async () => ({ ...NOTHING, release: () => {} }) } as never }),
      routing: (s) => {
        const pick = { vendor, model: MODELS[vendor], effort: 'high' as const, reason: 'reason.chosen', pace: null };
        return { port: { ...standIns.routing!(s).port, vendors: () => ['claude', 'codex', 'local'], fallback: () => pick, whyNot: () => null, snap: () => snap({ billing: billed ? 'usageBilled' : 'subscription' }), codexModels: () => PROFILES.filter((p) => p.vendor === 'codex').map((p) => ({ id: p.model, isDefault: false })) } } as never;
      },
      ...replaced,
    },
  });
  if (publish) await d.s.projects.edit('p', (p) => ({ ...p, limits: { requirePublishApproval: true } }));
  const { id } = await d.working(area, record);
  return { d, id, opened, says: (event: EngineEvent): void => opened[0]?.sink(event), tool: (call: string) => d.lastOf(id).tools?.find((one) => one.id === call) };
};
