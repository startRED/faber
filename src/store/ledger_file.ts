// `budget.json`: how the quota ledger is read and what a damaged one means. Chat only learns from it and starts again from an
// empty one; what admits spending must never take damaged safety data for an empty budget.
import { constants } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Disk, readJson, realDisk, replaceFile } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { encodePretty } from '../shared/codec/json.ts';
import { ledger as ledgerCodec } from '../shared/codec/store.ts';
import type { Ledger } from '../shared/store.ts';
import { fault, isFault } from './fault.ts';
import { newLedger, sanitize } from './ledger.ts';
import { look } from './plain.ts';
import { loadBudget } from './project_budget.ts';

export interface LedgerFile {
  /** For learning only: whatever is wrong with the file, an empty ledger. */
  ledger(): Promise<Ledger>;
  /** For decisions that admit spending. A damaged file is an error, and stays one while its copy is there, even after Chat
   * saved a fresh ledger over it. */
  ledgerChecked(): Promise<Ledger>;
  saveLedger(ledger: Ledger): Promise<void>;
}

/** The days are whole numbers in Rust, which refused a file where one is not. */
const DAY = /^(?:0|-?[1-9]\d*)$/;
const sound = (ledger: Ledger): boolean =>
  [ledger.claude, ledger.codex, ledger.gemini].every((v) => {
    const samples = [...Object.values(v.day_baselines), ...Object.values(v.daily_samples)];
    const tables = [v.own_spend, v.unmetered, v.part_spend, ...samples.flatMap((s) => [s.own_spend, s.unmetered])];
    return tables.every((table) => Object.keys(table).every((day) => DAY.test(day))) && Object.values(v.own_spend).every((cost) => Number.isFinite(cost) && cost >= 0);
  });

export function ledgerFile(dataDir: string, disk: Disk = realDisk): LedgerFile {
  const path = join(dataDir, 'budget.json');
  const quarantine = `${path}.quarantine`;
  const one = keyedMutex();
  const read = async (): Promise<Ledger> => {
    try {
      const ledger = (await readJson(path, ledgerCodec)) ?? newLedger();
      loadBudget(ledger);
      if (!sound(ledger)) throw fault('corrupt');
      sanitize(ledger);
      return ledger;
    } catch (error) {
      // The first damaged file is kept as evidence; a later one never replaces it.
      if (isFault(error, 'corrupt')) await copyFile(path, quarantine, constants.COPYFILE_EXCL).catch(() => {});
      throw error;
    }
  };
  // Reads wait for a write under way, as they did under the engine's lock.
  return {
    ledger: () => one.run(path, () => read().catch(newLedger)),
    ledgerChecked: () =>
      one.run(path, async () => {
        const ledger = await read();
        // A copy that cannot be looked at may be there.
        if (await look(quarantine).then(Boolean, () => true)) throw fault('corrupt');
        return ledger;
      }),
    saveLedger: (ledger) => {
      const text = encodePretty(ledgerCodec, ledger);
      return one.run(path, () => replaceFile(disk, path, text));
    },
  };
}
