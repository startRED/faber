import { Fail } from '../shared/failure.ts';

/** A port nobody wrote yet: it can be passed around, and fails with its own name when something is asked of it. */
export const notPorted = <T extends object>(name: string): T =>
  new Proxy({} as T, {
    get: (_, method) => () => {
      throw new Fail('error.host.notPorted', `${name}.${String(method)}`);
    },
  });
