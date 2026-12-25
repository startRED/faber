// What is read from the disk about the models on this PC: folders of thousands of files and headers of megabytes, so it runs
// in the worker (src/worker/jobs.ts). Each job takes and answers plain values.
import { realpathSync, statSync } from 'node:fs';
import type { LocalAbout } from '../../shared/engine.ts';
import type { LocalModel } from '../../shared/store.ts';
import { answers, type Header, of as headerOf } from '../../store/local_models/gguf.ts';
import { filesOf, modelOf } from '../../store/local_models.ts';
import { found, imported, modelFiles } from './found.ts';

/** A library entry may be a link to the file the person added from its own folder. */
export const real = (file: string): string => {
  try {
    return realpathSync.native(file);
  } catch {
    return file;
  }
};
const sizeOf = (file: string): number | null => statSync(file, { throwIfNoEntry: false })?.size ?? null;
const headerOrNull = (file: string): Header | null => {
  try {
    return headerOf(file);
  } catch {
    return null;
  }
};

export interface Seen {
  readonly file: string;
  /** What the file says about itself; null when Faber cannot read it. */
  readonly header: Header | null;
  /** The model with the settings LM Studio keeps for it, under a stand-in id; null when it keeps none. */
  readonly kept: LocalModel | null;
}
/** `checked` refuses a model without an id, and with it each setting that is taken over. */
const UNNAMED = 'unnamed';
const seenOf = (file: string, header: Header | null, home: string | null): Seen => ({ file, header, kept: home === null ? null : imported(modelOf(file, UNNAMED), home, header?.context) });

export const LOCAL_JOBS = {
  /** One model file. `home`: the folder LM Studio keeps its own in. */
  localModel: (file: string, home: string | null): Seen => seenOf(file, headerOrNull(file), home),
  /** The models under `roots`, and among `more`, that can lead a conversation; each file once, and none of `known`. */
  localModels(roots: readonly string[], more: readonly string[], known: readonly string[], home: string | null): Seen[] {
    const had = new Set(known.map(real));
    return [...found(roots), ...more].flatMap((file) => {
      const at = real(file);
      if (had.has(at)) return [];
      had.add(at);
      const header = headerOrNull(file);
      return header && answers(header) ? [seenOf(file, header, home)] : [];
    });
  },
  /** What each model's own file says, by the model's id. One whose file left has nothing. */
  localAbout: (models: readonly { readonly id: string; readonly file: string }[]): Record<string, LocalAbout> =>
    Object.fromEntries(
      models.flatMap(({ id, file }) => {
        const [first, ...rest] = filesOf(file).map(sizeOf);
        if (first == null) return [];
        const header = headerOrNull(file);
        return [[id, { size: rest.reduce<number>((sum, size) => sum + (size ?? 0), first), context: header?.context ?? null, experts: header?.experts ?? false }]];
      }),
    ),
  /** The first model files under `roots` of exactly this size. */
  localTwins: (roots: readonly string[], size: number): string[] => modelFiles(roots).filter((at) => sizeOf(at) === size).slice(0, 3),
};
