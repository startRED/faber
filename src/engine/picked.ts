import { Fail } from '../shared/failure.ts';

/** The path a dialog of the system answered, null when the person closed it; `otherwise` says what could not be picked. */
export const picked = async (dialog: Promise<{ readonly path: string | null }>, otherwise: string): Promise<string | null> => {
  try {
    return (await dialog).path;
  } catch (e) {
    throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail(otherwise);
  }
};
