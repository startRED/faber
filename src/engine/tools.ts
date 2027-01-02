// The catalog, the person's own servers, skills and what a start gets of them. Each part is a file beside this one.
import type { Built, ModuleFactory, Services, Tools } from '../contract/ports.ts';
import type { Tuning } from '../contract/driver.ts';
import type { Commands } from '../core/commands.ts';
import { tuningOf } from '../core/model.ts';
import type { OpenHit } from '../shared/host.ts';
import type { Vendor } from '../shared/model.ts';
import { type Computer, computerUse } from './computer.ts';
import { type CatalogKit, mcpServers, NO_CATALOG } from './mcp_servers.ts';
import { catalogKit, type ComputerUse } from './kits.ts';
import { mcpApps } from './mcp_apps.ts';
import { openedServers } from './opened_servers.ts';
import { ownServers } from './own_servers.ts';
import { projectSettings } from './project_settings.ts';
import { type LessonSkills, projectSkills } from './project_skills.ts';
import { decisionLog } from './approvals/decision_log.ts';
import { faberCall } from './faber_tool.ts';
import { limitsAndOffers, type Shop, toolbox } from './toolbox.ts';
import { catalogCommands, toolLists } from './tools/commands.ts';
import { outsideDesk } from './tools/outside.ts';
import { ownSetup } from './tools/own_setup.ts';
import { setup, type SetupParts } from './tools/setup.ts';
import { toolsUsedIn } from './tools/used.ts';
import { type OwnShop, ownRuntime, ownShop } from './tools/shop.ts';
import { openSearch } from '../projects/open_search.ts';
import type { Outside } from '../projects/outside_tools.ts';
import { resources } from '../projects/tools/catalog.ts';
import { COMPUTER } from '../projects/tools/kits.ts';
import { english, SERVER_TOOL } from '../projects/toolbox.ts';
import { patientReader } from '../projects/tool_inventory.ts';

/** What other lanes bring. Without the shop there is no catalog: its commands and the agent's `Catalog` say they are not there. */
export interface ToolsParts {
  readonly shop?: (s: Services) => Shop | OwnShop;
  /** For a test: another control of the computer than the shop's own. */
  readonly computer?: ComputerUse;
  /** The process that owns Faber's windows. Not known, the computer is operated by nobody. */
  readonly windowsPid?: number | undefined;
  /** Faber's own commands as an agent may find and run them. */
  readonly commands?: Commands;
  /** The guide that installs the CLIs and opens their sign-in. */
  readonly setup?: SetupParts;
  /** For a test: what is installed in the CLIs, in place of this computer's. */
  readonly outside?: () => Promise<Outside[]>;
  /** For a test: the web as the tool servers' client reaches it. */
  readonly fetch?: typeof fetch;
  /** For a test of what a start gets: a catalog with no store behind it. */
  readonly catalog?: (s: Services) => CatalogKit;
  /** What a skill is written from. */
  readonly lessons?: LessonSkills;
}

/** The one that turns can tell of, and not only what a test hands to a start. */
const isWhole = (computer: ComputerUse | undefined): computer is Computer => computer !== undefined && 'turn' in computer;

export function buildTools(s: Services, { shop: opened, computer: given, windowsPid, commands, setup: guide, catalog: stocked, lessons, outside: installed, fetch: reach }: ToolsParts = {}): Built<'tools'> {
  const settings = projectSettings(s);
  const skills = projectSkills(s, lessons);
  const shop = opened?.(s);
  const computer = given ?? (shop && computerUse(s, { on: () => shop.kits.on(COMPUTER), windowsPid }));
  const catalog = shop ? catalogKit(s, shop.kits, computer && { computer }) : (stocked?.(s) ?? NO_CATALOG);
  const gateway = openedServers(s, catalog, reach);
  const servers = mcpServers(s, { settings, skills, catalog, opened: gateway });
  const identityOf = (id: string): string | undefined => {
    const among = (ids: readonly string[]): string | undefined => shop?.kits.serverIdentity(ids, { area: 'project', permissions: 'dontAsk', disabled: [] });
    const key = among([id]);
    return key === among([]) ? undefined : key;
  };
  const drawn = mcpApps(s, identityOf);
  const reader = patientReader(s.clock);
  let words: ReadonlyMap<string, string> = new Map();
  const directories = openSearch({ net: s.net, clock: s.clock, checked: () => ({ items: (shop?.own?.base ?? shop?.kits.store)?.resources ?? resources(), nameOf: (id) => words.get(`catalog.name.${id}`) }) });
  const search = async (query: string): Promise<OpenHit[]> => {
    words = await english();
    return directories.search(query);
  };
  // `settings_change.ts` writes in the same file under a lock of its own.
  const log = decisionLog(s.dataDir);
  const own = ownServers(s, { shop, propose: gateway.propose });
  const shelf = shop ? catalogCommands(s, shop, log, computer) : undefined;
  const away = outsideDesk(s, shop, { ...own, ...shelf }, installed);
  const box = shop && toolbox(s, { ...shop, ...(computer ? { computer } : {}), log, reader, search, outside: servers.outside, away });

  /** The person's settings and, in a project, whether this folder's own settings for that CLI load and what is held there. */
  const tuning = async (conversation: string, vendor: Vendor, folder: string, deadline?: number): Promise<Tuning> => {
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
    return { ...own, projectSettings: loads, protected: await s.projects.neverTouch(projectId, folder, deadline), publishApproval: s.projects.asksToPublish(projectId) };
  };
  const port: Tools = {
    windowless: windowsPid === undefined,
    ...(isWhole(computer) ? { computer } : {}),
    ...(shop && 'open' in shop ? { runtime: ownRuntime(shop) } : {}),
    ...(shop && { installed: async () => [...(await shop.kits.installed()).keys()] }),
    delivery: servers.delivery,
    standing: servers.standing,
    own: servers.own,
    tuning,
    servers: servers.servers,
    busy: () => box?.busy() ?? false,
    working: drawn.working,
    app: (conversation, event) => void drawn.keep(conversation, event).catch(() => s.log('an app could not be kept with its step')),
  };
  return {
    port,
    handlers: { tools_used: toolsUsedIn(s), ...toolLists(s, shop, reader, search), ...shelf, ...(guide ? setup(s, guide) : {}), ...settings.handlers, ...skills.handlers, ...servers.handlers, ...drawn.handlers, ...own, ...away.handlers, ...(catalog.toolsInUse ? {
      catalog_activity: ({ id }) => catalog.toolsInUse!(id),
      tools_in_use: async ({ id }) => (await catalog.toolsInUse!(id)).map(([key, job]) => [key, job] as [string, string]),
    } : {}) },
    ...(commands ? { calls: { faberCall: faberCall(s, commands) } } : {}),
    tools: { ...limitsAndOffers(s), [SERVER_TOOL]: gateway.answer, ...box?.tools },
    // Its files are checked outside the start: a catalog that is not ready yet never holds up a session.
    async start() {
      if (shop && 'open' in shop) void shop.open().catch(() => s.log('the catalog could not be prepared'));
    },
    async stop() {
      gateway.close();
      shop?.kits.close();
    },
  };
}

/** The tools of the running app, with all their parts in one place: the store on this computer, and what the host brings. */
export const appTools = (parts: Pick<ToolsParts, 'windowsPid' | 'commands' | 'setup'> = {}): ModuleFactory<'tools'> => (s) => buildTools(s, { shop: ownShop, setup: ownSetup(s), ...parts });
export const tools = appTools();
