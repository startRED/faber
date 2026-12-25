import { openRoot } from '../../native/index.ts';

/** Bytes free on the drive of a folder; null when it cannot be opened. */
export async function availableSpaceOf(folder: string): Promise<number | null> {
  try {
    const root = await openRoot(folder);
    try {
      return await root.availableSpace();
    } finally {
      root.close();
    }
  } catch {
    return null;
  }
}
