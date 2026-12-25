// Archives built by hand, as GitHub and the npm registry send them, and a network that answers only what a test scripted.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';
import { revision } from '../../../../src/lib/ids.ts';
import { folderDigest } from '../../../../src/projects/tools/kits/files.ts';
import { partDigest } from '../../../../src/projects/tools/plugins.ts';
import type { RuntimePorts } from '../../../../src/projects/tools/runtime.ts';
import { instructionsOf } from '../../../../src/projects/tools/runtime/words.ts';
import type { NpmPackage, PluginDefinition, PluginPart, ToolItem, ToolRuntime } from '../../../../src/shared/projects.ts';
import type { Reach } from '../../../../src/store/install.ts';

export type Files = readonly (readonly [name: string, body: string | Uint8Array])[];
export const SKILL = '---\nname: careful\ndescription: Be careful.\n---\nBe careful.';
export const COMMIT = '0123456789012345678901234567890123456789';

/** A ZIP. `bend` changes the record of one file; `mode` is what a Unix archiver says of it. */
export function zipOf(files: Files, { bend = () => {}, mode = () => 0 }: { bend?: (central: Buffer, name: string) => void; mode?: (name: string) => number } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const [name, body] of files) {
    const bytes = Buffer.from(body);
    const packed = deflateRawSync(bytes);
    const title = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(title.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(bytes), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(title.length, 28);
    central.writeUInt32LE((mode(name) << 16) >>> 0, 38);
    central.writeUInt32LE(at, 42);
    bend(central, name);
    locals.push(local, title, packed);
    centrals.push(central, title);
    at += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, list, end]);
}
/** A repository's archive as GitHub sends it: everything under one folder. */
export const repoZip = (files: Files): Buffer => zipOf(files.map(([name, body]) => [`repo-0123/${name}`, body]));

function tarred(name: string, body: string | Uint8Array, kind: string): Buffer {
  const bytes = Buffer.from(body);
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write('0000644\0', 100);
  header.write(`${bytes.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write('        ', 148);
  header.write(kind, 156);
  header.write('ustar\0', 257);
  header.write(`${header.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([header, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}
/** The records of a PAX header, as npm writes them: each says its own length first. */
export const paxOf = (records: Readonly<Record<string, string | number>>): string =>
  Object.entries(records).map(([key, value]) => {
    const rest = Buffer.byteLength(` ${key}=${value}\n`);
    let length = rest + 1;
    while (`${length}`.length + rest !== length) length = `${length}`.length + rest;
    return `${length} ${key}=${value}\n`;
  }).join('');
/** A `tar.gz`; the third word of a file is its kind, a plain file when absent. */
export const tarOf = (files: readonly (readonly [name: string, body: string | Uint8Array, kind?: string])[]): Buffer =>
  gzipSync(Buffer.concat([...files.map(([name, body, kind = '0']) => tarred(name, body, kind)), Buffer.alloc(1024)]));

export function put(folder: string, files: Files): void {
  for (const [name, body] of files) {
    const path = join(folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
}
/** The digest a catalog would pin for these files. */
export async function digestFor(dir: string, files: Files): Promise<string> {
  const folder = join(dir, `source-${randomUUID()}`);
  put(folder, files);
  return folderDigest(folder);
}
/** Writes an archive beside the test's files and answers where. */
export function saved(dir: string, bytes: Uint8Array): string {
  const path = join(dir, `archive-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, bytes);
  return path;
}

export interface Net extends Reach {
  /** The paths asked, in order. */
  readonly asked: string[];
  /** How each was asked to treat a redirect. */
  readonly redirects: (string | undefined)[];
}
/** Answers these paths of a loopback address and 404 for the rest; nothing leaves the test. */
export function net(answers: Readonly<Record<string, Uint8Array | (() => Response)>>, origin: string | null = 'http://127.0.0.1:9'): Net {
  const asked: string[] = [];
  const redirects: (string | undefined)[] = [];
  const request = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    asked.push(pathname);
    redirects.push(init?.redirect);
    const answer = answers[pathname];
    if (answer === undefined) return new Response('', { status: 404, statusText: 'Not Found' });
    return typeof answer === 'function' ? answer() : new Response(Buffer.from(answer));
  };
  return { version: '0.0.0-test', loopback: origin, request, asked, redirects };
}

/** A server of three packages, the last inside the second: the item and the archive of each address. */
export async function pinnedTree(dir: string, { scripts, leaf = [] }: { scripts?: unknown; leaf?: Files } = {}): Promise<{ item: ToolItem; archives: Record<string, Buffer> }> {
  const files: (readonly [string, string | Uint8Array])[] = [];
  const tree: NpmPackage[] = [];
  const archives: Record<string, Buffer> = {};
  for (const [path, name, dependencies, script] of [
    ['', '@scope/tree', { middle: '1.0.0' }, "module.exports = require('middle');"],
    ['node_modules/middle', 'middle', { '@scope/leaf': '1.0.0' }, "module.exports = require('@scope/leaf');"],
    ['node_modules/middle/node_modules/@scope/leaf', '@scope/leaf', {}, "module.exports = 'leaf';"],
  ] as const) {
    const last = name === '@scope/leaf';
    const manifest = JSON.stringify({ name, version: '1.0.0', main: 'run.js', dependencies, ...(last && scripts !== undefined ? { scripts } : {}) });
    const own: Files = [['package.json', manifest], ['run.js', script], ...(last ? leaf : [])];
    files.push(...own.map(([file, body]) => [path === '' ? file : `${path}/${file}`, body] as const));
    const address = `/${name}/-/${name.split('/').at(-1)}-1.0.0.tgz`;
    archives[address] = tarOf(own.map(([file, body]) => [`package/${file}`, body]));
    tree.push({ path, package: name, version: '1.0.0', integrity: integrityOf(archives[address]), url: `https://registry.npmjs.org${address}` });
  }
  const item: ToolItem = {
    id: 'measure', job: 'measure', tier: 'more', license: 'MIT', repo: 'fixture/tree', commit: '0123', path: '', digest: await digestFor(dir, files), chatSafe: false,
    server: { package: '@scope/tree', version: '1.0.0', entry: 'run.js', args: [], env: {}, tree },
  };
  return { item, archives };
}
export const integrityOf = (bytes: Uint8Array): string => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

export const PLUGIN_SKILL = '---\nname: careful\ndescription: Find the cause before changing code.\n---\nDebug carefully.\n';
export const COMMAND = '---\ndescription: Review the current change.\n---\nReview the current change within the session permissions.\n';
export const AGENT = '---\nname: reviewer\ndescription: Review a proposed change.\n---\nReview the change without editing files.\n';
export const PLUGIN: Files = [
  ['.claude-plugin/plugin.json', '{"name":"fixture","version":"1.0.0"}'],
  ['skills/careful/SKILL.md', PLUGIN_SKILL],
  ['commands/review.md', COMMAND],
  ['agents/reviewer.md', AGENT],
  ['mcp.json', '{"command":"npx","args":["-y","fixture-server@1.0.0"]}'],
];
/** The plugin's files with one changed or added. */
export const pluginWith = (name: string, body: string): Files => [...PLUGIN.filter(([path]) => path !== name), [name, body]];
export interface PluginFixture {
  definition: PluginDefinition;
  archive: string;
  packages: Map<string, string>;
}
/** A plugin of one part of each kind, pinned to the files given, whatever they say. */
export async function plugin(dir: string, files: Files = PLUGIN, metadata = '{}'): Promise<PluginFixture> {
  const source = join(dir, `plugin-${randomUUID()}`);
  put(source, files);
  const base = { id: 'fixture', job: 'debugging', tier: 'more', license: 'MIT', repo: 'owner/repo', commit: COMMIT, path: 'bundle', digest: await folderDigest(source), chatSafe: false } as const;
  const own: Files = [['run.js', "console.log('fixture')"], ['package.json', metadata]];
  const server: ToolItem = { ...base, id: 'server', path: '', digest: await digestFor(dir, own), server: { package: 'fixture-server', version: '1.0.0', entry: 'run.js', args: [], env: {} } };
  const part = async (id: string, kind: PluginPart['kind'], path: string, over: Partial<PluginPart> = {}): Promise<PluginPart> => ({ id, kind, path, digest: await partDigest(join(source, path)), ...over });
  const parts = [await part('careful', 'skill', 'skills/careful'), await part('review', 'command', 'commands/review.md'), await part('reviewer', 'agent', 'agents/reviewer.md'), await part('server', 'server', 'mcp.json', { server })];
  return {
    definition: { ...base, parts },
    archive: saved(dir, repoZip(files.map(([name, body]) => [`bundle/${name}`, body]))),
    packages: new Map([['server', saved(dir, tarOf(own.map(([name, body]) => [`package/${name}`, body])))]]),
  };
}

/** A runtime of one file that no bundle names, pinned to `payload`. */
export function audio(id: string, payload: string, runtime: Partial<ToolRuntime> = {}): ToolItem {
  const item: ToolItem = {
    id, job: 'audio', tier: 'recommended', license: 'MIT', repo: 'fixture/audio', commit: 'a'.repeat(40), path: '', digest: '', chatSafe: false,
    runtime: { kind: 'file', source: 'https://github.com/fixture/audio/releases/download/v1/audio.dat', sha256: revision(payload), size: Buffer.byteLength(payload), weights_license: 'MIT', capability: 'qa', command: 'payload/audio.dat', ...runtime },
  };
  const text = instructionsOf(item);
  return { ...item, digest: revision(`SKILL.md\0${Buffer.byteLength(text)}\0${text}`) };
}
/** Ports of an install that starts nothing: uv is never there and the drive has room. */
export const still: RuntimePorts = {
  uv: async () => undefined,
  start: () => Promise.reject(new Error('A unit test starts no program')),
  vram: () => Promise.resolve(null),
  space: () => Promise.resolve(Number.MAX_SAFE_INTEGER),
};
