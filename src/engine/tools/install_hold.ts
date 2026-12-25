// While Faber installs something for the person, no update of Faber ends the process.
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';

let last = 0;
let under = 0;
/** An install is under way, whoever asked for it: a restart would cut it. */
export const installing = (): boolean => under > 0;
/** Refused, with the desktop's own key, when an update is already closing the program. */
export async function whileInstalling<T>(s: Pick<Services, 'shell' | 'log'>, work: () => Promise<T>): Promise<T> {
  const hold = (last += 1);
  under += 1;
  try {
    // With no window nothing updates Faber, so there is nothing to hold.
    const held = await s.shell('holdInstall', { hold }).then(() => true, (e: unknown) => {
      if (e instanceof Fail && e.key === 'error.host.noWindow') return false;
      throw e;
    });
    try {
      return await work();
    } finally {
      if (held) await s.shell('releaseInstall', { hold }).catch(() => s.log('the hold of an install was not let go'));
    }
  } finally {
    under -= 1;
  }
}
