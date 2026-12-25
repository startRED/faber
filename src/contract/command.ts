// The words a row of the command table is written with (commands.ts), and what callers are told about a command.
import { type Codec, type Field, bool, f64, i64, list, oneOf, opt, req, str, u16, u32, u64, u8 } from '../shared/codec/codec.ts';

/**
 * What a command does, for callers that decide by it: the command line refuses `startsTurn` past a set depth of agents
 * calling agents, and lists `read` ones as safe. `read` changes nothing a person would miss; `startsTurn` starts an agent's
 * turn, which spends the person's quota; `window` needs a window, and the shell answers it.
 */
export type Kind = 'read' | 'write' | 'startsTurn' | 'window';

/**
 * Who may send a command. `free`: anyone. `own`: an agent only for its own conversation's family (`conversation` points at
 * it inside the arguments). `ask`: an agent after the person allowed it. `person`: the screen or the person's command line.
 * `screen`: the screen alone.
 */
export type Reach = 'free' | 'own' | 'ask' | 'person' | 'screen';

/** One argument: how it is read, and its type as callers see it in the help (the names the first engine gave). */
export interface Arg<T, Optional extends boolean = boolean> {
  readonly codec: Codec<T>;
  readonly field: Field<T | undefined>;
  readonly type: string;
  readonly optional: Optional;
}

export interface CommandSpec {
  readonly module: string;
  readonly kind: Kind;
  readonly reach: Reach;
  /** For `own`: the JSON pointer, inside the arguments, to the conversation it acts on. */
  readonly conversation?: string;
  /** What it does, for the command line's help and the AI's tools. */
  readonly about?: string;
  /** Exists only when the engine runs with `FABER_TEST_HOOKS=1`. */
  readonly testOnly?: boolean;
  /** Each row has types of its own: `ArgsOf` and `ResultOf` read them back. */
  readonly args: Readonly<Record<string, Arg<unknown>>>;
  readonly result: Codec<unknown>;
}

const arg = <T>(codec: Codec<T>, type: string): Arg<T, false> => ({ codec, type, optional: false, field: req(codec) as Field<T | undefined> });
export const text = arg(str, 'String');
export const flag = arg(bool, 'bool');
export const count = arg(u64, 'usize');
export const count8 = arg(u8, 'u8');
export const count16 = arg(u16, 'u16');
export const count32 = arg(u32, 'u32');
export const count64 = arg(u64, 'u64');
export const whole = arg(i64, 'i64');
export const decimal = arg(f64, 'f64');
/** The states `conversations` can select; `running` means working or waiting. */
export const LIST_STATES = ['working', 'waiting', 'concluded', 'ended', 'interrupted', 'stopped', 'failed', 'new', 'idle', 'running'] as const;
export type ListState = (typeof LIST_STATES)[number];
export const listState = arg(oneOf<ListState>(...LIST_STATES), 'ListState');
/** A shape of src/shared, with the name the help gives it. */
export const typed = <T>(codec: Codec<T>, type: string): Arg<T, false> => arg(codec, type);
export const many = <T>(item: Arg<T, false>): Arg<T[], false> => arg(list(item.codec), `Vec<${item.type}>`);
export const optional = <T>(item: Arg<T, false>): Arg<T, true> => ({ codec: item.codec, type: `Option<${item.type}>`, optional: true, field: opt(item.codec) });

type Value<A> = A extends Arg<infer T, boolean> ? T : never;
type Given<A> = { [K in keyof A]: A[K] extends Arg<unknown, true> ? never : K }[keyof A];
type Flat<T> = { [K in keyof T]: T[K] };
export type ArgsOf<A> = Flat<{ [K in Given<A>]: Value<A[K]> } & { [K in Exclude<keyof A, Given<A>>]?: Value<A[K]> | null }>;
export type ResultOf<C> = C extends Codec<infer T> ? T : never;
