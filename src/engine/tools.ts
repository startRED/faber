// The catalog, the person's own servers, skills and what a start gets of them. Each part is a file beside this one.
import type { Built, ModuleFactory, Services } from '../contract/ports.ts';
import type { Tuning } from '../contract/driver.ts';
import { tuningOf } from '../core/model.ts';
import type { Vendor } from '../shared/model.ts';
import { type CatalogKit, mcpServers, NO_CATALOG } from './mcp_servers.ts';
import { ownServers } from './own_servers.ts';
import { projectSettings } from './project_settings.ts';
import { type LessonSkills, projectSkills } from './project_skills.ts';

/** What other lanes bring: the installed catalog and the lessons a skill is written from. */
export interface ToolsParts {
  readonly catalog?: (s: Services) => CatalogKit;
  readonly lessons?: LessonSkills;
}

export function buildTools(s: Services, { catalog: stocked, lessons }: ToolsParts = {}): Built<'tools'> {
  const settings = projectSettings(s);
  const skills = projectSkills(s, lessons);
  const catalog = stocked?.(s) ?? NO_CATALOG;
  const servers = mcpServers(s, { settings, skills, catalog });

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
    port: { delivery: servers.delivery, tuning, servers: servers.servers, busy: () => false },
    handlers: { ...settings.handlers, ...skills.handlers, ...servers.handlers, ...ownServers(s), ...(catalog.toolsInUse ? { tools_in_use: ({ id }) => catalog.toolsInUse!(id) } : {}) },
  };
}

export const tools: ModuleFactory<'tools'> = (s) => buildTools(s);
