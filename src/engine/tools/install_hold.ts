// While Faber installs something for the person, no update of Faber ends the process.
import type { Services } from '../../contract/ports.ts';

let last = 0;
/** Refused, with the desktop's own key, when an update is already closing the program. */
export async function whileInstalling<T>(s: Pick<Services, 'shell' | 'log'>, work: () => Promise<T>): Promise<T> {
  const hold = (last += 1);
  await s.shell('holdInstall', { hold });
  try {
    return await work();
  } finally {
    await s.shell('releaseInstall', { hold }).catch(() => s.log('the hold of an install was not let go'));
  }
}
