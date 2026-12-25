// The real store for the engine's own tests, over a folder of theirs. What sets the ledger right is another module's, and no
// file here was edited by hand.
import type { Store } from '../../../../src/contract/store.ts';
import { openStore } from '../../../../src/store/store.ts';

export const standInStore = (dataDir: string): Promise<Store> => openStore(dataDir, { parts: { sanitizeLedger: (ledger) => ledger } });
