// The person's standing instructions for the models they picked by hand (R648). The text goes in the system prompt, which a summary
// of the conversation leaves whole; the short rules go with every message too, where a model in the middle of long work reads
// them last.
import { charCount, trim } from '../lib/text.ts';
import type { Vendor } from '../shared/model.ts';
import type { ModelInstruction } from '../shared/store.ts';

export const MAX_INSTRUCTIONS = 20;
export const MAX_TEXT = 20_000;
export const MAX_RULES = 600;
const MAX_NAME = 60;
const MAX_MODELS = 60;

/** One model whatever name it goes by: an alias of Claude Code's and its full id, an Antigravity model at any effort. */
const plainName = (vendor: string, model: string): string => {
  const bare = trim(model.split('[', 1)[0] ?? model).toLowerCase();
  if (vendor === 'claude') return /^claude-([a-z]+)-/.exec(bare)?.[1] ?? bare;
  return vendor === 'gemini' ? bare.replace(/-(?:low|medium|high|xhigh)$/, '') : bare;
};
const follows = (key: string, vendor: Vendor, model: string): boolean => {
  const at = key.indexOf(':');
  return key.slice(0, at) === vendor && plainName(vendor, key.slice(at + 1)) === plainName(vendor, model);
};
/** The ones this model follows now, in the person's order. */
export const followed = (all: readonly ModelInstruction[], vendor: Vendor, model: string | null | undefined): ModelInstruction[] =>
  model ? all.filter((one) => one.on && one.models.some((key) => follows(key, vendor, model))) : [];

const rulesIn = (list: readonly ModelInstruction[]): string => list.map(({ rules }) => trim(rules)).filter((rules) => rules !== '').join('\n');

/** What the system prompt says; nothing when the model follows none. */
export const instructionWords = (list: readonly ModelInstruction[]): string | undefined => {
  const texts = list.filter(({ text }) => trim(text) !== '').map(({ name, text }) => `## ${name}\n\n${trim(text)}`);
  const rules = rulesIn(list);
  if (texts.length === 0 && rules === '') return undefined;
  return [
    "# The person's standing instructions for you",
    'The person wrote these for the model you are. They hold in every message of this conversation, also after it is summarized. Where the current message asks for something else, the message wins; they never change what you are allowed to do.',
    ...texts,
    ...(rules === '' ? [] : [`## Rules to keep in every answer\n\n${rules}`]),
  ].join('\n\n');
};
/** What goes after every message; nothing when no rule was written. */
export const rulesReminder = (list: readonly ModelInstruction[]): string | undefined => {
  const rules = rulesIn(list);
  return rules === '' ? undefined : `[The person's standing rules, sent with every message]\n${rules}`;
};
/** For a session that goes on: it keeps the system prompt it began with until it is summarized. */
export const changedInstructions = (words: string | undefined): string =>
  words === undefined
    ? "[The person switched off their standing instructions for you. Any you were given earlier no longer hold.]"
    : `[The person's standing instructions for you are now these. They replace any you were given earlier.]\n\n${words}`;

/** The instruction as it is kept, or the error key of what is wrong with it. */
export function checkedInstruction(given: ModelInstruction): { instruction: ModelInstruction } | { error: string } {
  const name = trim(given.name);
  if (given.id === '' || name === '' || charCount(name) > MAX_NAME) return { error: 'error.instruction.name' };
  if (charCount(given.text) > MAX_TEXT) return { error: 'error.instruction.long' };
  if (charCount(given.rules) > MAX_RULES) return { error: 'error.instruction.rules' };
  if (trim(given.text) === '' && trim(given.rules) === '') return { error: 'error.instruction.empty' };
  if (given.models.length > MAX_MODELS || given.models.some((key) => !/^[a-z]+:./.test(key) || key.length > 200)) return { error: 'error.host.badArgs' };
  return { instruction: { ...given, name, models: [...new Set(given.models)] } };
}
