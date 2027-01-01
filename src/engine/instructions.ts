// The instructions the person writes for the models they pick by hand (R648): kept in one small file, answered to the screen.
// Only the person changes them, as they are words every later conversation obeys.
import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { checkedInstruction, MAX_INSTRUCTIONS } from '../core/model_instructions.ts';
import { takeChars, trim } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import { picked } from './picked.ts';

const TEXT_FILES = { name: 'Markdown', extensions: ['md', 'markdown', 'txt'] };
/** More than the longest text in any alphabet. */
const MAX_BYTES = 128 * 1024;

const textOf = async (path: string): Promise<string> => {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    if (size > MAX_BYTES) throw new Fail('error.instruction.long');
    const bytes = Buffer.alloc(size);
    const { bytesRead } = await file.read(bytes, 0, size, 0);
    return trim(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead)).replaceAll('\r\n', '\n'));
  } finally {
    await file.close();
  }
};

export const instructions = (s: Services): { handlers: HandlersOf<'instructions'> } => {
  const { modelInstructions: kept } = s.store;
  return {
    handlers: {
      model_instructions: async () => [...kept.now()],
      async save_model_instruction({ instruction: given }) {
        const checked = checkedInstruction(given);
        if ('error' in checked) throw new Fail(checked.error);
        const { instruction } = checked;
        return [
          ...(await kept.change((all) => {
            if (all.some(({ id }) => id === instruction.id)) return all.map((one) => (one.id === instruction.id ? instruction : one));
            if (all.length >= MAX_INSTRUCTIONS) throw new Fail('error.instruction.full');
            return [...all, instruction];
          })),
        ];
      },
      remove_model_instruction: async ({ id }) => [...(await kept.change((all) => all.filter((one) => one.id !== id)))],
      async read_instruction_file() {
        const path = await picked(s.shell('pickFile', { filter: TEXT_FILES }), 'error.instruction.file');
        if (path === null) return null;
        const text = await textOf(path).catch((e: unknown) => {
          throw e instanceof Fail ? e : new Fail('error.instruction.file');
        });
        return { name: takeChars(basename(path, extname(path)), 60), text };
      },
    },
  };
};
