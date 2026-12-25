// What a plugin's files may be. A plugin's instructions describe a task; one that changes what the agent may do, runs a
// program, reads outside the project or brings a part Faber never delivers is refused whole, at the install and at each check.
import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '../../../lib/json.ts';
import { asciiLower, isSpace, lines, trim, trimStart, withoutLast } from '../../../lib/text.ts';
import type { PluginDefinition, PluginPart, PluginPartKind, ToolItem } from '../../../shared/projects.ts';
import { frontLine, frontMatter, yamlNewlines } from '../../project_skills/front.ts';
import { folderDigest } from '../kits/files.ts';
import { portableName, portablePath, validId } from '../names.ts';
import { parsedJson } from '../npm/file.ts';
import { aliasOf, partDigest, validateDefinition } from '../plugins.ts';
import { extractPackage, extractSkill } from '../unpack.ts';

const unquoted = (text: string): string => withoutLast(trim(text).replace(/^['"]+/, ''), `'"`);
const BLOCK = new Set(['>', '>-', '>+', '|', '|-', '|+']);

/** A key of the front matter that changes what the agent may do on its own. A plain scan of the top-level keys; what an install
 * admits also passes the list of `prompt`. */
export function wideningKey(text: string): 'allowed-tools' | 'hooks' | undefined {
  const front = frontMatter(text)?.split('\n---')[0];
  const keys = lines(front ?? '').filter((line) => !/^[ \t]/.test(line)).map((line) => asciiLower(unquoted(line.split(':')[0]!)));
  return (['allowed-tools', 'hooks'] as const).find((key) => keys.includes(key));
}
/** Whether a body names, with `@path`, a file outside the project. */
function leavesProject(body: string): boolean {
  return body.split('@').slice(1).some((rest) => {
    const end = [...rest].findIndex(isSpace);
    const path = (end < 0 ? rest : [...rest].slice(0, end).join('')).replace(/^["'`(]+/, '');
    return /^[~/\\$%]/.test(path) || Buffer.from(path)[1] === 0x3a || path.split(/[/\\]/).includes('..');
  });
}
/** Claude Code runs `!` before a backtick span and a fenced block opened by "```!" when it loads a command or a skill; "~~~!"
 * is refused too, as no reader may treat it differently. */
const runsShell = (line: string): boolean => line.includes('!`') || line.includes('```!') || line.includes('~~~!');

const FIELDS: Readonly<Record<PluginPartKind, readonly string[]>> = {
  skill: ['name', 'description', 'license', 'compatibility', 'metadata'], agent: ['name', 'description'], command: ['description', 'argument-hint'], server: [],
};
function checkFront(front: string, kind: PluginPartKind): void {
  const keys = new Set<string>();
  let [closed, named, described, block] = [false, false, false, false];
  for (const line of lines(front)) {
    if ((closed = frontLine(line))) break;
    if (line === '' || trimStart(line).startsWith('#')) continue;
    if (/^[ \t]/.test(line)) {
      if (block) continue;
      throw new Error('Indented plugin metadata is not portable');
    }
    const at = line.indexOf(':');
    if (at < 0) throw new Error('Invalid plugin front matter');
    const [key, value] = [unquoted(line.slice(0, at)), unquoted(line.slice(at + 1))];
    if (keys.has(key)) throw new Error('Duplicate plugin instruction fields are not portable');
    keys.add(key);
    if (key === 'name' && validId(value)) named = true;
    if (key === 'description' && value !== '') described = true;
    block = key === 'description' && BLOCK.has(value);
    if (!FIELDS[kind].includes(key)) throw new Error(`Unsupported plugin instruction field: ${key}`);
  }
  if (!closed) throw new Error('Unclosed plugin front matter');
  if (kind === 'agent' && (!named || !described)) throw new Error('A plugin agent needs a valid name and description');
}
/** Throws unless a part's instructions only describe a task. */
export function checkPrompt(text: string, kind: PluginPartKind): void {
  const body = yamlNewlines(text.replace(/^\ufeff+/, ''));
  const key = wideningKey(body);
  if (key) throw new Error(`Plugin instructions set ${key}`);
  const front = frontMatter(body);
  if (front !== undefined) checkFront(front, kind);
  else if (kind === 'agent') throw new Error('A plugin agent needs a name and description');
  if (leavesProject(body)) throw new Error('Plugin instructions read a file outside the project');
  if (body.includes('${CLAUDE_PLUGIN_ROOT}') || body.includes('${CLAUDE_PLUGIN_DATA}') || runsShell(body)) throw new Error('Plugin instructions depend on native execution or a different plugin root');
}
/** The name the instructions give themselves. */
function instructionName(text: string): string | undefined {
  for (const line of lines(frontMatter(yamlNewlines(text.replace(/^\ufeff+/, ''))) ?? '')) {
    try {
      if (frontLine(line)) return undefined;
    } catch {
      return undefined;
    }
    const at = line.indexOf(':');
    if (/^[ \t]/.test(line) || at < 0 || unquoted(line.slice(0, at)) !== 'name') continue;
    const value = unquoted(line.slice(at + 1));
    return validId(value) ? value : undefined;
  }
  return undefined;
}

const MANIFEST_FIELDS = new Set(['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'skills', 'commands', 'agents', 'mcpServers']);
const REFERENCES: readonly (readonly [string, PluginPartKind])[] = [['skills', 'skill'], ['commands', 'command'], ['agents', 'agent'], ['mcpServers', 'server']];
/** The plugin's own manifest may name only the parts the catalog lists, and all of them. */
function checkManifest({ parts }: PluginDefinition, manifest: unknown): void {
  if (!isRecord(manifest)) throw new Error('Invalid plugin manifest');
  const unknown = Object.keys(manifest).find((key) => !MANIFEST_FIELDS.has(key));
  if (unknown !== undefined) throw new Error(`Unsupported native plugin field: ${unknown}`);
  for (const [field, kind] of REFERENCES) {
    if (!Object.hasOwn(manifest, field)) continue;
    const value = manifest[field];
    const said: unknown[] | undefined = typeof value === 'string' ? [value] : Array.isArray(value) ? value : undefined;
    if (!said) throw new Error('Embedded native plugin definitions are not portable');
    const paths = said.map((path) => {
      if (typeof path !== 'string') throw new Error('A plugin manifest has an unsupported part reference');
      return withoutLast(path.replace(/^\.\//, ''), '/');
    });
    const own = parts.filter((part) => part.kind === kind);
    const covers = (path: string, part: PluginPart): boolean => part.path === path || (kind !== 'server' && part.path.startsWith(`${path}/`));
    const right = paths.every((path) => portablePath(path) && own.some((part) => covers(path, part))) && own.every((part) => paths.some((path) => covers(path, part)));
    if (!right) throw new Error(`Plugin manifest ${field} includes parts the catalog cannot deliver`);
  }
}

/** Parts Claude Code would load from the plugin's root that Faber never delivers: refused, not dropped. */
const NATIVE = new Set(['bin', 'monitors', 'output-styles', 'workflows', 'settings.json', '.lsp.json']);
const PROGRAMS = new Set(['exe', 'dll', 'so', 'dylib', 'node', 'wasm', 'sh', 'bat', 'cmd', 'ps1']);
const SCRIPTS = new Set(['py', 'js', 'mjs', 'cjs']);
const kindOf = (path: string): PluginPartKind | undefined => {
  if (path === 'SKILL.md' || path.endsWith('/SKILL.md')) return 'skill';
  if (path.endsWith('.md')) return path.startsWith('commands/') ? 'command' : path.startsWith('agents/') ? 'agent' : undefined;
  return path === '.mcp.json' ? 'server' : undefined;
};
const text = (bytes: Uint8Array): string | undefined => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
};
const extensionOf = (path: string): string => asciiLower(extname(path).slice(1));

function checkFile(definition: PluginDefinition, path: string, bytes: Buffer): void {
  const kind = kindOf(path);
  const declared = (part: PluginPart): boolean => part.kind === kind && path === (kind === 'skill' ? `${part.path}/SKILL.md` : part.path);
  if (kind && !definition.parts.some(declared)) throw new Error(`The plugin has an undeclared native part: ${path}`);
  const names = asciiLower(path).split('/');
  if (names.includes('hooks')) throw new Error('Plugins with hooks cannot be delivered safely');
  if (NATIVE.has(names[0]!)) throw new Error(`The plugin has a native part Faber cannot deliver: ${path}`);
  const body = text(bytes);
  if (body === undefined) throw new Error('A plugin contains a binary file');
  const extension = extensionOf(path);
  if (body.startsWith('#!') || bytes.includes(0) || PROGRAMS.has(extension) || SCRIPTS.has(extension)) throw new Error('Plugins with shipped executable files are not portable');
  const key = extension === 'md' || extension === 'markdown' ? wideningKey(body) : undefined;
  if (key) throw new Error(`Plugin instructions set ${key}`);
  if (path === '.claude-plugin/plugin.json') checkManifest(definition, parsedJson(bytes));
  if (path.endsWith('package.json')) {
    const said = parsedJson(bytes);
    const scripts = isRecord(said) ? said.scripts : undefined;
    if (scripts !== undefined && (!isRecord(scripts) || Object.keys(scripts).length > 0)) throw new Error('Plugins with package scripts are not portable');
  }
}

/** A server part's file must describe exactly the pinned package, started by `npx`. */
function checkServer({ server: item }: PluginPart, bytes: Uint8Array): void {
  const server = item?.server;
  if (!server) throw new Error('Missing portable server');
  let record = parsedJson(bytes);
  if (!isRecord(record)) throw new Error('A server part must be its own stdio definition');
  if (Object.hasOwn(record, 'mcpServers')) {
    if (!isRecord(record.mcpServers)) throw new Error('Invalid plugin MCP definitions');
    const servers = Object.values(record.mcpServers);
    if (Object.keys(record).length !== 1 || servers.length !== 1) throw new Error('A server source must describe one checked portable server');
    record = servers[0];
  }
  if (!isRecord(record)) throw new Error('Invalid plugin MCP definition');
  const { command, args, env, type, ...rest } = record;
  const right = Object.keys(rest).length === 0 && (type === undefined || type === 'stdio') && command === 'npx' && isDeepStrictEqual(args, ['-y', `${server.package}@${server.version}`])
    && (env === undefined || isDeepStrictEqual({ ...(isRecord(env) ? env : { '': env }) }, { ...server.env }));
  if (!right) throw new Error('The plugin server definition is not the pinned portable package');
}
async function checkPart(part: PluginPart, source: string): Promise<void> {
  const path = join(source, part.path);
  if ((await partDigest(path)) !== part.digest) throw new Error(`The plugin part ${part.id} does not match the catalog`);
  if (part.kind === 'server') return checkServer(part, await readFile(path));
  if (part.kind !== 'skill' && (!part.path.endsWith('.md') || !(await stat(path)).isFile())) throw new Error('Plugin commands and agents must be plain Markdown files');
  const body = text(await readFile(part.kind === 'skill' ? join(path, 'SKILL.md') : path));
  if (body === undefined) throw new Error('A plugin part has no readable instructions');
  checkPrompt(body, part.kind);
  if (part.kind === 'command') return;
  const name = instructionName(body);
  if (part.kind === 'skill' && name === undefined) throw new Error('A plugin skill needs a portable name');
  if (name !== aliasOf(part)) throw new Error(`The plugin ${part.kind} name does not match its checked alias`);
}

/** The plain files under a folder, with `/` between the parts of each name. Throws for a link. */
async function filesUnder(root: string): Promise<string[]> {
  const files: string[] = [];
  const pending = [''];
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const rel = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) pending.push(rel);
      else if (entry.isFile()) files.push(rel);
      else throw new Error(`Not a plain file: ${rel}`);
    }
  }
  return files;
}
const folderAt = (path: string): Promise<boolean> => lstat(path).then((own) => own.isDirectory(), () => false);
async function checkSource(definition: PluginDefinition, source: string): Promise<void> {
  validateDefinition(definition);
  if (!(await folderAt(source))) throw new Error('The plugin source is not a plain folder');
  if ((await folderDigest(source)) !== definition.digest) throw new Error('The plugin source does not match the catalog');
  const seen = new Set<string>();
  for (const path of await filesUnder(source)) {
    if (!path.split('/').every(portableName) || seen.has(asciiLower(path))) throw new Error('A plugin source has an unsafe or duplicate name');
    seen.add(asciiLower(path));
    checkFile(definition, path, await readFile(join(source, path)));
  }
  for (const part of definition.parts) await checkPart(part, source);
}

const NEEDS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies', 'scripts'];
/** A plugin's server is one package of plain text: nothing to fetch, nothing to build, nothing native. */
async function checkPackage(item: ToolItem, folder: string): Promise<void> {
  if (!item.server) throw new Error('Missing plugin server package');
  const entry = await stat(join(folder, item.server.entry)).then((own) => own.isFile(), () => false);
  if ((await folderDigest(folder)) !== item.digest || !entry) throw new Error('The plugin server package does not match the catalog');
  for (const path of await filesUnder(folder)) {
    const bytes = await readFile(join(folder, path));
    if (bytes.includes(0) || text(bytes) === undefined || PROGRAMS.has(extensionOf(path))) throw new Error('A plugin server contains a binary or native executable');
  }
  const said = parsedJson(await readFile(join(folder, 'package.json')));
  const empty = (value: unknown): boolean => value === undefined || (isRecord(value) && Object.keys(value).length === 0);
  if (!isRecord(said) || !NEEDS.every((key) => empty(said[key]))) throw new Error('A plugin server must have no dependencies or lifecycle scripts');
}

const serversOf = ({ parts }: PluginDefinition): PluginPart[] => parts.filter(({ kind }) => kind === 'server');
/** Unpacks a plugin and each server's pinned package into `staging`, all of it checked. */
export async function extractPlugin(definition: PluginDefinition, archive: string, packages: ReadonlyMap<string, string>, staging: string): Promise<void> {
  validateDefinition(definition);
  const servers = serversOf(definition);
  if (packages.size !== servers.length || !servers.every(({ id }) => packages.has(id))) throw new Error('Each plugin server needs its pinned package');
  const source = join(staging, 'source');
  await extractSkill(archive, definition.path, source);
  await checkSource(definition, source);
  for (const part of servers) {
    const dest = join(staging, 'servers', part.id);
    await extractPackage(packages.get(part.id)!, dest);
    await checkPackage(part.server!, dest);
  }
}
/** Throws unless `folder` holds exactly the plugin's checked source and packages. */
export async function checkPlugin(definition: PluginDefinition, folder: string): Promise<void> {
  const servers = serversOf(definition);
  const holds = async (at: string, names: readonly string[]): Promise<boolean> => {
    const found = await readdir(at);
    return found.length === names.length && names.every((name) => found.includes(name));
  };
  if (!(await folderAt(folder))) throw new Error('The plugin is not a plain directory');
  if (!(await holds(folder, servers.length > 0 ? ['source', 'servers'] : ['source']))) throw new Error('Unexpected files beside the checked plugin source');
  await checkSource(definition, join(folder, 'source'));
  if (servers.length === 0) return;
  const packages = join(folder, 'servers');
  if (!(await folderAt(packages)) || !(await holds(packages, servers.map(({ id }) => id)))) throw new Error('Unexpected plugin server files');
  for (const part of servers) {
    if (!(await folderAt(join(packages, part.id)))) throw new Error('A plugin server is not a plain folder');
    await checkPackage(part.server!, join(packages, part.id));
  }
}
/** Checks the whole installed plugin again, before a session gets any part of it. `root` is the store that keeps it. */
export async function verifyDefinition(root: string, definition: PluginDefinition): Promise<boolean> {
  if (!(await folderAt(root)) || !(await folderAt(join(root, 'plugins')))) return false;
  return checkPlugin(definition, join(root, 'plugins', definition.id)).then(() => true, () => false);
}
