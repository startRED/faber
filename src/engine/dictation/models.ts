// The speech models: which exist, which fits this PC, and their files, each pinned by size and digest.
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '../../lib/ids.ts';
import { Fail } from '../../shared/failure.ts';
import { digestOf, downloadWith, isWriteFailure, type Reach, writeFailure } from '../../store/install/download.ts';
import { loopbackOrigin } from '../../store/install.ts';

export interface ModelFile {
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
}
export interface Model {
  readonly id: string;
  readonly rank: number;
  readonly revision: string;
  /** Empty for the model the kit brings with it. */
  readonly files: readonly ModelFile[];
}

const file = (name: string, sha256: string, size: number): ModelFile => ({ name, sha256, size });
const TOKENIZER = file('tokenizer.json', 'fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab', 2203239);
const VOCABULARY = file('vocabulary.txt', '34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913', 459861);
export const MODELS: readonly Model[] = [
  { id: 'tiny', rank: 0, revision: '', files: [] },
  { id: 'base', rank: 1, revision: 'ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66', files: [file('config.json', '56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a', 2309), file('model.bin', 'd01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9', 145217532), TOKENIZER, VOCABULARY] },
  { id: 'small', rank: 2, revision: '536b0662742c02347bc0e980a01041f333bce120', files: [file('config.json', 'b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828', 2370), file('model.bin', '3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671', 483546902), TOKENIZER, VOCABULARY] },
  { id: 'medium', rank: 3, revision: '08e178d48790749d25932bbc082711ddcfdfbc4f', files: [file('config.json', '3622a2ddc41ec0e0fd4e68c13c6830f03b90c38d89aaad184de02c8c642cf807', 2257), file('model.bin', '9b45e1009dcc4ab601eff815b61d80e60ce3fd8c74c1a14f4a282258286b51ae', 1527906378), TOKENIZER, VOCABULARY] },
];
export const find = (id: string): Model | undefined => MODELS.find((m) => m.id === id);
export const downloadSize = (model: Model): number => model.files.reduce((sum, f) => sum + f.size, 0);
export const url = (model: Model, one: ModelFile): string => `https://huggingface.co/Systran/faster-whisper-${model.id}/resolve/${model.revision}/${one.name}`;
export const modelDir = (data: string, model: Model): string => join(data, 'dictation', 'models', model.id);

export function recommended(cores: number, freeMb: number, language: string): string {
  if (cores >= 4 && freeMb >= 3_000) return 'small';
  if (cores >= 2 && freeMb >= 1_500) return language === 'en' ? 'base' : 'small';
  return 'tiny';
}
export const belowFloor = (model: Model, language: string): boolean => language !== 'en' && model.rank < 2;
export function choose(preferred: string | undefined, installed: readonly string[], cores: number, freeMb: number, language: string): Model | undefined {
  const has = (m: Model): boolean => installed.includes(m.id);
  const own = preferred === undefined ? undefined : find(preferred);
  if (own && has(own)) return own;
  const rank = find(recommended(cores, freeMb, language))?.rank ?? 0;
  const ceiling = language === 'en' || cores < 2 ? rank : Math.max(rank, 2);
  const there = MODELS.filter(has);
  return there.filter((m) => m.rank <= ceiling).at(-1) ?? there[0];
}

const STAMP = '.verified';
/** What the stamp says of files that have their pinned sizes; throws otherwise. */
async function fingerprint(dir: string, model: Model): Promise<string> {
  let out = '';
  for (const one of model.files) {
    const meta = await lstat(join(dir, one.name));
    if (!meta.isFile() || meta.size !== one.size) throw new Error('not the pinned file');
    out += `${one.name} ${one.sha256} ${Math.floor(meta.mtimeMs)}\n`;
  }
  return out;
}

/** The files are there and are the pinned ones; they are hashed once, until their size or time changes. */
export async function installed(data: string, model: Model): Promise<boolean> {
  if (model.files.length === 0) return false;
  const dir = modelDir(data, model);
  const now = await fingerprint(dir, model).catch(() => undefined);
  if (now === undefined) return false;
  if ((await readFile(join(dir, STAMP), 'utf8').catch(() => '')) === now) return true;
  for (const one of model.files) {
    if ((await digestOf(join(dir, one.name)).catch(() => '')) !== one.sha256) return false;
  }
  await writeFile(join(dir, STAMP), now).catch(() => {});
  return true;
}

export async function remove(data: string, model: Model): Promise<void> {
  if (model.files.length > 0) await rm(modelDir(data, model), { recursive: true, force: true });
}

export async function sweepStaging(data: string, olderThanMs: number): Promise<void> {
  const parent = join(data, 'dictation', 'models');
  for (const entry of await readdir(parent, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !entry.name.startsWith('.staging-')) continue;
    const meta = await stat(join(parent, entry.name)).catch(() => undefined);
    if (meta && Date.now() - meta.mtimeMs >= olderThanMs) await rm(join(parent, entry.name), { recursive: true, force: true }).catch(() => {});
  }
}

export type Download = typeof downloadWith;
/** A download that stops at the pinned size, so no answer fills the disk. */
const limited = (limit: number) => async (path: string) => {
  const out = await open(path, 'w');
  let left = limit;
  return {
    async write(bytes: Uint8Array): Promise<void> {
      if (bytes.length > left) throw writeFailure(new Error('the file is larger than its pin'));
      left -= bytes.length;
      await out.writeFile(bytes);
    },
    close: () => out.close(),
  };
};

export async function install(data: string, model: Model, version: string, source: string | undefined, download: Download = downloadWith): Promise<void> {
  if (model.files.length === 0) return;
  const failed = (): Fail => new Fail('error.dictation.download');
  const origin = source === undefined ? null : loopbackOrigin(source);
  if (source !== undefined && origin === null) throw new Fail('error.tools.host');
  const parent = join(data, 'dictation', 'models');
  await mkdir(parent, { recursive: true }).catch(() => Promise.reject(failed()));
  await sweepStaging(data, 24 * 3600_000);
  const staging = join(parent, `.staging-${newId().replaceAll('-', '')}`);
  await mkdir(staging).catch(() => Promise.reject(failed()));
  const reach: Reach = { version, loopback: origin };
  try {
    for (const one of model.files) {
      const path = join(staging, one.name);
      const hash = await download(origin === null ? url(model, one) : `${origin}/${one.name}`, path, reach, limited(one.size)).catch((e: unknown) => {
        throw new Fail(isWriteFailure(e) ? 'error.tools.space' : 'error.dictation.download');
      });
      const size = await stat(path).then((s) => s.size, () => -1);
      if (hash !== one.sha256 || size !== one.size) throw new Fail('error.tools.digest');
    }
    const target = modelDir(data, model);
    await remove(data, model);
    await rename(staging, target);
    await writeFile(join(target, STAMP), await fingerprint(target, model));
  } catch (e) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw e instanceof Fail ? e : failed();
  }
}
