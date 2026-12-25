// The commands as callers see them: what the command line's help and the AI's tools list. This text is part of what an AI
// was tuned with, so its shape stays: keys sorted, the argument types under the names they always had.
import { byteOrder } from '../shared/codec/codec.ts';
import { type CommandSpec, type Kind, LIST_STATES, type Reach } from './command.ts';
import { COMMANDS, type CommandName } from './commands.ts';

export interface CommandInfo {
  name: string;
  /** Each argument with its type, in the order of the table. */
  args: [name: string, type: string][];
  inputSchema: Record<string, unknown>;
  kind: Kind;
  reach: Reach;
  conversation?: string;
  about?: string;
}

const inside = (type: string, wrapper: string): string | undefined => (type.startsWith(`${wrapper}<`) && type.endsWith('>') ? type.slice(wrapper.length + 1, -1) : undefined);

/** The JSON schema of one argument type. */
export const argumentType = (type: string): Record<string, unknown> => {
  const optional = inside(type, 'Option');
  if (optional !== undefined) return argumentType(optional);
  const item = inside(type, 'Vec');
  if (item !== undefined) return { items: argumentType(item), type: 'array' };
  if (type === 'ListState') return { enum: [...LIST_STATES], type: 'string' };
  if (type === 'Role') return { enum: ['user', 'assistant'], type: 'string' };
  if (type === 'String') return { type: 'string' };
  if (type === 'bool') return { type: 'boolean' };
  if (/^(?:[ui](?:8|16|32|64|128|size))$/.test(type)) return { type: 'integer' };
  if (type === 'f64' || type === 'f32') return { type: 'number' };
  return { description: `${type} JSON value`, type: 'object' };
};

const describe = (name: string, spec: CommandSpec): CommandInfo => {
  const args = Object.entries(spec.args);
  const properties = Object.fromEntries([...args].sort(([a], [b]) => byteOrder(a, b)).map(([key, arg]) => [key, argumentType(arg.type)]));
  return {
    name,
    args: args.map(([key, arg]) => [key, arg.type]),
    inputSchema: { properties, required: args.filter(([, arg]) => !arg.optional).map(([key]) => key), type: 'object' },
    kind: spec.kind,
    reach: spec.reach,
    ...(spec.conversation === undefined ? {} : { conversation: spec.conversation }),
    ...(spec.about === undefined ? {} : { about: spec.about }),
  };
};

/** Every command, in the order of the table. `testHooks` adds the ones that only a test build has. */
export const commandList = (testHooks = false): CommandInfo[] =>
  Object.entries(COMMANDS as Record<string, CommandSpec>)
    .filter(([, spec]) => testHooks || !spec.testOnly)
    .map(([name, spec]) => describe(name, spec));

/** The commands anything but the screen may send. */
export const exportedCommands = (testHooks = false): CommandInfo[] => commandList(testHooks).filter((c) => c.reach !== 'screen');

/** The row of a command, or undefined for a name not in the table. */
export const specOf = (name: string): CommandSpec | undefined => (Object.hasOwn(COMMANDS, name) ? COMMANDS[name as CommandName] : undefined);

/** Names the table never holds: a connection answers them itself (the command line's greeting and its event stream). */
export const RESERVED: readonly string[] = ['hello', 'subscribe'];
