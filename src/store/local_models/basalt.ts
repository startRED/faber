// The second engine: Basalt, for NVIDIA cards of the RTX 50 series, which reads `.basalt` files alone. The person points at its
// program; Faber neither ships nor fetches it.
import { closeSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import type { LocalModel } from '../../shared/store.ts';

export const BASALT = process.platform === 'win32' ? 'basalt.exe' : 'basalt';

/** Whether a model file is one of its own. */
export const isPack = (file: string): boolean => path.extname(file).toLowerCase() === '.basalt';

/** The size of the table at the start of a pack, which names its parts. */
const TABLE_BYTES = 64 * 1024;
/** Whether a pack holds the part that reads pictures. Without it Basalt refuses to start with `--vision`. */
const holdsVision = (file: string): boolean => {
  try {
    const handle = openSync(file, 'r');
    try {
      const table = Buffer.alloc(TABLE_BYTES);
      return table.subarray(0, readSync(handle, table, 0, TABLE_BYTES, 0)).includes('vision/mmproj\0');
    } finally {
      closeSync(handle);
    }
  } catch {
    return false;
  }
};

/** The extra words it may get: how the model is placed, read and guessed ahead. Every other one could open it to the network, take
 * programs or files of its own, or write the conversation down, and a new version may bring more of those. */
const EXTRA = new Set([
  '--adapt-every',
  '--adapt-swaps',
  '--answer-room',
  '--conversation-cache-disk-mib',
  '--conversation-cache-mib',
  '--conversation-idle-seconds',
  '--drafter',
  '--expert-cache',
  '--gpu',
  '--kv',
  '--kv-pool',
  '--ple-io',
  '--ple-row-cache',
  '--pool-workers',
  '--prefill',
  '--prompt-cache',
  '--prompt-cache-every',
  '--prompt-cache-root',
  '--ram-reserve-mib',
  '--reasoning-effort',
  '--reasoning-wrap-up',
  '--resident-budget-gib',
  '--resident-experts',
  '--spec',
  '--suffix-draft',
  '--vision',
  '--vram-reserve-mib',
]);
export const packExtraOk = (words: readonly string[]): boolean => words.every((word) => !word.startsWith('-') || EXTRA.has(word.split('=')[0] ?? ''));

/** Its names for how exactly the conversation is kept. */
const CACHES: Readonly<Record<string, string>> = { f32: 'fp16', f16: 'fp16', bf16: 'fp16', q8_0: 'int8', q4_0: 'nvfp4' };

/** The most it keeps on the disk of the conversations it read: a dozen of 100K tokens. */
const SAVED_MIB = 16_384;

/** Its command line for this model, on this PC only. It takes the key from a file, never from the environment. `saved`: the folder
 * for the conversations it read. */
export function packArguments(model: LocalModel, port: number, keyFile: string, extra: readonly string[], saved?: string): string[] {
  const fields: readonly (readonly [flag: string, value: string | number | null | undefined])[] = [
    ['--model', model.file],
    ['--alias', model.id],
    ['--host', '127.0.0.1'],
    ['--port', port],
    ['--api-key-file', keyFile],
    // Otherwise it answers that all is well while it loads.
    ['--health-loading', 503],
    ['--log-colors', 'off'],
    ['--max-context', model.context],
    ['--max-running', model.parallel],
    // To it a budget of 0 is no limit; here it means no thinking.
    ...(model.thinking === 0 ? ([['--reasoning-effort', 'none']] as const) : ([['--reasoning-budget-tokens', model.thinking]] as const)),
    ['--idle-unload', model.idleMinutes > 0 ? model.idleMinutes * 60 : null],
    ['--kv', model.cacheK == null ? null : CACHES[model.cacheK]],
    // It counts the token before the guessed ones too.
    ['--spec', model.draft ? model.draft + 1 : model.draft],
    ['--temperature', model.temperature],
    // It refuses 0, which leaves the likeliest word alone: the same as the smallest share it takes.
    ['--top-p', model.topP === 0 ? 0.0001 : model.topP],
    ['--top-k', model.topK],
    ['--min-p', model.minP],
    ['--repetition-penalty', model.repeatPenalty],
    // Off unless asked, and then one picture makes it refuse every later request of the conversation. This way keeps nothing
    // on the card between pictures, and about 0.9 GB of the PC's memory.
    ['--vision', holdsVision(model.file) ? 'dynamic' : null],
    // It holds one conversation at a time. Without this the one that comes back is read again from its first word, which took
    // three of four tokens it read again in three days (measured 2026-12-31).
    ['--conversation-cache-dir', saved],
    ['--conversation-cache-disk-mib', saved === undefined ? null : SAVED_MIB],
  ];
  // An answer that would not fit is shortened, not refused.
  return ['serve', '--fit-max-tokens', ...fields.flatMap(([flag, value]) => (value == null ? [] : [flag, String(value)])), ...extra];
}
