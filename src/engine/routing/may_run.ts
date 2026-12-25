// Whether a turn of this conversation may start on another AI, before it is moved there: one that reads the folder by itself is
// left out where the start would refuse it or would run what nobody trusted.
import type { Services } from '../../contract/ports.ts';
import { supportsAntigravity } from '../../core/model.ts';
import { foundBy, home, loads } from '../../projects/project_settings.ts';
import { session, skipAll } from '../../projects/project_skills.ts';
import type { Vendor } from '../../shared/model.ts';
import { settingsTrust } from '../../store/settings_trust.ts';

// contract-request: `keptSkills` of src/store/trust.ts on the contract's `Store`.
type Kept = { keptSkills(project: string): Promise<Record<string, string[]>> };

/** What cannot be read counts as no: the turn stays where it is or waits. */
export const mayRunOf = (s: Services, guarded: (project: string | undefined) => boolean) => async (id: string, vendor: Vendor): Promise<boolean> => {
  if (vendor === 'claude' || vendor === 'local') return true;
  const c = s.conversations.get(id);
  if (!c) return false;
  const project = c.projectId;
  if (vendor === 'gemini' && (!supportsAntigravity(s.approvals.mode(id)) || guarded(project))) return false;
  const listed = c.area === 'project' && project !== undefined;
  if (vendor === 'codex' && !listed) return true;
  try {
    // A copy that is only named holds what the project has.
    const folder = await (c.copy && !c.copy.root && project !== undefined ? s.projects.folder(project) : s.conversations.folder(id));
    if (vendor === 'gemini') {
      const files = await foundBy(vendor, folder, home());
      if (files.size > 0 && (project === undefined || !loads(files, await settingsTrust(s.dataDir).settingsTrustReader(project)(), vendor))) return false;
    }
    if (!listed) return true;
    // Listing the folders answers for nearly every project; only what it cannot cover is read as the start reads it.
    if (!(await skipAll(folder)).uncovered) return true;
    return !(await session(folder, await (s.store as unknown as Kept).keptSkills(project), undefined, false)).uncovered;
  } catch (e) {
    s.log(`the folder of a conversation was not read before a move: ${e instanceof Error ? e.message : 'unknown'}`);
    return false;
  }
};
