// Look around: a local count of how often each sign is offered and used, per area, in `look.jsonl` in the data folder. A
// line holds an event (`offered` or `used`), the sign's key (`look.fixed`, `look.sameText`), the area and a time: never a
// word, a path or an id of the person's work. It stays on the PC, and nothing here sends it anywhere.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appendBounded } from '../lib/files.ts';
import { trimStart } from '../lib/text.ts';
import type { Area } from '../shared/model.ts';
import { utf8 } from './fault.ts';
import { linesOf, textField } from './jsonl.ts';

export const FILE = 'look.jsonl';
/** About 2,500 lines, many weeks of use; past it the log stops growing. */
const MAX = 200_000;

/**
 * The leading words of the request the "Look around" button writes, in each language of the screen (`look.ask` in
 * `ui/locales`; a test keeps them in step). A message that starts with one of them is that request sent.
 */
export const REQUESTS = [
  'Look for the same kind of mistake',
  'Procure o mesmo tipo de erro',
  'Busca el mismo tipo de error',
  'Cherchez le même genre d’erreur',
  'Such dieselbe Art von Fehler',
] as const;

/** True when `text` is the look-around request, sent as the button wrote it (a draft may follow). */
export const isRequest = (text: string): boolean => {
  const said = trimStart(text);
  return REQUESTS.some((r) => said.startsWith(r));
};

/** One line of the log: `sign` is the offer's key. */
export const note = (dir: string, at: number, event: 'offered' | 'used', sign: string, area: Area): Promise<void> =>
  appendBounded(join(dir, FILE), MAX, { at, event, sign, area });

export interface SignCount {
  sign: string;
  area: string;
  offered: number;
  used: number;
}
/** How many times each sign was offered and used in an area. A line that does not parse is skipped. */
export const counts = async (dir: string): Promise<SignCount[]> => {
  const text = await readFile(join(dir, FILE)).then(utf8).catch(() => '');
  const found = new Map<string, SignCount>();
  for (const line of linesOf(text)) {
    const [event, sign, area] = [textField(line, 'event'), textField(line, 'sign'), textField(line, 'area')];
    if (event === undefined || sign === undefined || area === undefined) continue;
    const key = JSON.stringify([sign, area]);
    const count = found.get(key) ?? { sign, area, offered: 0, used: 0 };
    found.set(key, count);
    if (event === 'offered' || event === 'used') count[event]++;
  }
  return [...found.values()];
};
