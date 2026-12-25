// The command line's words and flags. Flags may come anywhere; `--` ends them.

/** Flags that take a value (`--id c1` or `--id=c1`). */
const VALUED = new Set(
  'id to area project family state query last from timeout vendor model effort limit data ai step on note since until kind difficulty scope'.split(' '),
);
/** Flags that are on or off. */
const SWITCHES = new Set('json human no-start archived all wait help keep-going'.split(' '));
/** They go with every command. */
const EVERYWHERE = new Set('data json human no-start help'.split(' '));

export interface Args {
  readonly words: readonly string[];
  on(flag: string): boolean;
  value(flag: string): string | undefined;
  /** The value as a whole number, the default without the flag, or undefined when it is not one. */
  number(flag: string, byDefault?: number): number | undefined;
  /** No flag was given but these and the ones that go with every command. */
  only(allowed: readonly string[]): boolean;
}

/** The arguments after the program's name, or undefined when one is a flag the command line does not know. */
export const parseArgs = (raw: readonly string[]): Args | undefined => {
  const words: string[] = [];
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let at = 0; at < raw.length; at++) {
    const arg = raw[at]!;
    if (arg === '--') {
      words.push(...raw.slice(at + 1));
      break;
    }
    if (arg === '-h') switches.add('help');
    else if (!arg.startsWith('--')) words.push(arg);
    else {
      const equals = arg.indexOf('=');
      const name = arg.slice(2, equals < 0 ? undefined : equals);
      if (VALUED.has(name)) {
        const value = equals < 0 ? raw[++at] : arg.slice(equals + 1);
        if (!value || value.startsWith('--')) return undefined;
        values.set(name, value);
      } else if (SWITCHES.has(name) && equals < 0) switches.add(name);
      else return undefined;
    }
  }
  return {
    words,
    on: (flag) => switches.has(flag),
    value: (flag) => values.get(flag),
    number(flag, byDefault) {
      const text = values.get(flag);
      if (text === undefined) return byDefault;
      const read = /^\+?\d+$/.test(text) ? Number(text) : NaN;
      return Number.isSafeInteger(read) ? read : undefined;
    },
    only: (allowed) => [...values.keys(), ...switches].every((flag) => EVERYWHERE.has(flag) || allowed.includes(flag)),
  };
};
