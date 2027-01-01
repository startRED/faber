// The list of models on this PC: the ones found here join it by themselves, the ones the person took off stay off. Only names
// of folders, the first bytes of each model and small files are read.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import type { LocalAdded, OwnEngine } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalModel, LocalModels, LocalPc } from '../../shared/store.ts';
import { engineFiles, ownEngine, type Runner } from '../../store/local_models/pc.ts';
import { isPack } from '../../store/local_models/basalt.ts';
import { argumentsOf, checked, isBasalt, isEngine, isModel, MAX_MODELS, suited } from '../../store/local_models.ts';
import { lmStudioModels, runnerFor, unlisted } from './found.ts';
import { real, type Seen } from './look.ts';

export interface PcParts {
  /** The person's own folder, where LM Studio keeps its own; null when it cannot be known, and in tests. */
  readonly home: string | null;
  readonly pc: () => Promise<LocalPc>;
}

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
  /** The program for `.basalt` files is only ever the one the person chose. */
  const basalt = (saved = now()): Runner | null => (saved.basalt !== undefined && isBasalt(saved.basalt) ? { program: saved.basalt, libraries: [path.dirname(saved.basalt)] } : null);
  const runnerOf = (model: LocalModel, saved = now()): Runner | null => (isPack(model.file) ? basalt(saved) : runner(saved));
  const look = (file: string): Promise<Seen> => s.workers.run('localModel', file, parts.home);
  /** The model of a file, with the settings LM Studio keeps for it or, without any, the ones that suit it and this PC. */
  const made = async ({ file, header, kept }: Seen): Promise<LocalAdded> => {
    const id = now().hiddenIds?.[file] ?? `local-${randomBytes(6).toString('hex')}`;
    if (kept) return { model: { ...kept, id }, imported: true };
    return { model: suited(file, id, header ?? { architecture: '', experts: isPack(file), drafts: false, silent: false }, await parts.pc()), imported: false };
  };
  const named = (saved: LocalModels, id: string | undefined): LocalModel => {
    const model = saved.models.find((m) => m.id === id);
    if (!model) throw new Fail('error.localModel.gone');
    return model;
  };
  return {
    now, change, folder, roots, runner, basalt, runnerOf, look, made, named,

    /** Puts on the list every model found on this PC that is not on it, unless the person took it off. `quick`: a start leaves
     * the files that led no conversation the last time. */
    async find(quick = false): Promise<void> {
      const saved = now();
      if (saved.models.length >= MAX_MODELS) return;
      const known = [...saved.models.map((m) => m.file), ...(saved.hidden ?? [])];
      const others = await unlisted(roots(saved), known);
      const passed = quick ? (saved.passed ?? []) : [];
      if (others?.every((one) => passed.some((old) => isDeepStrictEqual(old, one)))) return;
      const fresh: LocalModel[] = [];
      for (const found of await s.workers.run('localModels', roots(saved), [], known, parts.home)) {
        const seen = checked((await made(found)).model);
        if ('model' in seen) fresh.push(seen.model);
      }
      // Two folders may hold the same file, and a full list takes no more: neither is the person's mistake.
      if (fresh.length > 0) await change((list) => fresh.reduce(joined, list));
      const left = (others ?? []).filter(({ file }) => !fresh.some((model) => model.file === file)).slice(0, MAX_MODELS);
      if (!isDeepStrictEqual(left, now().passed ?? [])) await s.store.localModels.change((list) => ({ ...list, passed: left }));
    },
    /** Adds a model file. The engine has the last word on one Faber cannot read: its start says what is wrong with it. */
    async add(file: string): Promise<LocalAdded> {
      if (!isModel(file)) throw new Fail('error.localModel.file');
      const added = await made(await look(file));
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
        const next = { ...model, ...(kept.efforts && { efforts: kept.efforts }), ...(same && kept.measured && { measured: kept.measured }) };
        return { ...saved, models: saved.models.map((m) => (m.id === model.id ? next : m)) };
      });
    },
    /** Its file stays where it is. */
    remove: (id: string): Promise<void> =>
      change((saved) => {
        const gone = saved.models.find((m) => m.id === id);
        return gone ? { ...saved, models: saved.models.filter((m) => m !== gone), hidden: [...(saved.hidden ?? []), gone.file], hiddenIds: { ...saved.hiddenIds, [gone.file]: gone.id } } : saved;
      }),
    /** The engine the person chose, kept for the files it reads; null goes back to the one found on this PC. */
    async choose(program: string | null): Promise<void> {
      if (program !== null && isBasalt(program)) return change((saved) => ({ ...saved, basalt: program }));
      if (program !== null && !isEngine(program)) throw new Fail('error.localModel.engineFile');
      await change((saved) => {
        const { engine: _, ...rest } = saved;
        return { ...rest, ...(program !== null && { engine: program }) };
      });
    },

    /** What each model's own file says. A model whose file left has nothing. */
    about: (saved = now()) => s.workers.run('localAbout', saved.models.map(({ id, file }) => ({ id, file }))),
    /** Model files that are here and not on the list. One that cannot lead a conversation is only there when the person took it
     * off, never as something missing. */
    async off(saved = now()): Promise<string[]> {
      const seen = await s.workers.run('localModels', roots(saved), saved.hidden ?? [], saved.models.map((m) => m.file), null);
      return seen.map(({ file }) => file);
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
