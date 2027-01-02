// What a start gets of tools and written context, and the project's list of MCP servers. The delivery is put together away from
// the conversation's record, from the files as they are now: what is off, unapproved, changed since its approval or from a
// project nobody trusted is left out here, before a driver sees it.
import { join } from 'node:path';
import type { Guide as GuideAt, Permissions, Reported, ServerLaunch, ToolDelivery } from '../contract/driver.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services, Tools } from '../contract/ports.ts';
import { VENDOR_ORDER } from '../core/model.ts';
import { FOLDER, fullName, isTheirs } from '../core/own_servers.ts';
import { type Guide, note, plugin, resolveLanguage, systemLanguages } from '../projects/guide.ts';
import { projectNames, rows, serverFiles } from '../projects/mcp_servers.ts';
import { identity as ownIdentity, joined, opening, session as ownSession } from '../projects/own_launch.ts';
import { claudeFolder, personSetup } from '../projects/person_setup.ts';
import { file as instructionsFile, personText, text as projectText, textForCodex, together } from '../projects/project_instructions.ts';
import { foundBy, home, loads } from '../projects/project_settings.ts';
import { session as skillSession, skipAll, standing as skillStanding } from '../projects/project_skills.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { SkillMode } from '../shared/host.ts';
import type { Area, Vendor } from '../shared/model.ts';
import type { McpServerList } from '../shared/projects.ts';
import { cardOnThisPc } from '../store/project_rules.ts';
import type { Offer } from '../projects/server_index.ts';
import { projectStacks } from '../projects/tools/kits/selection.ts';
import type { OpenedServers } from './opened_servers.ts';
import { narrowDelegatedSkills, sessionIdentity, type StartedWith } from './kits.ts';
import type { ProjectSettings } from './project_settings.ts';
import { projectOf } from './project_settings.ts';
import type { ProjectSkills } from './project_skills.ts';
import { takesPlugins } from './tools/plugins.ts';

const STATUS_WITHIN = 5_000;
export type Start = Parameters<Tools['delivery']>[0];

/** What a start is, as far as the catalog's checked copy goes. */
export interface KitAsked {
  readonly vendor: Vendor;
  readonly area: Area;
  readonly permissions: Permissions;
  readonly folder: string;
  readonly request: string;
  readonly disabled: readonly string[];
  /** The stacks of the project's own files. */
  readonly stacks: readonly string[];
  readonly conversation: string;
  /** The CLI takes no plugin folder: what the plugin carried reaches it as text. */
  readonly asText?: boolean;
  /** A helper's work and the only skills it may have, instead of the conversation's own. */
  readonly job?: string;
  readonly skills?: readonly string[];
  /** Servers the conversation that asked for this helper has open. */
  readonly opened?: readonly string[];
}
/** The servers of the thread this start goes on with, for the CLI that keeps them. */
export interface SavedServers {
  /** Their key by what is installed and switched on now. */
  readonly now: string;
  /** The ids to save for the thread: the ones of its earlier turns stay while its servers are the same. */
  merge(ids: readonly string[], identity: string | undefined): readonly string[];
}
export interface KitPart extends Pick<ToolDelivery, 'catalogReady' | 'root' | 'plugin' | 'skills' | 'skillIds' | 'servers' | 'skillInstructions' | 'agentOverrides' | 'release'> {
  /** What the session is started with, for `sessionIdentity`. */
  readonly kit?: StartedWith & { readonly ids: readonly string[]; readonly saved?: SavedServers };
  /** Puts on the reply which tools this start chose; only for the conversation's own session. */
  report?(reply: string): Promise<void>;
}
/** The installed catalog as a start and the list of servers read it (`engine/kits.ts`). */
export interface CatalogKit {
  /** Verified against its pins at this very start. */
  kit(asked: KitAsked): Promise<KitPart>;
  /** What is installed and switched on, as one word. */
  standing(): Promise<string>;
  /** Another number once a switch or an install changed it, without waiting. */
  version(): number;
  /** The names its installed servers are listed under. */
  installed(): Promise<ReadonlySet<string>>;
  /** Every server of the catalog, installed or not. */
  serves(name: string): boolean;
  /** Its names that this CLI never gets, whatever the project says. */
  withheld(vendor: Vendor): Promise<readonly string[]>;
  /** Its servers the AI may open in this conversation; `always` when its own program has one from the start. */
  openable?(conversation: string): Promise<(Offer & { readonly id: string; readonly key: string; readonly always: boolean })[]>;
  /** How to start one of them, from a checked copy held until `release`. */
  launch?(id: string, conversation: string): Promise<{ readonly launch: ServerLaunch; release(): void } | undefined>;
  /** How the AI uses each of the person's own servers, by its name. */
  ownMode?(project: string | undefined): Promise<(name: string) => SkillMode>;
  /** Catalog ID, job group and whether the conversation has a successful call or read. */
  toolsInUse?(conversation: string): Promise<[string, string, boolean][]>;
}
/** No catalog on this computer: nothing of it is offered, and nothing pretends to be. */
export const NO_CATALOG: CatalogKit = {
  kit: async () => ({ catalogReady: false, servers: [], agentOverrides: [], release: () => {} }),
  standing: async () => '',
  version: () => 0,
  installed: async () => new Set(),
  serves: () => false,
  withheld: async () => [],
};

const NOTHING = { manifestStacks: [], servers: [], disabledServers: [], guide: { kind: 'off' }, agentOverrides: [], ownConfig: false } as const satisfies Partial<ToolDelivery>;
/** Claude Code's program also runs the model on this PC. */
const byClaude = (vendor: Vendor): boolean => vendor === 'claude' || vendor === 'local';

interface Reading {
  readonly sid: number;
  readonly conversation: string;
  /** What Faber handed to the session. */
  readonly added: ReadonlySet<string>;
  readonly folder: string;
  servers: readonly Reported[];
  readAt?: number;
}

/** A helper has its job, and no more skills than the conversation that asked for it. */
const helperPart = (given: readonly string[] | undefined, { job, skills }: Start): Pick<KitAsked, 'job' | 'skills'> => {
  const only = narrowDelegatedSkills(given ?? [], skills);
  return { ...(job === undefined ? {} : { job }), ...(only === undefined ? {} : { skills: only }) };
};

export interface McpServers extends Pick<Tools, 'delivery' | 'servers' | 'standing' | 'own'> {
  readonly handlers: Pick<HandlersOf<'tools'>, 'mcp_servers' | 'set_mcp_server'>;
  /** The servers this CLI listed at its latest start in this very folder that Faber did not give it. */
  outside(project: string, vendor: Vendor, folder: string): readonly string[];
}

export function mcpServers(s: Services, { settings, skills, catalog, opened }: { settings: ProjectSettings; skills: ProjectSkills; catalog: CatalogKit; opened: OpenedServers }): McpServers {
  /** The latest start of each project with each CLI. */
  const readings = new Map<string, Reading>();
  const started = new Map<string, { readonly key: string; readonly added: ReadonlySet<string>; readonly folder: string }>();
  const keyOf = (project: string, vendor: Vendor): string => `${vendor} ${project}`;
  s.news.on('sessionStarted', ({ conversation, sid }) => {
    const start = started.get(conversation);
    if (!start) return;
    started.delete(conversation);
    readings.set(start.key, { sid, conversation, added: start.added, folder: start.folder, servers: [] });
  });
  s.news.on('gone', ({ conversation }) => started.delete(conversation));
  s.news.on('projects', ({ project, removed }) => {
    if (project !== undefined && removed) for (const vendor of VENDOR_ORDER) readings.delete(keyOf(project, vendor));
  });

  const disabledWith = (project: string | undefined, withheld: readonly string[], left: readonly string[] = []): string[] => {
    const switched = (project === undefined ? undefined : s.projects.get(project)?.disabledMcpServers) ?? [];
    return [...new Set([...switched, ...withheld, ...left])].sort(byteOrder);
  };

  /** How Faber's own guide reaches a session: never a request of Faber itself, and never a model on this PC, which gets its few
   * lines from the persona alone. Every session can read a file, so the words go only where the folder cannot be written. */
  const guideFor = async ({ vendor, permissions }: Start, area: Area): Promise<Guide> => {
    const plugins = vendor === 'claude' && takesPlugins(s, vendor);
    if (permissions === 'isolated' || vendor === 'local' || s.switches.off('guide')) return { kind: 'off' };
    const language = resolveLanguage(s.store.settings.now().language, systemLanguages());
    const dir = await plugin(s.dataDir, language);
    if (dir === undefined) return { kind: 'text', language };
    return { kind: plugins && area === 'project' ? 'plugin' : 'index', dir, language };
  };
  const guidePart = async (guide: Guide): Promise<Pick<ToolDelivery, 'guide' | 'guideNote'>> => {
    const words = await note(guide);
    const at: GuideAt = 'dir' in guide ? { kind: guide.kind, dir: guide.dir } : { kind: guide.kind };
    return { guide: at, ...(words === undefined ? {} : { guideNote: words }) };
  };

  /** The project's own skills this session may get, with the record of what Faber wrote or the person turned on. A project
   * Faber does not know has no record: everything in its folder is told off. */
  const skillsPart = async ({ vendor, permissions, folder }: Start, project: string | undefined): Promise<Pick<ToolDelivery, 'projectSkills'>> => {
    // Only the tool that does not read the folder itself gets copies; one that loads the project's own ones needs none twice.
    const native = vendor === 'claude' && permissions !== 'isolated' && (await settings.loads(project, folder, vendor));
    const projectSkills = await skillSession(folder, await skills.kept(project), byClaude(vendor) ? s.dataDir : undefined, native);
    // A tool that reads the folder by itself is not started where Faber could not tell it everything to skip.
    if (!byClaude(vendor) && projectSkills.uncovered) throw new Fail('error.skills.uncovered');
    return { projectSkills };
  };
  /** Claude Code with the person's own setup left out (R652): what they wrote and set there comes from Faber, where it reached
   * before; the project's instructions too, unless the CLI reads the folder itself. */
  const claudePart = async ({ permissions, folder }: Start, area: Area, project: string | undefined): Promise<Pick<ToolDelivery, 'projectInstructions' | 'person' | 'projectServers'>> => {
    const theirs = home();
    const setup = claudeFolder(theirs);
    const open = area === 'project' && permissions !== 'isolated';
    const native = open && (await settings.loads(project, folder, 'claude'));
    const mine = setup !== undefined && theirs !== undefined && (open || permissions === 'dontAsk') ? await personText(setup, theirs) : undefined;
    const projectInstructions = await together([mine, area === 'project' && !native ? await projectText(folder, theirs) : undefined], s.dataDir);
    return {
      person: await personSetup(setup),
      ...(native ? { projectServers: await serverFiles(folder) } : {}),
      ...(projectInstructions === undefined ? {} : { projectInstructions }),
    };
  };
  /** The project's written instructions, for the tool that did not get the folder's own settings; and for one that takes no list
   * of sources, whether it may load what the folder brings. */
  const sourcesPart = async (start: Start, project: string | undefined): Promise<Pick<ToolDelivery, 'projectInstructions' | 'codexInstructions' | 'ownConfig' | 'person' | 'projectServers'>> => {
    const { vendor, permissions, folder } = start;
    const person = home();
    if (vendor === 'claude') return { ownConfig: false, ...(await claudePart(start, 'project', project)) };
    if (vendor === 'local') {
      const projectInstructions = await instructionsFile(folder, person, s.dataDir);
      return { ownConfig: false, ...(projectInstructions === undefined ? {} : { projectInstructions }) };
    }
    const found = await foundBy(vendor, folder, person);
    const ownConfig = found.size === 0 || (permissions !== 'isolated' && loads(found, await settings.trusted(project), vendor));
    const codexInstructions = vendor === 'codex' && !ownConfig ? await textForCodex(folder, person) : undefined;
    return { ownConfig, ...(codexInstructions === undefined ? {} : { codexInstructions }) };
  };
  /** The start card is the lead's alone. */
  const cardPart = async ({ conversation, vendor, helper }: Start): Promise<Pick<ToolDelivery, 'startCard' | 'manifestStacks'>> => {
    const { text, stacks } = await s.projects.startCard(conversation);
    const wanted = text !== undefined && !['is', 'reviewer'].includes(helper) && !s.switches.off('start-card');
    return { manifestStacks: stacks, ...(wanted ? { startCard: vendor === 'local' ? cardOnThisPc(text) : text } : {}) };
  };

  /** A question on the side needs no tool; Codex would read every skill of the folder, so all are told off, by listing alone. */
  const aside = async ({ vendor, folder }: Start, area: Area, own: ToolDelivery['own']): Promise<ToolDelivery> => {
    const projectSkills = vendor === 'codex' && area === 'project' ? await skipAll(folder) : undefined;
    if (projectSkills?.uncovered) throw new Fail('error.skills.uncovered');
    return { ...NOTHING, catalogReady: false, own, release: () => {}, ...(projectSkills ? { projectSkills } : {}) };
  };

  const standing: Tools['standing'] = async ({ conversation, vendor, permissions, folder }) => {
    const { area = 'chat', projectId } = s.conversations.get(conversation) ?? {};
    const project = area === 'project';
    // The project's files first: it alone decides how long they take, and the person may switch anything meanwhile.
    const files = project ? [[...(await foundBy(vendor, folder, home()))], await skillStanding(folder, await skills.kept(projectId))] : [];
    for (;;) {
      const version = catalog.version();
      const [catalogNow, withheld, left] = [await catalog.standing(), await catalog.withheld(vendor), await opened.waiting(conversation)];
      // What the person said of those files, read after them. One small record each: nothing below waits for more.
      const said = project ? [await settings.trusted(projectId), await skills.kept(projectId)] : [];
      if (version !== catalog.version()) continue;
      // Last, with nothing to wait for after it.
      const disabled = disabledWith(projectId, withheld, left);
      const own = ownIdentity(s.store.ownServers.now(), { area, permissions, disabled });
      return { own, all: JSON.stringify([area, projectId ?? null, disabled, own ?? null, catalogNow, said, files]) };
    }
  };

  const own: Tools['own'] = async ({ conversation, vendor, permissions }) => {
    const { area = 'chat', projectId } = s.conversations.get(conversation) ?? {};
    const [withheld, left] = [await catalog.withheld(vendor), await opened.waiting(conversation)];
    return ownIdentity(s.store.ownServers.now(), { area, permissions, disabled: disabledWith(projectId, withheld, left) });
  };

  const delivery = async (start: Start): Promise<ToolDelivery> => {
    const { conversation, vendor, permissions, folder, request, helper } = start;
    const helps = helper === 'is' || helper === 'reviewer';
    // Without its job the catalog would give it what changes things, and the control of the computer.
    if (helps !== (start.job !== undefined)) throw new Fail('error.host.notPorted', 'the tools of a helper without its job');
    const record = s.conversations.get(conversation);
    if (!record) throw new Fail('error.conversationGone');
    const { area, projectId } = record;
    const ownFolder = join(s.dataDir, FOLDER);
    if (helper === 'aside') return aside(start, area, { servers: [], folder: ownFolder });
    const project = area === 'project';
    // What the AI may open by itself is not started with its program; a helper, which has no such tool, gets what its lead has open.
    const disabled = disabledWith(projectId, await catalog.withheld(vendor), await opened.waiting(conversation, helps));
    const handed = helps && project ? await opened.catalogOpen(conversation, vendor) : [];
    const card = project ? await cardPart(start) : NOTHING;
    const own = await ownSession(s.store.ownServers.now(), { area, permissions, disabled }, ownFolder);
    const guide = await guidePart(await guideFor(start, area));
    // What was checked is held for the session from here on.
    const { kit, report, ...given } = await catalog.kit({ vendor, area, permissions, folder, request, disabled, stacks: card.manifestStacks, conversation, asText: !takesPlugins(s, vendor), ...(helps ? helperPart(record.delegatedSkills, start) : {}), ...(handed.length > 0 ? { opened: handed } : {}) });
    const index = project && !helps ? await opened.index(start, await projectStacks(folder, card.manifestStacks)).catch(() => undefined) : undefined;
    const words = [given.skillInstructions, index].filter((part) => part !== undefined).join('\n');
    // After the catalog's copy, which may take long to make: the project's skills are given as they are then.
    let context: Pick<ToolDelivery, 'projectSkills' | 'projectInstructions' | 'codexInstructions' | 'ownConfig' | 'person' | 'projectServers'> = NOTHING;
    try {
      if (project) context = { ...(await skillsPart(start, projectId)), ...(await sourcesPart(start, projectId)) };
      else if (vendor === 'claude') context = { ...NOTHING, ...(await claudePart(start, area, projectId)) };
    } catch (e) {
      given.release();
      throw e;
    }
    if (!helps && projectId !== undefined) {
      const added = new Set([...given.servers, ...own.servers].map((server: ServerLaunch) => server.name));
      started.set(conversation, { key: keyOf(projectId, vendor), added, folder });
    }
    const ownNow = vendor === 'codex' && project ? opening(own.identity) : own.identity;
    const chosen = kit && { kit: { ids: kit.ids, identity: sessionIdentity(vendor, kit, ownNow), ...(kit.saved ? { saved: { now: joined(kit.saved.now, ownNow), merge: kit.saved.merge } } : {}) } };
    return { ...NOTHING, ...card, ...context, ...guide, ...given, ...(words === '' ? {} : { skillInstructions: words }), ...(index === undefined ? {} : { opensServers: true }), ...chosen, ...(!helps && report ? { report } : {}), disabledServers: disabled, own: { servers: own.servers, folder: own.folder } };
  };

  const heard = (conversation: string, sid: number, servers: readonly Reported[]): void => {
    for (const reading of readings.values()) {
      if (reading.conversation !== conversation || reading.sid !== sid) continue;
      reading.servers = servers;
      reading.readAt = s.clock.now() / 1000;
    }
  };
  /** Codex says how its servers are when asked; the session that is open is asked, and never one started for it. */
  const askCodex = async (project: string): Promise<void> => {
    const reading = readings.get(keyOf(project, 'codex'));
    const live = reading && s.sessions.live(reading.conversation);
    if (!reading || live?.sid !== reading.sid || live.vendor !== 'codex') return;
    const asked = live.session.mcpStatus();
    const cancel = s.clock.after(STATUS_WITHIN, () => asked.cancel());
    const servers = await asked.value;
    cancel();
    if (servers) heard(reading.conversation, reading.sid, servers);
  };
  const vendors = (): Vendor[] => VENDOR_ORDER.filter((vendor) => s.launcher.cli(vendor) !== undefined && (vendor !== 'local' || s.store.localModels.now().models.length > 0));

  return {
    delivery,
    standing,
    own,
    outside(project, vendor, folder) {
      const reading = readings.get(keyOf(project, vendor));
      return reading?.folder === folder ? reading.servers.filter((server) => !reading.added.has(server.name)).map((server) => server.name) : [];
    },
    servers: heard,
    handlers: {
      async mcp_servers({ projectId }) {
        projectOf(s, projectId);
        await askCodex(projectId);
        const { path, disabledMcpServers = [] } = projectOf(s, projectId);
        const installed = await catalog.installed();
        const out: McpServerList[] = [];
        for (const vendor of vendors()) {
          const reading = readings.get(keyOf(projectId, vendor));
          const project = await projectNames(s.workers, reading?.folder ?? path, vendor);
          out.push({
            vendor,
            ...(reading?.readAt === undefined ? {} : { readAt: reading.readAt }),
            rows: rows(reading?.servers ?? [], { vendor, added: reading?.added ?? new Set(), installed, disabled: new Set(disabledMcpServers), project }),
          });
        }
        return out;
      },
      // The computer's control hears it in the news of the project, and lets go.
      async set_mcp_server({ projectId, name, enabled }) {
        if (!isTheirs(name) && !catalog.serves(name) && !s.store.ownServers.now().some((server) => fullName(server) === name)) throw new Fail('error.tools.unknown');
        await s.projects.edit(projectId, (project) => {
          const others = (project.disabledMcpServers ?? []).filter((one) => one !== name);
          return { ...project, disabledMcpServers: enabled ? others : [...others, name].sort(byteOrder) };
        });
        if (!enabled) s.sessions.serverGone(name, projectId);
      },
    },
  };
}
