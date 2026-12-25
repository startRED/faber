// The last folders the person worked in and their saved environments, changed with the file held.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Recents } from '../../shared/store.ts';
import type { KeptFile } from '../../store/kept.ts';
import { checkedFolder } from '../../store/permissions.ts';
import { recentsRules } from '../../store/recents.ts';

export const rules = recentsRules(checkedFolder);

/** A write that failed is an error the screen can say, never a silent success. */
export async function changeRecents(s: Pick<Services, 'store'>, change: (now: Recents) => Recents | Promise<Recents>): Promise<void> {
  let refused: Fail | undefined;
  try {
    await (s.store.recents as KeptFile<Recents>).change(async (now) => {
      try {
        return await change(now);
      } catch (e) {
        if (e instanceof Fail) refused = e;
        throw e;
      }
    });
  } catch {
    throw refused ?? new Fail('error.recents.saveFailed');
  }
}
/** Remembering is a courtesy: opening a folder never fails because the list could not be written. */
export const remember = (s: Pick<Services, 'store' | 'log'>, change: (now: Recents) => Promise<{ readonly recents: Recents } | undefined>): Promise<void> =>
  changeRecents(s, async (now) => (await change(now))?.recents ?? now).catch(() => s.log('the recent folders were not saved'));
