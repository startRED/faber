// The catalog, the person's own servers, skills and what a start gets of them. Each part is a file beside this one.
import type { Built, ModuleFactory, Services, Tools } from '../contract/ports.ts';
import type { EngineEvent, Tuning } from '../contract/driver.ts';
import type { Commands } from '../core/commands.ts';
import { tuningOf } from '../core/model.ts';
import type { OpenHit } from '../shared/host.ts';
import type { Vendor } from '../shared/model.ts';
import { type CatalogKit, mcpServers, NO_CATALOG } from './mcp_servers.ts';
import { catalogKit, type ComputerUse } from './kits.ts';
import { mcpApps } from './mcp_apps.ts';
import { ownServers } from './own_servers.ts';
import { projectSettings } from './project_settings.ts';
import { type LessonSkills, projectSkills } from './project_skills.ts';
import { decisionLog } from './approvals/decision_log.ts';
import { faberCall } from './faber_tool.ts';
import { limitsAndOffers, type Shop, toolbox } from './toolbox.ts';
import { catalogCommands, toolLists } from './tools/commands.ts';
import { setup, type SetupParts } from './tools/setup.ts';
import { type OwnShop, ownShop } from './tools/shop.ts';
import { openSearch } from '../projects/open_search.ts';
import { resources } from '../projects/tools/catalog.ts';
import { english } from '../projects/toolbox.ts';
import { patientReader } from '../projects/tool_inventory.ts';

/** What other lanes bring. Without the shop there is no catalog: its commands and the agent's `Catalog` say they are not there. */
export interface ToolsParts {
  readonly shop?: (s: Services) => Shop | OwnShop;
  // contract-request: lane waits gives the computer's control.
  readonly computer?: ComputerUse;
  // contract-request: `src/host/agent_commands.ts` of lane channel.
  /** Faber's own commands as an agent may find and run them. */
  readonly commands?: Commands;
  /** The guide that installs the CLIs and opens their sign-in. */
  readonly setup?: SetupParts;
  /** For a test of what a start gets: a catalog with no store behind it. */
  readonly catalog?: (s: Services) => CatalogKit;
  /** What a skill is written from. */
  readonly lessons?: LessonSkills;
}

/** contract-request: these belong in the port. Until then a caller narrows `services.tools` to this. */
export interface ToolsPlus extends Tools {
  /** A call carried an MCP App. `turns` sends every such event here, also after its reply ended. */
  app(conversation: string, event: Extract<EngineEvent, { type: 'app' }>): void;
  /** An app of the conversation asks its session something: `turns.busy` counts it, so that the session stays. */
  working(conversation: string): boolean;
}

export function buildTools(s: Services, { shop: opened, computer, commands, setup: guide, catalog: stocked, lessons }: ToolsParts = {}): Omit<Built<'tools'>, 'port'> & { readonly port: ToolsPlus } {
  const settings = projectSettings(s);
  const skills = projectSkills(s, lessons);
  const shop = opened?.(s);
  const catalog = shop ? catalogKit(s, shop.kits, computer && { computer }) : (stocked?.(s) ?? NO_CATALOG);
  const servers = mcpServers(s, { settings, skills, catalog });
  const identityOf = (id: string): string | undefined => {
    const among = (ids: readonly string[]): string | undefined => shop?.kits.serverIdentity(ids, { area: 'project', permissions: 'dontAsk', disabled: [] });
    const key = among([id]);
    return key === among([]) ? undefined : key;
  };
  const drawn = mcpApps(s, identityOf);
  const reader = patientReader(s.clock);
  let words: ReadonlyMap<string, string> = new Map();
  const directories = openSearch({ net: s.net, clock: s.clock, checked: () => ({ items: shop?.kits.store.resources ?? resources(), nameOf: (id) => words.get(`catalog.name.${id}`) }) });
  const search = async (query: string): Promise<OpenHit[]> => {
    words = await english();
    return directories.search(query);
  };
  // contract-request: `settings_change.ts` writes in the same file under a lock of its own.
  const log = decisionLog(s.dataDir);
  const box = shop && toolbox(s, { ...shop, ...(computer ? { computer } : {}), log, reader, search, outside: servers.outside });

  /** The person's settings and, in a project, whether this folder's own settings for that CLI load and what is held there. */
  const tuning = async (conversation: string, vendor: Vendor, folder: string): Promise<Tuning> => {
    const { area, projectId } = s.conversations.get(conversation) ?? {};
    const bench = {
      ...(s.switches.off('persona') ? { benchPersonaOff: true } : {}),
      ...(s.switches.off('review') ? { benchReviewOff: true } : {}),
      ...(s.switches.off('creative-judge') ? { benchCreativeOff: true } : {}),
      ...(s.switches.off('checks') ? { benchChecksOff: true } : {}),
    };
    const own = { ...tuningOf(s.store.settings.now()), ...bench };
    if (area !== 'project') return own;
    const loads = await settings.loads(projectId, folder, vendor);
    if (projectId === undefined) return { ...own, projectSettings: loads };
    return { ...own, projectSettings: loads, protected: await s.projects.neverTouch(projectId, folder), publishApproval: s.projects.asksToPublish(projectId) };
  };
  return {
    port: { delivery: servers.delivery, tuning, servers: servers.servers, busy: () => box?.busy() ?? false, working: drawn.working, app: (conversation, event) => void drawn.keep(conversation, event).catch(() => s.log('an app could not be kept with its step')) },
    handlers: { ...toolLists(s, shop, reader, search), ...(shop ? catalogCommands(s, shop, log, computer) : {}), ...(guide ? setup(s, guide) : {}), ...settings.handlers, ...skills.handlers, ...servers.handlers, ...drawn.handlers, ...ownServers(s), ...(catalog.toolsInUse ? { tools_in_use: ({ id }) => catalog.toolsInUse!(id) } : {}) },
    ...(commands ? { calls: { faberCall: faberCall(s, commands) } } : {}),
    tools: { ...limitsAndOffers(s), ...box?.tools },
    // Its files are checked outside the start: a catalog that is not ready yet never holds up a session.
    async start() {
      if (shop && 'open' in shop) void shop.open().catch(() => s.log('the catalog could not be prepared'));
    },
    async stop() {
      shop?.kits.close();
    },
  };
}

export const tools: ModuleFactory<'tools'> = (s) => buildTools(s, { shop: ownShop });
