// What the command line prints and how it exits. A program gets one line of JSON for each answer, a person gets words.
import { systemLanguage, type Words, wordsIn } from './words.ts';

export const DONE = 0;
export const REFUSED = 1;
export const USAGE = 2;
export const UNREACHED = 3;
/** Only the person can do it, or say yes to it. */
export const PERSON = 4;
export const TIMEOUT = 5;
export const STOPPED = 130;

/** Ends the command: what it says, and its exit code. */
export class Stop extends Error {
  readonly key: string;
  readonly code: number;
  readonly detail: string | undefined;
  /** The request that waits for the person's yes. */
  readonly request: string | undefined;
  constructor(key: string, code: number, { detail, request }: { detail?: string | undefined; request?: string } = {}) {
    super(key);
    this.key = key;
    this.code = code;
    this.detail = detail;
    this.request = request;
  }
}
export const usage = (): Stop => new Stop('cli.error.usage', USAGE);

/** The program around a command: its streams and environment, which a test holds in its hands. */
export interface Io {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdin: AsyncIterable<unknown>;
  /** A person reads the output, not a program. */
  readonly terminal: boolean;
  /** Settles once the text is on its way, so a slow reader slows the command. */
  print(text: string): Promise<void>;
  warn(text: string): Promise<void>;
  /** The program that starts Faber, when this one came with it. */
  readonly app: string | undefined;
}

type Json = Readonly<Record<string, unknown>>;
export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What a value holds at these names, one inside the other; undefined where there is none. */
export const at = (value: unknown, ...names: readonly string[]): unknown =>
  names.reduce<unknown>((found, name) => (isObject(found) && Object.hasOwn(found, name) ? found[name] : undefined), value);
export const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

const namesOf = (value: Json): string[] =>
  Object.keys(value)
    .filter((name) => value[name] !== undefined)
    .sort();
/** JSON with the names of every object in order, as the command line always printed it. */
export const jsonText = (value: unknown): string => {
  if (typeof value === 'bigint') return String(value);
  if (Array.isArray(value)) return `[${value.map(jsonText).join(',')}]`;
  if (!isObject(value)) return JSON.stringify(value) ?? 'null';
  return `{${namesOf(value).map((name) => `${JSON.stringify(name)}:${jsonText(value[name])}`).join(',')}}`;
};

const shown = (value: unknown, words: Words): string => (typeof value === 'boolean' ? words(value ? 'cli.yes' : 'cli.no') : typeof value === 'string' ? value : jsonText(value));
/** The text of a state or a reason, when it has words. */
const translated = (name: string, value: unknown, words: Words): string | undefined => {
  if (typeof value !== 'string') return undefined;
  if (name === 'state') {
    const key = `cli.state.${value}`;
    const text = words(key);
    return text === key ? undefined : text;
  }
  return (name === 'reason' || name === 'problem') && /^(reason|error)\./.test(value) ? words(value) : undefined;
};
const human = (value: unknown, words: Words, indent = ''): string => {
  if (Array.isArray(value)) return value.map((item) => human(item, words, indent)).join('');
  if (!isObject(value)) return `${indent}${shown(value, words)}\n`;
  return namesOf(value)
    .map((name) => {
      const inside = value[name];
      const key = `cli.field.${name}`;
      const field = words(key) === key ? name : words(key);
      if (typeof inside === 'object' && inside !== null) return `${indent}${field}:\n${human(inside, words, `${indent}  `)}`;
      return `${indent}${field}: ${translated(name, inside, words) ?? shown(inside, words)}\n`;
    })
    .join('');
};

/**
 * Text for a person's terminal. An AI wrote part of it: a title, a note, a whole reply. What a terminal obeys instead of
 * showing (clear the screen, write the clipboard, turn the text around) comes out as a mark.
 */
const plain = (text: string): string => text.replace(/(?!\r\n|[\n\t])\p{Cc}|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '\ufffd');

export interface Out {
  readonly json: boolean;
  /** Only for a person: a program gets the keys. */
  words(): Promise<Words>;
  text(text: string): Promise<void>;
  line(value: unknown): Promise<void>;
  result(value: unknown): Promise<void>;
  /** Says why the command stopped, and answers its exit code. */
  stopped(stop: Stop): Promise<number>;
}
export const output = (io: Io, json: boolean): Out => {
  let own: Promise<Words> | undefined;
  const words = (): Promise<Words> => (own ??= systemLanguage(io.env).then(wordsIn));
  const line = (value: unknown): Promise<void> => io.print(`${jsonText(value)}\n`);
  return {
    json,
    words,
    text: (text) => io.print(json ? text : plain(text)),
    line,
    async result(value) {
      if (json) return line(value);
      const said = await words();
      return io.print(value === null || value === undefined ? `${said('cli.done')}\n` : plain(human(value, said)));
    },
    async stopped({ key, code, detail, request }) {
      if (request !== undefined) {
        await (json ? line({ error: key, request }) : io.warn(`${(await words())('cli.ask.request')}: ${request}\n`));
        return code;
      }
      const said = await (json ? wordsIn('en') : words());
      const text = said(key) === key ? said('cli.error.refused') : said(key);
      await (json ? line({ error: key, message: text, ...(detail === undefined ? {} : { detail }) }) : io.warn(plain(`${text}\n${detail === undefined ? '' : `${detail}\n`}`)));
      return code;
    },
  };
};
