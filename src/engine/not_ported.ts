import { Fail } from '../shared/failure.ts';

/**
 * What a module that is not here yet would say: nothing of its kind runs, since only it could start any. Its own refusals and
 * failures pass through.
 */
export const unlessMissing = <T>(ask: () => T, otherwise: T): T => {
  try {
    return ask();
  } catch (e) {
    if (e instanceof Fail && e.key === 'error.host.notPorted') return otherwise;
    throw e;
  }
};

/** A port nobody wrote yet: it can be passed around, and fails with its own name when something is asked of it. */
export const notPorted = <T extends object>(name: string): T =>
  new Proxy({} as T, {
    get: (_, method) => () => {
      throw new Fail('error.host.notPorted', `${name}.${String(method)}`);
    },
  });
