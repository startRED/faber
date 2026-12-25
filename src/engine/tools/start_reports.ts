// What each CLI said it loaded, kept for the setup guide and for the switch of a part an update broke (`core/sentinels.ts`).
import type { Seen } from '../../contract/driver.ts';
import type { Services } from '../../contract/ports.ts';
import { note, off, type Seen as Judged } from '../../core/sentinels.ts';
import type { Vendor } from '../../shared/model.ts';
import type { Store as WholeStore } from '../../store/store.ts';

type Checks = WholeStore['toolChecks'];
// contract-request: `toolChecks` belongs in the port's store.
export const checksOf = (s: Services): Checks | undefined => (s.store as Partial<Pick<WholeStore, 'toolChecks'>>).toolChecks;

/** The part this version's start report said did not arrive stays off for Claude Code until its next version. */
export const pluginsOff = (checks: Pick<Checks, 'now'> | undefined): boolean => checks !== undefined && off(checks.now(), 'claude', 'claudePluginDir');

const judged = ({ skills, ...seen }: Seen): Judged => ({ ...seen, ...(skills !== undefined && { skills: skills === true ? { ok: true } : { ok: false, said: skills } }) });
/** Takes one start report. A start of a known version with every part judged writes nothing. */
export const heardStart = async (s: Services, vendor: Vendor, report: Seen): Promise<void> => {
  const checks = checksOf(s);
  const seen = judged(report);
  // On this PC Faber hands the CLI its own short list: what is missing from it says nothing about an update.
  if (vendor === 'local' || !checks || !note(structuredClone(checks.now()), seen)) return;
  await checks
    .change((now) => {
      const next = structuredClone(now);
      note(next, seen);
      return next;
    })
    .catch(() => s.log('the tool checks could not be saved'));
};
