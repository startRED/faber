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
/** Where the value starts, when the text that ended at `end` is the name of a field. */
const valueAfter = (bytes: Buffer, end: number): number | undefined => {
  let at = end;
  while (isSpace(bytes[at])) at++;
  if (bytes[at] !== 0x3a) return undefined;
  at++;
  while (isSpace(bytes[at])) at++;
  return at;
};
const isSpace = (c: number | undefined): boolean => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/** Throws when an object in `bytes`, at any depth, has two values under one name. */
export const saidOnce = (bytes: Buffer): void => {
  const open: (Set<string> | undefined)[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === 0x7b) open.push(new Set());
    else if (c === 0x5b) open.push(undefined);
    else if (c === 0x7d || c === 0x5d) open.pop();
    if (c !== QUOTE) continue;
    const end = afterText(bytes, i);
    const names = open.at(-1);
    if (names && valueAfter(bytes, end) !== undefined) {
      const name = JSON.parse(utf8(bytes.subarray(i, end))) as string;
      if (names.has(name)) wrong();
      names.add(name);
    }
    i = end - 1;
  }
};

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
  const items: Buffer[] = [];
  const keys = new Set<string>();
  let depth = 0;
  let list: { from: number; to: number } | undefined;
  let item = -1;
  let inside = false;
  for (let i = 0; i < bytes.length; ) {
    const c = bytes[i];
    if (c === QUOTE) {
      const end = afterText(bytes, i);
      const value = depth === 1 ? valueAfter(bytes, end) : undefined;
      if (value !== undefined) {
        const name = JSON.parse(utf8(bytes.subarray(i, end))) as string;
        // Two values under one name are two answers to one question: damaged.
        if (keys.has(name)) wrong();
        keys.add(name);
        if (name === key) {
          if (bytes[value] !== 0x5b) return undefined;
          list = { from: value + 1, to: -1 };
          inside = true;
          item = value + 1;
          depth = 2;
          i = value + 1;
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

/**
 * The bytes of the top-level field `name`, empty when the object has none before its field `until`. Undefined when `bytes`
 * ends too soon to tell.
 */
export const fieldBefore = (bytes: Buffer, name: string, until: string): Buffer | undefined => {
  let depth = 0;
  let from = -1;
  try {
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      if (c === QUOTE) {
        const end = afterText(bytes, i);
        const value = depth === 1 ? valueAfter(bytes, end) : undefined;
        const key = value === undefined ? undefined : (JSON.parse(utf8(bytes.subarray(i, end))) as string);
        if (key === until && from < 0) return Buffer.alloc(0);
        if (key === name) from = value!;
        i = (key === undefined ? end : value!) - 1;
      } else if (c === 0x7b || c === 0x5b) depth++;
      else if (c === 0x7d || c === 0x5d) depth--;
      if ((c === 0x7d && depth === 0) || (from >= 0 && depth === 1 && c === 0x2c)) return from < 0 ? Buffer.alloc(0) : bytes.subarray(from, i);
    }
  } catch {
    // Cut in the middle of a text.
  }
  return undefined;
};

/**
 * The top-level fields named that are text or null, as far as the start of a file tells them: `bytes` may end anywhere.
 * What comes after a long list is not found, and is missing from the answer.
 */
export const firstFields = (bytes: Buffer, names: readonly string[]): Map<string, string | null> => {
  const found = new Map<string, string | null>();
  let depth = 0;
  try {
    for (let i = 0; i < bytes.length && found.size < names.length; i++) {
      const c = bytes[i];
      if (c === 0x7b || c === 0x5b) depth++;
      else if (c === 0x7d || c === 0x5d) depth--;
      if (c !== QUOTE) continue;
      const end = afterText(bytes, i);
      const value = depth === 1 ? valueAfter(bytes, end) : undefined;
      const name = value === undefined ? undefined : (JSON.parse(utf8(bytes.subarray(i, end))) as string);
      i = end - 1;
      if (value === undefined || name === undefined || !names.includes(name)) continue;
      if (bytes[value] === QUOTE) found.set(name, JSON.parse(utf8(bytes.subarray(value, afterText(bytes, value)))) as string);
      else if (bytes.subarray(value, value + 4).equals(Buffer.from('null'))) found.set(name, null);
      i = value - 1;
      if (bytes[value] === QUOTE) i = afterText(bytes, value) - 1;
    }
  } catch {
    // Cut in the middle of a text: what came before it stands.
  }
  return found;
};
