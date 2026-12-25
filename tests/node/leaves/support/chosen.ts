// A data folder and a chosen one outside any repository: a choice inside one is refused.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import type { Services } from '../../../../src/contract/ports.ts';
import { choiceOf } from '../../../../src/host/storage_choice.ts';

/** On unix not under `/tmp`, which no choice may be in; on the developer's PC not on the system drive. */
const outside = process.platform !== 'win32' ? homedir() : existsSync('F:/wt/ts-tmp') ? 'F:\\wt\\ts-tmp' : tmpdir();

export const folder = (name: string): { root: string; data: string; chosen: string } => {
  const root = mkdtempSync(join(outside, `.faber-${name.replace(/[^a-z]/gi, '').slice(0, 12)}-`));
  after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const [data, chosen] = [join(root, 'Faber'), join(root, 'Chosen')];
  mkdirSync(data);
  mkdirSync(chosen);
  writeFileSync(join(data, 'settings.json'), '{}');
  return { root, data, chosen };
};
export const choiceWith = async (s: Services, chosen: string): Promise<void> => void (await (await choiceOf(s)).save(chosen));
