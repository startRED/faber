// The Python a runtime runs under. uv made it at the install, so no catalog pins its bytes: Faber writes down what it was, in a
// file named by its own digest that is kept outside the runtime's folder, and compares it before each use.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, readlink, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { asciiLower } from '../../../lib/text.ts';
import { revision } from '../../../lib/ids.ts';
import { codeOf, missing } from '../../../lib/files.ts';
import { openCatalogFile, renameNew } from '../../../native/index.ts';
import { byteOrder } from '../../../shared/codec/codec.ts';
import { decode, encode } from '../../../shared/codec/json.ts';
import { runtimeInterpreterPins } from '../../../shared/codec/projects.ts';
import type { RuntimeInterpreterPins, ToolItem } from '../../../shared/projects.ts';
import { digestOf } from '../../../store/install.ts';
import { plain } from '../../tool_inventory.ts';
import { isPin, portablePath } from '../names.ts';
import { Damaged, fileIs, type Integrity } from './walk.ts';
import { runtimeOf } from './words.ts';

const windows = process.platform === 'win32';
const BIN = windows ? 'Scripts' : 'bin';
const PROGRAM = 40 * 1024 * 1024;
type Pins = Record<string, string>;

/** What one program is: its length and digest, or where a link leads and the digest there. */
async function pinOf(path: string): Promise<string> {
  const link = (await lstat(path)).isSymbolicLink();
  const digest = async (): Promise<[number, string]> => {
    const own = await stat(path);
    if (!own.isFile() || own.size > PROGRAM) throw new Error('Invalid interpreter file');
    return [own.size, await digestOf(path)];
  };
  if (!link) return (await digest()).join(':');
  const target = await readlink(path);
  // The computer's own Python may be away or being updated: that is not damage to the runtime.
  const [, said] = await digest().catch((e: unknown) => {
    throw new Error('The linked interpreter cannot be read', { cause: e });
  });
  return `link:${target}:${said}`;
}
export async function interpreterNow(venv: string): Promise<Pins> {
  const pins: Pins = { 'pyvenv.cfg': await pinOf(join(venv, 'pyvenv.cfg')) };
  for (const own of await readdir(join(venv, BIN))) {
    const name = windows ? asciiLower(own) : own;
    if (name.startsWith('python') || name.endsWith('.dll')) pins[`${BIN}/${name}`] = await pinOf(join(venv, BIN, own));
  }
  if (Object.keys(pins).length < 2) throw new Error('Missing environment interpreter');
  return pins;
}

/** The folder of the records: in the store that holds the runtime, installed or still being made. */
async function registryOf(folder: string): Promise<string> {
  let store = folder;
  while (basename(store) !== 'tools' && dirname(store) !== store) store = dirname(store);
  const registry = join(basename(store) === 'tools' ? store : dirname(folder), 'runtime-pins');
  if ((await lstat(registry).catch(() => null)) && !(await plain(registry))?.isDirectory()) throw new Error('Invalid interpreter registry');
  return registry;
}
/** Writes down the interpreter uv just made. */
export async function recordInterpreter(folder: string, item: ToolItem): Promise<void> {
  const pins: RuntimeInterpreterPins = { id: item.id, commit: item.commit, source: runtimeOf(item).sha256, files: await interpreterNow(join(folder, '.venv')) };
  const bytes = Buffer.from(encode(runtimeInterpreterPins, pins));
  const digest = revision(bytes);
  const registry = await registryOf(folder);
  await mkdir(registry, { recursive: true });
  const target = join(registry, digest);
  const made = join(registry, `.tmp${randomUUID()}`);
  try {
    const file = await open(made, 'wx');
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await renameNew(made, target).catch(async (e: unknown) => {
      if (codeOf(e) !== 'AlreadyExists') throw e;
      if (!(await fileIs(target, digest, bytes.length))) await rename(made, target);
    });
  } finally {
    await rm(made, { force: true }).catch(() => {});
  }
  await writeFile(join(folder, 'interpreter.json'), digest);
}

const RECORD = 64 * 1024;
async function bytesOf(folder: string, name: string, most: number): Promise<Buffer> {
  using file = await openCatalogFile(folder, name);
  return file.read(0, most + 1);
}
/** The record a runtime names. The runtime's own folder may name one but never is one. */
async function recorded(folder: string, item: ToolItem): Promise<Pins> {
  const digest = (await bytesOf(folder, 'interpreter.json', 64)).toString('latin1');
  if (!isPin(digest)) throw new Damaged('Invalid interpreter receipt');
  const bytes = await bytesOf(await registryOf(folder), digest, RECORD);
  if (bytes.length > RECORD || revision(bytes) !== digest) throw new Damaged('Changed interpreter record');
  let pins: RuntimeInterpreterPins;
  try {
    pins = decode(runtimeInterpreterPins, bytes.toString('utf8'));
  } catch {
    throw new Damaged('Unreadable interpreter record');
  }
  if (pins.id !== item.id || pins.commit !== item.commit || pins.source !== item.runtime?.sha256 || !Object.keys(pins.files).every(portablePath)) throw new Damaged('Another interpreter record');
  return pins.files;
}
const isInvalid = (e: unknown): boolean => e instanceof Damaged || codeOf(e) === 'InvalidData';
/** The link a pin names, without the digest of what it leads to. */
const linkIn = (pin: string): string | undefined => (pin.startsWith('link:') ? pin.slice(0, pin.lastIndexOf(':')) : undefined);
/** Files Python loads on its own when they lie beside it. */
const LOADED = /(?:\.dll|\.pyd|\.so|\.zip|\._pth|\.pth)$/;

export async function interpreterState(folder: string, item: ToolItem): Promise<Integrity> {
  let pins: Pins;
  try {
    pins = await recorded(folder, item);
  } catch (e) {
    // A record that is gone, or a drive that is away, says nothing about the files.
    return isInvalid(e) ? 'tampered' : 'cannotCheck';
  }
  const venv = join(folder, '.venv');
  let now: Pins;
  try {
    now = await interpreterNow(venv);
  } catch (e) {
    return missing(e) ? 'tampered' : 'cannotCheck';
  }
  const names = Object.keys(pins).sort(byteOrder);
  const sameNames = Object.keys(now).length === names.length && names.every((name) => Object.hasOwn(now, name));
  if (!sameNames) return 'tampered';
  const changed = names.filter((name) => now[name] !== pins[name]);
  // The computer's own Python was updated: the same link, other bytes.
  if (changed.length > 0) return changed.every((name) => linkIn(now[name]!) !== undefined && linkIn(now[name]!) === linkIn(pins[name]!)) ? 'cannotCheck' : 'tampered';
  const beside = await readdir(join(venv, BIN)).catch(() => undefined);
  if (!beside) return 'cannotCheck';
  const known = new Set(names.map((name) => asciiLower(name)).flatMap((name) => (name.includes('/') ? [name.slice(name.lastIndexOf('/') + 1)] : [])));
  return beside.map(asciiLower).some((name) => LOADED.test(name) && !known.has(name)) ? 'tampered' : 'intact';
}
