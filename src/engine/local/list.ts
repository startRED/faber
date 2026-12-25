// The list of models on this PC: the ones found here join it by themselves, the ones the person took off stay off. Only names
// of folders, the first bytes of each model and small files are read.
import { randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import type { LocalAbout, LocalAdded, OwnEngine } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalModel, LocalModels, LocalPc } from '../../shared/store.ts';
import { answers, type Header, of as headerOf } from '../../store/local_models/gguf.ts';
import { engineFiles, ownEngine, type Runner } from '../../store/local_models/pc.ts';
import { argumentsOf, checked, filesOf, isEngine, isModel, MAX_MODELS, modelOf, suited } from '../../store/local_models.ts';
import { found, imported, lmStudioModels, runnerFor } from './found.ts';
import { GONE } from './server.ts';

export interface PcParts {
  /** The person's own folder, where LM Studio keeps its own; null when it cannot be known, and in tests. */
  readonly home: string | null;
  readonly pc: () => Promise<LocalPc>;
}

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
/** The model, or the refusal of its first wrong value. */
export const valid = (given: LocalModel): LocalModel => {
  const seen = checked(given);
  if ('error' in seen) throw new Fail(seen.error);
  return seen.model;
};
/** Why a model cannot join the list, or null. */
const refusal = (saved: LocalModels, file: string): string | null => {
  if (saved.models.some((m) => real(m.file) === real(file))) return 'error.localModel.already';
  return saved.models.length >= MAX_MODELS ? 'error.localModel.full' : null;
};
/** The list with one more model, or as it was when that one cannot join. */
export const joined = (saved: LocalModels, model: LocalModel): LocalModels =>
  refusal(saved, model.file) !== null ? saved : { ...saved, hidden: (saved.hidden ?? []).filter((file) => file !== model.file), models: [...saved.models, model] };

export type LocalList = ReturnType<typeof localList>;
export const localList = (s: Services, parts: PcParts) => {
  const now = (): LocalModels => s.store.localModels.now();
  const change = async (work: (saved: LocalModels) => LocalModels): Promise<void> => {
    const before = now().models.length > 0;
    const after = await s.store.localModels.change(work);
    // The first model makes the choice appear in the picker, the last one takes it away.
    if (before !== after.models.length > 0) s.news.say('clis', { vendors: ['local'] });
    s.news.say('listed', {});
  };
  /** Where the models the person downloads go. */
  const folder = (saved = now()): string => saved.folder ?? path.join(s.dataDir, 'local-models');
  /** The folders whose models join the list by themselves. */
  const roots = (saved = now()): string[] => [
    path.join(s.dataDir, 'local-models'),
    ...(saved.folder === undefined ? [] : [saved.folder]),
    ...(parts.home === null ? [] : [lmStudioModels(parts.home)]),
  ];
  const runner = (saved = now()): Runner | null => runnerFor(saved.engine, s.dataDir, parts.home);
  /** A model for `file`, with the settings LM Studio keeps for it or, without any, the ones that suit it and this PC. */
  const made = async (file: string, header: Header): Promise<LocalAdded> => {
    const id = `local-${randomBytes(6).toString('hex')}`;
    const kept = parts.home === null ? null : imported(modelOf(file, id), parts.home, header.context);
    return kept ? { model: kept, imported: true } : { model: suited(file, id, header, await parts.pc()), imported: false };
  };
  const named = (saved: LocalModels, id: string | undefined): LocalModel => {
    const model = saved.models.find((m) => m.id === id);
    if (!model) throw new Fail(GONE);
    return model;
  };
  return {
    now, change, folder, roots, runner, made, named,

    /** Puts on the list every model found on this PC that is not on it, unless the person took it off. */
    async find(): Promise<void> {
      const saved = now();
      if (saved.models.length >= MAX_MODELS) return;
      const known = new Set([...saved.models.map((m) => m.file), ...(saved.hidden ?? [])].map(real));
      const fresh: LocalModel[] = [];
      for (const file of found(roots(saved))) {
        const header = known.has(real(file)) ? null : headerOrNull(file);
        if (!header || !answers(header)) continue;
        const seen = checked((await made(file, header)).model);
        if ('model' in seen) fresh.push(seen.model);
      }
      // Two folders may hold the same file, and a full list takes no more: neither is the person's mistake.
      if (fresh.length > 0) await change((list) => fresh.reduce(joined, list));
    },
    /** Adds a model file. The engine has the last word on one Faber cannot read: its start says what is wrong with it. */
    async add(file: string): Promise<LocalAdded> {
      if (!isModel(file)) throw new Fail('error.localModel.file');
      const added = await made(file, headerOrNull(file) ?? { architecture: '', experts: false, drafts: false, silent: false });
      const model = valid(added.model);
      await change((saved) => {
        const why = refusal(saved, file);
        if (why !== null) throw new Fail(why);
        return joined(saved, model);
      });
      return { ...added, model };
    },
    /** A running server keeps the settings it started with until the next message. What the test measured leaves with the
     * settings it measured. */
    async save(given: LocalModel): Promise<void> {
      const { measured: _, ...model } = valid(given);
      await change((saved) => {
        const kept = named(saved, model.id);
        const same = isDeepStrictEqual(argumentsOf(kept, 0), argumentsOf(model, 0));
        const next = { ...model, ...(same && kept.measured && { measured: kept.measured }) };
        return { ...saved, models: saved.models.map((m) => (m.id === model.id ? next : m)) };
      });
    },
    /** Its file stays where it is. */
    remove: (id: string): Promise<void> =>
      change((saved) => {
        const gone = saved.models.find((m) => m.id === id);
        return gone ? { ...saved, models: saved.models.filter((m) => m !== gone), hidden: [...(saved.hidden ?? []), gone.file] } : saved;
      }),
    /** The engine the person chose; null goes back to the one found on this PC. */
    async choose(program: string | null): Promise<void> {
      if (program !== null && !isEngine(program)) throw new Fail('error.localModel.engineFile');
      await change((saved) => {
        const { engine: _, ...rest } = saved;
        return { ...rest, ...(program !== null && { engine: program }) };
      });
    },

    /** What each model's own file says. A model whose file left has nothing. */
    about: (saved = now()): Record<string, LocalAbout> =>
      Object.fromEntries(
        saved.models.flatMap(({ id, file }) => {
          const [first, ...rest] = filesOf(file).map(sizeOf);
          if (first == null) return [];
          const header = headerOrNull(file);
          return [[id, { size: rest.reduce<number>((sum, size) => sum + (size ?? 0), first), context: header?.context ?? null, experts: header?.experts ?? false }]];
        }),
      ),
    /** Model files that are here and not on the list. One that cannot lead a conversation is only there when the person took it
     * off, never as something missing. */
    off(saved = now()): string[] {
      const known = new Set(saved.models.map((m) => real(m.file)));
      const all = new Set([...found(roots(saved)), ...(saved.hidden ?? [])]);
      return [...all].filter((file) => {
        const header = known.has(real(file)) ? null : headerOrNull(file);
        return header !== null && answers(header);
      });
    },
    /** The engine Faber can bring here; null on systems it brings none to. */
    async ownEngine(program: string | undefined): Promise<OwnEngine | null> {
      const files = engineFiles(s.dataDir, await parts.pc())?.files;
      if (!files) return null;
      const own = ownEngine(s.dataDir);
      return { size: files.reduce((sum, file) => sum + file.size, 0), here: own !== undefined, old: own?.current === false, used: own !== undefined && own.runner.program === program };
    },
  };
};
