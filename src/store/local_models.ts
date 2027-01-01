// Models that run on the person's own PC: how each one runs, and how `llama-server` is started on one. Faber never ships the
// engine: it uses the one the person points at, the one they asked it to bring from its source (`local_models/pc.ts`), or the
// one LM Studio already installed.

import { statSync } from 'node:fs';
import path from 'node:path';
import { AGENT_MARK } from '../core/proc.ts';
import { byteLength, isSpace, takeChars, trim } from '../lib/text.ts';
import type { Choice, Effort } from '../shared/model.ts';
import type { LocalChoice } from '../shared/engine.ts';
import type { LocalMeasured, LocalModel, LocalPc, RemoteFile, SavedDownload } from '../shared/store.ts';
import { sanitizeArchivePath } from './install.ts';
import { BASALT, isPack, packArguments, packExtraOk } from './local_models/basalt.ts';
import { type Header, MIN_CONTEXT } from './local_models/gguf.ts';
import { type Runner, SERVER } from './local_models/pc.ts';

export const MAX_MODELS = 30;
export const MAX_CONTEXT = 1_048_576;
const DEFAULT_CONTEXT = 65_536;
/** What Faber sets by itself, never the person's extra words. Then what would give the server tools of its own, outside Faber's
 * permissions; hand the conversation to another PC, fetch a model from an address or load one this entry does not name; or write
 * the conversation to a file. */
const OWN_FLAGS = new Set([
  '--host',
  '--port',
  '--api-key',
  '--api-key-file',
  '--alias',
  '-a',
  '--model',
  '-m',
  '--reuse-port',
  '--tools',
  '--agent',
  '-ag',
  '--ui-agent',
  '--mcp-servers-config',
  '--mcp-servers-json',
  '--ui-mcp-proxy',
  '--webui-mcp-proxy',
  '--allow-unauthenticated-tools',
  '--rpc',
  '--hf-repo',
  '-hf',
  '-hfr',
  '--hf-repo-draft',
  '-hfd',
  '-hfrd',
  '--spec-draft-hf',
  '--model-url',
  '-mu',
  '--mmproj-url',
  '-mmu',
  '--docker-repo',
  '-dr',
  '--models-dir',
  '--models-preset',
  '--log-file',
]);
const CACHE_TYPES = new Set(['f32', 'f16', 'bf16', 'q8_0', 'q4_0']);

/** Seconds one step of an agent takes: it reads what a tool answered and writes a few lines. */
export const stepOf = (measured: LocalMeasured): number => 2000 / Math.max(measured.read, 0.01) + 500 / Math.max(measured.write, 0.01);

// ---- One model ----

/** A new entry for `file`, named after it. */
export const modelOf = (file: string, id: string): LocalModel => ({ id, name: shownName(file), file, context: DEFAULT_CONTEXT, parallel: 1, idleMinutes: 10, extra: '' });

/** `file` with the settings that suit it and this PC: a context an agent can work in, half the memory for it, and the guesses a
 * model made for them can do. */
export function suited(file: string, id: string, header: Header, pc: LocalPc): LocalModel {
  // Outside a mixture of experts the conversation and the model share the card alone.
  const context = header.experts || pc.graphics >= 15_000 ? DEFAULT_CONTEXT : DEFAULT_CONTEXT / 2;
  return {
    ...modelOf(file, id),
    context: Math.max(Math.min(context, header.context ?? context), MIN_CONTEXT),
    cacheK: 'q8_0',
    cacheV: 'q8_0',
    ...(header.drafts && { draft: 3 }),
  };
}

type Loose<T> = T | null | undefined;
const within = (value: Loose<number>, least: number, most: number): boolean => value == null || (value >= least && value <= most);
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];
/** The levels Basalt's models tell apart: to them "medium" is "high" and "max" is "xhigh". */
const PACK_EFFORTS: readonly Effort[] = ['low', 'high', 'xhigh'];
const cacheOk = (kind: Loose<string>): boolean => kind == null || CACHE_TYPES.has(kind);

/** The model with its name cut, or the error key of the first value the engine would refuse or that would leave the agent
 * without room. */
export function checked(given: LocalModel): { model: LocalModel } | { error: string } {
  const model = { ...given, name: takeChars(trim(given.name), 60) };
  if (model.id === '' || model.name === '') return { error: 'error.localModel.name' };
  if (!isModel(model.file)) return { error: 'error.localModel.file' };
  const fits =
    within(model.context, MIN_CONTEXT, MAX_CONTEXT) &&
    within(model.parallel, 1, 8) &&
    within(model.threads, 1, 256) &&
    within(model.batch, 32, 8192) &&
    within(model.checkpoints, 0, 128) &&
    within(model.draft, 0, 16) &&
    within(model.idleMinutes, 0, 1440) &&
    within(model.temperature, 0, 2) &&
    within(model.repeatPenalty, 0.5, 2) &&
    within(model.topP, 0, 1) &&
    within(model.minP, 0, 1) &&
    cacheOk(model.cacheK) &&
    cacheOk(model.cacheV) &&
    (model.effort == null || EFFORTS.some((level) => level === model.effort));
  if (!fits) return { error: 'error.localModel.value' };
  // Where it listens, its key and its name are Faber's: another address would open the model to the network.
  // The engine reads `--api_key` as `--api-key`.
  const own = (word: string): boolean => OWN_FLAGS.has((word.split('=')[0] ?? '').replaceAll('_', '-'));
  const extra = wordsOf(model.extra);
  if (isPack(model.file) && !packExtraOk(extra)) return { error: 'error.localModel.extraPack' };
  if (byteLength(model.extra) > 2000 || extra.some(own)) return { error: 'error.localModel.extra' };
  return { model };
}

/** The levels a person can choose from, least first; none for a model told not to think, or whose engine tells none apart. */
export const effortsOf = (model: LocalModel | undefined): readonly Effort[] => {
  if (!model || model.thinking === 0) return [];
  return isPack(model.file) ? PACK_EFFORTS : EFFORTS.filter((level) => model.efforts?.includes(level));
};
/** How hard the model thinks: as the conversation asks where that is one of its levels, else as its own setting says. A
 * conversation from before the levels were offered keeps "medium", which the first engine's models do not have. */
export const effortOf = (model: LocalModel | undefined, asked?: string | null): Effort | undefined => {
  const levels = effortsOf(model);
  const set = [asked, model?.effort].find((one) => levels.some((level) => level === one));
  // Unasked, the CLI says "high" in every request; an engine without that level would refuse it.
  return (set as Effort | undefined) ?? (levels.includes('high') ? 'high' : levels.at(-1));
};
/** The effort a conversation asks of a model on this PC: only the person's own pick in it, never what Faber falls back to. */
export const askedOf = (choice: Choice | undefined, effort: Effort): Effort | undefined => (choice?.vendor === 'local' ? (choice.effort ?? undefined) : effort);
/** The model as the picker shows it. */
export const choiceOf = (model: LocalModel): LocalChoice => {
  const effort = effortOf(model);
  return { id: model.id, name: model.name, context: model.context, ...(effort && { efforts: [...effortsOf(model)], effort }) };
};
/** Whether the model's engine starts able to read pictures. */
export function readsPictures(model: LocalModel): boolean {
  const args = argumentsOf(model, 0);
  if (!isPack(model.file)) return args.some((word) => /^(--mmproj|-mm)(=|$)/.test(word));
  // The last one counts: the person's own words come after Faber's.
  const said = args.flatMap((word, i) => (word === '--vision' ? [args[i + 1] ?? ''] : word.startsWith('--vision=') ? [word.slice(9)] : [])).at(-1);
  return said !== undefined && said !== 'off';
}

/** The command line of the model's engine, on this PC only. The key travels in the environment (`environment`) or, for the engine
 * that only reads one, in `keyFile`: a list of processes shows neither. `saved`: `packArguments`. */
export function argumentsOf(model: LocalModel, port: number, keyFile = '', saved?: string): string[] {
  if (isPack(model.file)) return packArguments(model, port, keyFile, wordsOf(model.extra), saved);
  const draft = model.draft ? model.draft : null;
  const fields: readonly (readonly [flag: string, value: Loose<string | number>])[] = [
    ['--model', model.file],
    ['--port', port],
    ['--ctx-size', model.context],
    ['--parallel', model.parallel],
    ['--reasoning-budget', model.thinking],
    ['--sleep-idle-seconds', model.idleMinutes > 0 ? model.idleMinutes * 60 : null],
    ['--gpu-layers', model.gpuLayers],
    ['--n-cpu-moe', model.expertCache ? null : model.cpuExperts],
    ['--threads', model.threads],
    ['--batch-size', model.batch],
    ['--ubatch-size', model.batch],
    ['--cache-type-k', model.cacheK],
    ['--cache-type-v', model.cacheV],
    ['--ctx-checkpoints', model.checkpoints],
    ['--spec-type', draft === null ? null : 'draft-mtp'],
    ['--spec-draft-n-max', draft],
    ['--temp', model.temperature],
    ['--top-p', model.topP],
    ['--top-k', model.topK],
    ['--min-p', model.minP],
    ['--repeat-penalty', model.repeatPenalty],
  ];
  return [
    '--alias', model.id, '--host', '127.0.0.1', '--jinja', '--no-ui',
    ...fields.flatMap(([flag, value]) => (value == null ? [] : [flag, String(value)])),
    ...(model.expertCache ? ['--cpu-moe', '--moe-cache-fit'] : []),
    // Without it each conversation gets a fraction of the context instead of sharing the whole.
    ...(model.parallel > 1 ? ['--kv-unified'] : []),
    // Last, so the person's own words win over the fields.
    ...wordsOf(model.extra),
  ];
}

/** `extra` cut into words, a quoted one kept whole. */
function wordsOf(extra: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let quoted = false;
  for (const c of extra) {
    if (c === '"') {
      quoted = !quoted;
      word ??= '';
    } else if (!quoted && isSpace(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  return word === null ? words : [...words, word];
}

// ---- What the two programs get in their environment ----

/** The changes to a process's environment; null takes a name away. */
export type Changes = Readonly<Record<string, string | null>>;

const without = (names: readonly string[], unwanted: RegExp): Record<string, null> => Object.fromEntries(names.filter((name) => unwanted.test(name)).map((name) => [name, null]));

/** What the server's process gets on top of Faber's environment: its key and the folders of its libraries. `inherited`: the names
 * set there. The engine reads every flag from a `LLAMA_*` name too, so what `OWN_FLAGS` refuses would come in that way: tools of
 * its own, another PC to work on, a file of keys; and part of Basalt is Python, which loads what `PYTHON*` names. The person's accounts are nothing to it either. */
export function environment(runner: Runner, key: string, search: string | undefined, inherited: readonly string[] = []): Changes {
  const folders = [...runner.libraries, ...(search === undefined ? [] : [search])];
  return { ...without(inherited, /^((LLAMA|BASALT|ANTHROPIC|CLAUDE|OPENAI|CODEX|GEMINI|GOOGLE|HF|HUGGING_?FACE)_|PYTHON)/i), ...(!namesBasalt(runner.program) && { LLAMA_API_KEY: key }), PATH: folders.join(path.delimiter) };
}

/** Each of these sends the conversation somewhere else, or something of the person's to the server. */
const ELSEWHERE = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_USE_GATEWAY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
  'CLAUDE_CODE_SUBAGENT_MODEL_FORCE',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_UNIX_SOCKET',
  // The CLI's own reports, with the words of the conversation when the person asked for them.
  'CLAUDE_CODE_ENABLE_TELEMETRY',
  'CLAUDE_CODE_ENHANCED_TELEMETRY_BETA',
  'ENABLE_ENHANCED_TELEMETRY_BETA',
  'ENABLE_BETA_TRACING_DETAILED',
  'BETA_TRACING_ENDPOINT',
  'CLAUDE_CODE_PROPAGATE_TRACEPARENT',
] as const;
/** The settings of those reports, and every setting of the maker's own: another account, address or model. A name for each. */
const PERSONS = /^((CLAUDE_CODE_)?OTEL|ANTHROPIC)_/i;

const clamp = (value: number, least: number, most: number): number => Math.min(Math.max(Math.floor(value), least), most);

/**
 * How the agent's program shares out a context: what it is told the window is, the longest answer and the most one tool may bring
 * in. Its own numbers are for windows of 200K and more. It sums a conversation up when the longest answer (20,000 counted at most)
 * and 13,000 tokens more no longer fit: half of 64K, and all of 32K, where it stopped after a few files. A file of 25,000 tokens
 * filled what was left again right after each summary, and at the third time it gives up (2.1.357, 2026-12-23).
 */
const roomOf = (context: number): { window: number; answer: number; tool: number } => ({
  // On a small context a quarter is spare enough, because `tool` keeps what arrives small.
  window: context + Math.max(13_000 - Math.floor(context / 4), 0),
  answer: clamp(context / 6, 4_096, 20_000),
  tool: clamp(context / 8, 2_048, 12_000),
});

/**
 * What the agent's process gets so that its requests go to the server on `port`. The token is always set: with the address alone
 * the CLI would send the person's own sign-in there. `direct` is what the person already keeps away from their proxy: the CLI has
 * no exception for this PC, so a proxy would read the whole conversation. `inherited`: the names set in Faber's own environment.
 */
export function agentEnvironment(model: LocalModel, port: number, key: string, direct?: string, inherited: readonly string[] = []): Changes {
  const near = direct ? `${direct},127.0.0.1` : '127.0.0.1';
  const room = roomOf(model.context);
  return {
    // First: of two spellings of a name the last counts.
    ...without(inherited, PERSONS),
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    ANTHROPIC_AUTH_TOKEN: key,
    // Unset, a key the CLI saved for a paid account would travel beside the token.
    ANTHROPIC_API_KEY: key,
    NO_PROXY: near,
    no_proxy: near,
    // The CLI's own configuration may name another address or provider: here they do not count (checked 2026-12-22).
    CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1',
    CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(room.window),
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(room.answer),
    // A longer file comes in pages, and the program says how to ask for the next one.
    CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS: String(room.tool),
    MAX_MCP_OUTPUT_TOKENS: String(room.tool),
    // In letters, about three to a token of code.
    BASH_MAX_OUTPUT_LENGTH: String(Math.min(room.tool * 3, 30_000)),
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    // The first read of a long conversation takes minutes on a home PC.
    API_TIMEOUT_MS: '3600000',
    // Its other limit, five minutes without a byte: a request that waits for another conversation's long answer gets none, was cut
    // and went to the end of the line again, eight times before the reply failed (2.1.357, 2026-12-31).
    API_FORCE_IDLE_TIMEOUT: '0',
    // Tools found on demand need the maker's own servers.
    ENABLE_TOOL_SEARCH: 'false',
    ...Object.fromEntries(ELSEWHERE.map((name) => [name, null])),
    // Every family name the CLI may reach for by itself is this same model.
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model.id,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model.id,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model.id,
    ANTHROPIC_DEFAULT_FABLE_MODEL: model.id,
    ANTHROPIC_SMALL_FAST_MODEL: model.id,
    CLAUDE_CODE_SUBAGENT_MODEL: model.id,
  };
}

/**
 * What a Faber started by an agent of a model on this PC found in its environment of what that agent was given. Its own CLIs
 * would talk to that model, with its key, in the place of the person's account. What the person keeps away from their proxy stays:
 * it holds their own list.
 */
export function leftOfAgent(env: Readonly<Record<string, string | undefined>>): string[] {
  const local = env['CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST'] === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(env['ANTHROPIC_BASE_URL'] ?? '');
  if (env[AGENT_MARK] === undefined || !local) return [];
  const given = Object.entries(agentEnvironment(modelOf('', ''), 0, ''));
  return given.flatMap(([name, value]) => (value === null || name.toLowerCase() === 'no_proxy' ? [] : [name]));
}

// ---- Files ----

const isFile = (file: string): boolean => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Which part of a split model a file name is, and of how many: 2 and 3 for `x-00002-of-00003.gguf`. */
const partsOf = (name: string): { part: number; total: number } | null => {
  const found = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(name);
  return found ? { part: Number(found[1]), total: Number(found[2]) } : null;
};

/** A file one of the engines can open: Basalt's own, or for `llama-server` GGUF, the first part when the model is split, and not the add-on that only reads pictures. */
export function isModel(file: string): boolean {
  if (isPack(file)) return isFile(file);
  const name = path.basename(file).toLowerCase();
  return name.endsWith('.gguf') && !name.startsWith('mmproj') && (partsOf(name)?.part ?? 1) === 1 && isFile(file);
}

/** Whether the person pointed at the engine itself. */
export const isEngine = (program: string): boolean => path.basename(program).toLowerCase() === SERVER && isFile(program);
export const isBasalt = (program: string): boolean => namesBasalt(program) && isFile(program);
const namesBasalt = (program: string): boolean => path.basename(program).toLowerCase() === BASALT;

/** The files of a model on this disk: itself, and the parts beside its first one. */
export function filesOf(first: string): string[] {
  const name = path.basename(first);
  const split = partsOf(name);
  if (split?.part !== 1) return [first];
  const stem = name.slice(0, -'00001-of-00002.gguf'.length);
  const ending = name.slice(-'-of-00002.gguf'.length);
  return Array.from({ length: split.total }, (_, n) => path.join(path.dirname(first), `${stem}${String(n + 1).padStart(5, '0')}${ending}`));
}

/** The folders above a file, nearest first, by name. */
export const foldersAbove = (file: string): string[] =>
  path.dirname(path.normalize(file)).split(path.sep).filter((name) => name !== '' && name !== '.' && !name.endsWith(':')).reverse();

/** The file's name without its extension, its part numbers and how it was compressed. */
export function shownName(file: string): string {
  const name = path.parse(file).name;
  const whole = partsOf(`${name}.gguf`) ? name.slice(0, -'-00001-of-00002'.length) : name;
  const cut = [whole.lastIndexOf('-UD-'), whole.lastIndexOf('-Q')].find((at) => at >= 0);
  const bare = whole.slice(0, cut);
  // A changed model keeps the original's file name: its folder says which one it is.
  const changed = foldersAbove(file).slice(0, 3).some((folder) => folder.toLowerCase().includes('abliterated'));
  return changed && !bare.toLowerCase().includes('abliterated') ? `${bare} abliterated` : bare;
}

// ---- Downloads ----

export const sizeOf = (download: SavedDownload): number => download.files.reduce((sum, file) => sum + file.size, 0);

/** Where a file ends up. A path that would leave the folder has no place. */
export function placeOf(download: SavedDownload, file: RemoteFile): string | null {
  try {
    return path.join(download.folder, sanitizeArchivePath(file.path));
  } catch {
    return null;
  }
}

/** Where it waits until all of them are here and checked. Its digest is in the name: when the site changes a file, the new one
 * never goes on from the old one's bytes, which may be a link to a model the person has. */
export function partOf(download: SavedDownload, file: RemoteFile): string | null {
  const place = placeOf(download, file);
  return place === null ? null : `${place}.${file.sha256.replace(/[^0-9a-f]/gi, '').slice(0, 8)}.part`;
}

const lengthOf = (file: string | null): number | null => {
  try {
    return file === null ? null : statSync(file).size;
  } catch {
    return null;
  }
};
/** The bytes already on the disk. */
export const arrived = (download: SavedDownload): number =>
  download.files.reduce((sum, file) => sum + Math.min(lengthOf(placeOf(download, file)) ?? lengthOf(partOf(download, file)) ?? 0, file.size), 0);
