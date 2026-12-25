// The spending ledger, in `budget.json`. One engine at a time may write it: the one that holds `budget.lock`.
import { Fail } from '../shared/failure.ts';
import { constants, existsSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { join } from 'node:path';
import { codeOf, type Disk, replaceFile, retryBusy, writeFault } from '../lib/files.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { decode, encode } from '../shared/codec/json.ts';
import { ledger as ledgerCodec } from '../shared/codec/store.ts';
import type { Ledger, VendorLedger } from '../shared/store.ts';
import { fault, isFault } from './fault.ts';
import { type KeptFile, keptFile, readKept, setAside } from './kept.ts';
import { load as loadBudgets } from './project_budget.ts';

export interface LedgerFile extends KeptFile<Ledger> {
  /**
   * The ledger for a decision that admits spending. A damaged file is an error and stays one while its copy is kept, even after
   * Chat saved a fresh ledger over it: damaged safety data never becomes an empty budget.
   */
  forSpending(): Promise<Ledger>;
  /** Takes the ledger for this engine until `release` or the end of the process; from here on nobody else's writes go through. */
  claim(): Promise<void>;
  release(): Promise<void>;
}

/** Opens for this handle alone: Windows then refuses every other opening, and macOS every other lock. */
const ALONE = process.platform === 'win32' ? 0x1000_0000 : process.platform === 'darwin' ? 0x20 | constants.O_NONBLOCK : 0;
// contract-request: a lock on Linux (`flock`), which Node cannot take: two engines there are not told apart yet.

const vendors = (ledger: Ledger): VendorLedger[] => [ledger.claude, ledger.codex, ledger.gemini];

/** The detail of the failure when another Faber has the folder, which the person is told in words of its own. */
export const IN_USE = 'another Faber has the data folder open';

/** Another Faber has the folder: one key, whoever holds it and whichever lock said so. */
export class AnotherFaber extends Fail {
  constructor(detail?: string) {
    super('error.store.otherFaber', detail);
  }
}

/** Takes the whole folder for one engine. Throws when another has it: two would write over each other's changes. */
export const claimFolder = (dataDir: string): Promise<FileHandle> =>
  // An engine that is just closing lets go in a moment.
  retryBusy(() => open(join(dataDir, 'budget.lock'), constants.O_RDWR | constants.O_CREAT | ALONE)).catch((e: unknown) => {
    throw codeOf(e) === 'EBUSY' ? new AnotherFaber(IN_USE) : writeFault(e);
  });

/** `owner` is the claim, when it was made already. */
export const ledgerFile = async (dataDir: string, disk: Disk, locks: KeyedMutex, sanitizeLedger: (ledger: Ledger) => Ledger, owner?: FileHandle): Promise<LedgerFile> => {
  const path = join(dataDir, 'budget.json');
  const quarantine = `${path}.quarantine`;
  let ownerRequired = owner !== undefined;
  const kept = await keptFile<Ledger>({
    path,
    locks,
    // Only what was learned is in it, so for Chat and Auto a lost ledger starts again.
    none: () => decode(ledgerCodec, '{}'),
    // No fresh ledger goes over a damaged one that has no copy: without it, spending would be admitted again.
    overDamage: () => setAside(disk, path, quarantine),
    async read() {
      try {
        const found = await readKept(path, ledgerCodec);
        if (!found) return undefined;
        // Throws for budgets of projects that cannot be right.
        loadBudgets(found);
        if (vendors(found).some((v) => Object.values(v.own_spend).some((cost) => !(cost! >= 0 && cost! < Infinity)))) throw fault('corrupt');
        return sanitizeLedger(found);
      } catch (e) {
        // Kept once, as evidence of what it said.
        if (isFault(e, 'corrupt')) await setAside(disk, path, quarantine).catch(() => {});
        throw e;
      }
    },
    async write(ledger) {
      if (ownerRequired && !owner) throw fault('write');
      // Compact: it is written often and nobody reads it.
      await replaceFile(disk, path, encode(ledgerCodec, ledger));
    },
  });
  return {
    ...kept,
    async forSpending() {
      const ledger = await kept.checked();
      if (existsSync(quarantine)) throw fault('corrupt');
      return ledger;
    },
    async claim() {
      ownerRequired = true;
      if (owner) return;
      owner = await claimFolder(dataDir);
    },
    async release() {
      const held = owner;
      owner = undefined;
      await held?.close();
    },
  };
};
