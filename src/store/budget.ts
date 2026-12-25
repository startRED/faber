// The spending ledger, in `budget.json`. One engine at a time may write it: the one that holds `budget.lock`.
import { constants, existsSync } from 'node:fs';
import { type FileHandle, copyFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { type Disk, replaceFile, writeFault } from '../lib/files.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import { decode, encode } from '../shared/codec/json.ts';
import { ledger as ledgerCodec } from '../shared/codec/store.ts';
import type { Ledger, VendorLedger } from '../shared/store.ts';
import { fault, isFault } from './fault.ts';
import { type KeptFile, keptFile, readKept } from './kept.ts';

export interface LedgerRules {
  /** Throws for budgets of projects that cannot be right (`project_budget.rs`, `Budget::load`). */
  checkBudgets(ledger: Ledger): void;
  /** The ledger with what a hand edit or an older Faber left out of range put right (`ledger.rs`, `Ledger::sanitize`). */
  sanitizeLedger(ledger: Ledger): Ledger;
}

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

export const ledgerFile = async (dataDir: string, disk: Disk, locks: KeyedMutex, { checkBudgets, sanitizeLedger }: LedgerRules): Promise<LedgerFile> => {
  const path = join(dataDir, 'budget.json');
  const quarantine = `${path}.quarantine`;
  let owner: FileHandle | undefined;
  let ownerRequired = false;
  const kept = await keptFile<Ledger>({
    path,
    locks,
    // Only what was learned is in it, so for Chat and Auto a lost ledger starts again.
    none: () => decode(ledgerCodec, '{}'),
    overDamage: true,
    async read() {
      try {
        const found = await readKept(path, ledgerCodec);
        if (!found) return undefined;
        checkBudgets(found);
        if (vendors(found).some((v) => Object.values(v.own_spend).some((cost) => !(cost! >= 0 && cost! < Infinity)))) throw fault('corrupt');
        return sanitizeLedger(found);
      } catch (e) {
        // Kept once, as evidence of what it said.
        if (isFault(e, 'corrupt')) await copyFile(path, quarantine, constants.COPYFILE_EXCL).catch(() => {});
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
      owner = await open(join(dataDir, 'budget.lock'), constants.O_RDWR | constants.O_CREAT | ALONE).catch((e: unknown) => {
        throw writeFault(e);
      });
    },
    async release() {
      const held = owner;
      owner = undefined;
      await held?.close();
    },
  };
};
