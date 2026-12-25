// What the disk already holds for the local models: their files, the program that runs them, and the settings LM Studio kept for
// one, which are read once, when the model joins the list, and never written back. Only names and small files are read.

import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { byCodePoint } from '../../lib/text.ts';
import type { LocalModel, LocalPassed } from '../../shared/store.ts';
import { MIN_CONTEXT } from '../../store/local_models/gguf.ts';
import { ownEngine, type Runner, SERVER } from '../../store/local_models/pc.ts';
import { checked, foldersAbove, isEngine, isModel, MAX_CONTEXT, MAX_MODELS } from '../../store/local_models.ts';

/** Where LM Studio keeps the models it downloaded. */
export const lmStudioModels = (home: string): string => path.join(home, '.lmstudio', 'models');
/** Its own folders: the app of today keeps its settings one level deeper than the older one. */
const lmStudio = (home: string): string[] => [path.join(home, '.lmstudio', 'apps', 'bionic', '.internal'), path.join(home, '.lmstudio', '.internal')];

const entriesOf = (folder: string): Dirent[] => {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
};
const isFolder = (at: string): boolean => {
  try {
    return statSync(at).isDirectory();
  } catch {
    return false;
  }
};

// ---- Models ----

/** Every `.gguf` under these folders, the parts of a split model too. A folder that holds a whole disk is only looked at in part. */
export function modelFiles(roots: readonly string[]): string[] {
  let left = 5_000;
  const out: string[] = [];
  const look = (folder: string, deep: number): void => {
    const names = entriesOf(folder).slice(0, left).map((entry) => entry.name).sort(byCodePoint);
    left -= names.length;
    for (const name of names) {
      const at = path.join(folder, name);
      if (path.extname(name).toLowerCase() === '.gguf') out.push(at);
      else if (deep > 0 && isFolder(at)) look(at, deep - 1);
    }
  };
  for (const root of roots) look(root, 4);
  return out;
}
/** The models under these folders, one path per model. */
export const found = (roots: readonly string[]): string[] => modelFiles(roots).filter(isModel).slice(0, MAX_MODELS * 2);

/** The model files under these folders that are not among `known`, by name alone and without a wait of the main loop: the worker
 * opens only where there is something new to read. Undefined for a folder that holds a whole disk, which is the worker's. */
export async function unlisted(roots: readonly string[], known: readonly string[]): Promise<LocalPassed[] | undefined> {
  const listed = new Set(known);
  const real = (file: string): Promise<string> => realpath(file).catch(() => file);
  // A library entry may be a link to the file the person added from its own folder.
  let behind: Promise<Set<string>> | undefined;
  let left = 5_000;
  const out: LocalPassed[] = [];
  const look = async (folder: string, deep: number): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    left -= entries.length;
    for (const entry of entries) {
      if (left < 0) return;
      const at = path.join(folder, entry.name);
      if (path.extname(entry.name).toLowerCase() === '.gguf') {
        if (listed.has(at) || !isModel(at)) continue;
        behind ??= Promise.all(known.map(real)).then((files) => new Set(files));
        if ((await behind).has(await real(at))) continue;
        const now = await stat(at).catch(() => undefined);
        if (now) out.push({ file: at, size: now.size, at: Math.trunc(now.mtimeMs) });
      } else if (deep > 0 && !entry.isFile()) await look(at, deep - 1);
    }
  };
  for (const root of roots) await look(root, 4);
  return left < 0 ? undefined : out;
}

// ---- The engine ----

/** A build for a graphics card this PC lacks would not start: LM Studio only downloads the ones that fit, plus the last ones. */
const kindOf = (name: string): number => {
  if (name.includes('cuda13')) return 4;
  if (name.includes('cuda12')) return 3;
  if (/cuda|rocm|metal/.test(name)) return 2;
  return name.includes('vulkan') ? 1 : 0;
};
const newer = (a: readonly number[], b: readonly number[]): boolean => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [one, other] = [a[i] ?? -1, b[i] ?? -1];
    if (one !== other) return one > other;
  }
  return false;
};

/** `llama-server` on this PC: the person's choice, else the one Faber brought, else the newest one LM Studio installed (its NVIDIA
 * build first), else none. A chosen engine that left is not replaced in silence. */
export function runnerFor(chosen: string | undefined, data: string, home: string | null): Runner | null {
  if (chosen !== undefined) return isEngine(chosen) ? { program: chosen, libraries: libraries(path.dirname(chosen)) } : null;
  const own = ownEngine(data);
  if (own) return own.runner;
  if (home === null) return null;
  const backends = path.join(home, '.lmstudio', 'extensions', 'backends');
  let best: { rank: number[]; folder: string } | null = null;
  for (const { name } of entriesOf(backends)) {
    const folder = path.join(backends, name);
    if (!name.startsWith('llama.cpp-') || !isEngine(path.join(folder, SERVER))) continue;
    const version = name.slice(name.lastIndexOf('-') + 1).split('.').filter((part) => /^\d+$/.test(part)).map(Number);
    const rank = [kindOf(name), ...version];
    if (best === null || newer(rank, best.rank)) best = { rank, folder };
  }
  return best && { program: path.join(best.folder, SERVER), libraries: libraries(best.folder) };
}

/** The engine's own folder and, for LM Studio's, the one of the graphics libraries its manifest names. */
function libraries(folder: string): string[] {
  const named = listOf(fieldOf(jsonOf(path.join(folder, 'backend-manifest.json')), 'vendor_lib_package_names'));
  const vendor = path.join(path.dirname(folder), 'vendor');
  // A name from a file is one folder name, never a path.
  const plain = named.filter((name): name is string => typeof name === 'string' && name !== '' && !/[/\\:]/.test(name) && !name.startsWith('.'));
  return [...plain.map((name) => path.join(vendor, name)).filter(isFolder), folder];
}

// ---- LM Studio's settings ----

const jsonOf = (file: string): unknown => {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as unknown) : undefined;
  } catch {
    return undefined;
  }
};
const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined;
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const numberOf = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const wholeOf = (value: unknown): number | null => (typeof value === 'number' && value >= 0 && value <= 0xffff_ffff ? Math.floor(value) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * `model` with what LM Studio keeps for the same file, or null when it keeps nothing. Its settings file sits at the model's own
 * place in its library (`publisher/repository/file.gguf.json`), so a model kept in another folder is matched by those three
 * names. The context never goes past `most`, what the model was made for: the engine would hold less than the agent counts on.
 */
export function imported(model: LocalModel, home: string, most: number = MAX_CONTEXT): LocalModel | null {
  const above = foldersAbove(model.file);
  for (const internal of lmStudio(home)) {
    for (let i = 0; i + 1 < above.length; i++) {
      const place = path.join(internal, 'user-concrete-model-default-config', above[i + 1]!, above[i]!, `${path.basename(model.file)}.json`);
      const kept = jsonOf(place);
      if (kept !== undefined) return withKept(model, kept, jsonOf(path.join(internal, 'settings.json')), most);
    }
  }
  return null;
}

function withKept(given: LocalModel, kept: unknown, settings: unknown, most: number): LocalModel {
  let model = given;
  // The context LM Studio fits by itself is an app setting, not one of the model's.
  const least = wholeOf(fieldOf(fieldOf(settings, 'localModels'), 'autoFitMinContextLength'));
  if (least !== null) model = { ...model, context: Math.min(Math.max(least, MIN_CONTEXT), MAX_CONTEXT) };
  for (const part of ['load', 'operation']) {
    for (const field of listOf(fieldOf(fieldOf(kept, part), 'fields'))) {
      // One value outside Faber's limits stays behind; the others still come.
      const next = { ...model, ...changeOf(model, textOf(fieldOf(field, 'key')) ?? '', fieldOf(field, 'value')) };
      if ('model' in checked(next)) model = next;
    }
  }
  return { ...model, context: Math.max(Math.min(model.context, most), MIN_CONTEXT) };
}

/** One field of LM Studio's. A switchable one is `{ "checked": bool, "value": x }`; unchecked is "the engine's choice". */
function changeOf(model: LocalModel, key: string, given: unknown): Partial<LocalModel> {
  const on = fieldOf(given, 'checked');
  if (on !== undefined && on !== true) return {};
  const value = on === true ? fieldOf(given, 'value') : given;
  switch (key) {
    case 'llm.load.contextLength':
      return { context: Math.max(wholeOf(value) ?? model.context, MIN_CONTEXT) };
    case 'llm.load.numParallelSessions':
      return { parallel: Math.min(Math.max(wholeOf(value) ?? 1, 1), 8) };
    case 'llm.load.llama.cpuThreadPoolSize':
      return { threads: wholeOf(value) };
    case 'llm.load.llama.physicalBatchSize':
      return { batch: wholeOf(value) };
    case 'llm.load.llama.contextCheckpoints':
      return { checkpoints: wholeOf(value) };
    case 'llm.load.llama.kCacheQuantizationType':
      return { cacheK: textOf(value) };
    case 'llm.load.llama.vCacheQuantizationType':
      return { cacheV: textOf(value) };
    case 'llm.load.llama.speculativeDecoding.draftMtp':
      return { draft: value === true ? model.draft || 3 : null };
    case 'llm.load.llama.speculativeDecoding.draftMaxTokens':
      return model.draft == null ? {} : { draft: wholeOf(value) };
    case 'llm.prediction.reasoning.budgetTokens':
      return { thinking: wholeOf(value) };
    case 'llm.prediction.temperature':
      return { temperature: numberOf(value) };
    case 'llm.prediction.topPSampling':
      return { topP: numberOf(value) };
    case 'llm.prediction.topKSampling':
      return { topK: wholeOf(value) };
    case 'llm.prediction.minPSampling':
      return { minP: numberOf(value) };
    case 'llm.prediction.repeatPenalty':
      return { repeatPenalty: numberOf(value) };
    default:
      return {};
  }
}
