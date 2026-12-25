// The real store, with stand-ins for the rules the budget, memory and instruction-file modules give it.
import type { Store } from '../../../../src/contract/store.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import { openStore } from '../../../../src/store/store.ts';

const absent = async (): Promise<never> => {
  throw new Fail('error.host.notPorted', 'store parts');
};
export const standInStore = (dataDir: string): Promise<Store> =>
  openStore(dataDir, {
    parts: {
      checkBudgets: () => {},
      sanitizeLedger: (ledger) => ledger,
      sanitizedLearned: (learned) => learned,
      forgetMethods: async () => {},
      trimLessons: (lessons) => [...lessons],
      refreshRules: absent,
      readAdoptedSource: absent,
      readAdoptedTasks: absent,
    },
  });
