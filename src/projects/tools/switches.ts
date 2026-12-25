// The person's switches of the catalog (`selection.json`), as the store changes them: read whole or not at all, so a change
// never writes over switches it could not read.
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { missing, realDisk, replaceFile } from '../../lib/files.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { kitSelection } from '../../shared/codec/projects.ts';
import type { KitSelection } from '../../shared/projects.ts';
import { smallFile } from './kits/files.ts';
import { moved } from './location.ts';
import { listed } from './plain.ts';
import { present, type Stock, strictText } from './stock.ts';

export const switchesPath = ({ root }: Stock): string => join(root, 'selection.json');
/** The items whose files are in the folder of switched-off copies. */
async function putAside(stock: Stock): Promise<string[]> {
  const elsewhere = await moved(stock);
  const own = new Set(await listed(join(stock.root, 'disabled')));
  const ids: string[] = [];
  for (const { id } of stock.items) {
    const root = elsewhere.get(id);
    if (root === undefined ? own.has(id) : await present(join(root, 'disabled', id))) ids.push(id);
  }
  return ids;
}
/** Every switch; nothing when the saved ones cannot be read. */
export async function readSwitches(stock: Stock): Promise<KitSelection | undefined> {
  const path = switchesPath(stock);
  let saved: KitSelection = { disabled: [], always: [] };
  if (!(await lstat(path).then(() => false, missing))) {
    const bytes = await smallFile(path);
    if (!bytes) return undefined;
    try {
      saved = decode(kitSelection, strictText(bytes));
    } catch {
      return undefined;
    }
  }
  return { always: saved.always, disabled: [...new Set([...saved.disabled, ...(await putAside(stock))])].sort(byteOrder) };
}
/** The switches a change starts from. */
export async function switches(stock: Stock): Promise<KitSelection> {
  const saved = await readSwitches(stock);
  if (!saved) throw new Error('Could not read catalog switches');
  return saved;
}
/** Writes the switches with this item on or off. */
export async function saveSwitch(stock: Stock, { disabled, always }: KitSelection, id: string, on: boolean): Promise<void> {
  const rest = disabled.filter((one) => one !== id);
  await mkdir(stock.root, { recursive: true });
  await replaceFile(realDisk, switchesPath(stock), encode(kitSelection, { always, disabled: on ? rest : [...rest, id].sort(byteOrder) }));
}
