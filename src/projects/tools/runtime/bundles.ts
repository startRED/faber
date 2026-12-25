// What each runtime brings besides its own release: models, wheels for each system and the digest of every file those wheels
// install. Only addresses and digests ship with Faber.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { bool, type Codec, list, map, req, str, struct, u64 } from '../../../shared/codec/codec.ts';
import { decode } from '../../../shared/codec/json.ts';
import type { ToolItem } from '../../../shared/projects.ts';
import { isComputer } from '../kits/store.ts';

export interface Asset {
  source: string;
  sha256: string;
  size: number;
  /** Where it goes, under the runtime's folder. */
  path: string;
}
export interface Platform {
  lock: string;
  wheels: Asset[];
}
export interface Bundle {
  platforms: Record<string, Platform>;
  assets: Asset[];
  /** Whether the release itself is an archive that is unpacked into `payload`. */
  unpack: boolean;
  entry: string;
}
const strict = { strict: true };
const asset = struct<Asset>({ source: req(str), sha256: req(str), size: req(u64), path: req(str) }, strict);
const platform = struct<Platform>({ lock: req(str), wheels: req(list(asset)) }, strict);
const bundle = struct<Bundle>({ platforms: req(map(platform) as Codec<Record<string, Platform>>), assets: req(list(asset)), unpack: req(bool), entry: req(str) }, strict);
const beside = (name: string): string => join(import.meta.dirname, name);

let read: Record<string, Bundle> | undefined;
export const bundles = (): Record<string, Bundle> => (read ??= decode(map(bundle) as Codec<Record<string, Bundle>>, readFileSync(beside('bundles.json'), 'utf8')));
export const bundleOf = ({ id }: Pick<ToolItem, 'id'>): Bundle | undefined => (Object.hasOwn(bundles(), id) ? bundles()[id] : undefined);

const SYSTEMS: Readonly<Record<string, string>> = { win32: 'windows', darwin: 'macos', linux: 'linux' };
export const system = (): string => SYSTEMS[process.platform] ?? process.platform;
export const platformOf = (own: Bundle | undefined): Platform | undefined => (own && Object.hasOwn(own.platforms, system()) ? own.platforms[system()] : undefined);

/** The object that starts at `from`. A brace inside a file's name does not end it. */
function objectAt(text: Buffer, from: number): Buffer {
  let quoted = false;
  for (let at = from; at < text.length; at++) {
    const byte = text[at];
    if (quoted && byte === 0x5c) at++;
    else if (byte === 0x22) quoted = !quoted;
    else if (byte === 0x7d && !quoted) return text.subarray(from, at + 1);
  }
  throw new Error('The wheel index is cut');
}
/** The files each of these wheels installs, by its digest, with the digest of each file. Nothing for a wheel that is not in
 * the index. The index is 7 MB, so it is read when asked and not kept, and the engine answers others between two steps: one
 * wheel may be 1.3 MB of it. */
export async function wheelFiles(hashes: readonly string[]): Promise<(Record<string, string> | undefined)[]> {
  const text = await readFile(beside('wheel-files.json'));
  const found: (Record<string, string> | undefined)[] = [];
  for (const hash of hashes) {
    await breathe();
    const at = text.indexOf(`"${hash}": {`);
    const own = at < 0 ? undefined : objectAt(text, at + hash.length + 4);
    await breathe();
    found.push(own && (JSON.parse(own.toString('utf8')) as Record<string, string>));
  }
  return found;
}

const script = async (name: string): Promise<string> => (await readFile(beside(name), 'utf8')).replaceAll('\r\n', '\n');
/** The programs Faber writes beside a Python runtime: how it starts, and the limits around the control of the computer. */
export async function launchFiles(item: ToolItem): Promise<Record<string, string>> {
  return isComputer(item) ? { 'run.py': await script('computer-launch.py'), 'guard.py': await script('computer-guard.py') } : { 'run.py': await script('audio-launch.py') };
}
