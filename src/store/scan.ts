// Finds the items of one list in the bytes of a JSON object, so a file of a hundred megabytes is parsed an item at a time
// and the engine's loop never waits for the whole of it.
import type { Rest } from './pace.ts';
import { utf8 } from './fault.ts';

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const wrong = (): never => {
  throw new SyntaxError('not the JSON of an object');
};

/** Where the text that starts at `from` ends: the place after its closing quote. */
const afterText = (bytes: Buffer, from: number): number => {
  for (let at = bytes.indexOf(QUOTE, from + 1); at >= 0; at = bytes.indexOf(QUOTE, at + 1)) {
    let escapes = 0;
    while (bytes[at - 1 - escapes] === BACKSLASH) escapes++;
    if (escapes % 2 === 0) return at + 1;
  }
  return wrong();
};
const isSpace = (c: number | undefined): boolean => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

export interface Cut {
  /** The object with that list empty. */
  rest: string;
  /** Each item's own bytes. */
  items: Buffer[];
}

/**
 * Cuts the list under the top-level `key` out of `bytes`; undefined when the object has no such list. Only finds where
 * things start and end: whoever parses the pieces hears what is wrong inside them.
 */
export const cutList = async (bytes: Buffer, key: string, rest: Rest): Promise<Cut | undefined> => {
  const name = Buffer.from(JSON.stringify(key));
  const items: Buffer[] = [];
  let depth = 0;
  let list: { from: number; to: number } | undefined;
  let item = -1;
  let inside = false;
  for (let i = 0; i < bytes.length; ) {
    const c = bytes[i];
    if (c === QUOTE) {
      const end = afterText(bytes, i);
      if (depth === 1 && end - i === name.length && bytes.compare(name, 0, name.length, i, end) === 0) {
        let at = end;
        while (isSpace(bytes[at])) at++;
        if (bytes[at] === 0x3a) {
          at++;
          while (isSpace(bytes[at])) at++;
          if (bytes[at] !== 0x5b) return undefined;
          // Two of them are two answers to one question: damaged, as it always was.
          if (list) wrong();
          list = { from: at + 1, to: -1 };
          inside = true;
          item = at + 1;
          depth = 2;
          i = at + 1;
          continue;
        }
      }
      i = end;
      continue;
    }
    if (c === 0x7b || c === 0x5b) depth++;
    else if (c === 0x7d || c === 0x5d) {
      depth--;
      if (inside && depth === 1) {
        list!.to = i;
        inside = false;
        if (items.length || !isBlankPiece(bytes, item, i)) items.push(bytes.subarray(item, i));
      }
    } else if (c === 0x2c && inside && depth === 2) {
      items.push(bytes.subarray(item, i));
      item = i + 1;
      const wait = rest();
      if (wait) await wait;
    }
    i++;
  }
  if (depth !== 0) wrong();
  if (!list) return undefined;
  return { rest: utf8(bytes.subarray(0, list.from)) + utf8(bytes.subarray(list.to)), items };
};

const isBlankPiece = (bytes: Buffer, from: number, to: number): boolean => {
  for (let i = from; i < to; i++) if (!isSpace(bytes[i])) return false;
  return true;
};
