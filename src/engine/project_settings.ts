// Whether the CLIs load a project's own settings (`projects/project_settings.ts`): what the screen asks and the person's
// answer. The start reads the same files again every time, so a changed or new one is asked about before it can run.
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { foundBy, found, home, loads, state } from '../projects/project_settings.ts';
import { Fail } from '../shared/failure.ts';
import type { Project, Vendor } from '../shared/model.ts';
import { settingsTrust, type TrustedFiles } from '../store/settings_trust.ts';

export const projectOf = ({ projects }: Pick<Services, 'projects'>, id: string): Project => {
  const project = projects.get(id);
  if (!project) throw new Fail('error.project.notFound');
  return project;
};

export interface ProjectSettings {
  /** Whether a session in this folder loads the project's sources: only what the person trusted, so a file that appears while
   * the session is open was never let in by an empty folder. Reads no file of a project nothing was trusted in. */
  loads(project: string | undefined, folder: string, vendor: Vendor): Promise<boolean>;
  trusted(project: string | undefined): Promise<TrustedFiles>;
  readonly handlers: Pick<HandlersOf<'tools'>, 'project_settings' | 'trust_project_rules'>;
}

export function projectSettings(s: Services): ProjectSettings {
  const trust = settingsTrust(s.dataDir);
  const trusted = async (project: string | undefined): Promise<TrustedFiles> => (project === undefined ? {} : trust.settingsTrustReader(project)());
  /** The folder the open conversation works in (a separate copy may hold other files), or the project's own. */
  const folderFor = async (id: string, conversation: string | null | undefined): Promise<string> => {
    const { path } = projectOf(s, id);
    const mine = typeof conversation === 'string' && s.conversations.get(conversation)?.projectId === id;
    return mine ? s.conversations.folder(conversation).catch(() => path) : path;
  };
  return {
    trusted,
    async loads(project, folder, vendor) {
      const record = await trusted(project);
      return Object.keys(record).length > 0 && loads(await foundBy(vendor, folder, home()), record, vendor);
    },
    handlers: {
      project_settings: async ({ projectId, conversationId }) => state(await found(await folderFor(projectId, conversationId), home()), await trusted(projectId)),
      /** The person's alone: trusts the files as listed, and only while they are still those (`revision`). */
      async trust_project_rules({ projectId, conversationId, revision }) {
        const files = await found(await folderFor(projectId, conversationId), home());
        if (state(files, {}).revision !== revision) throw new Fail('error.projectSettings.changed');
        await trust.trustSettings(projectId, [...files].flatMap(([name, hash]): [string, string][] => (hash === null ? [] : [[name, hash]])));
      },
    },
  };
}
