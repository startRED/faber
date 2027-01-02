// What the person installed in a CLI itself and not in Faber: no session gets it (R652), and the Catalog lists it so they can
// bring a copy. Only names, first lines and how a server is started are read. A value that may be a secret never leaves this
// file: its name does, and the person writes it again. Every name and line here is somebody else's word, shown as text.
import { existsSync } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { FILL } from '../core/own_servers.ts';
import { takeChars, trim, words } from '../lib/text.ts';
import { byteOrder, parseJson } from '../shared/codec/codec.ts';
import { field, isRecord } from '../lib/json.ts';
import type { OwnServer, Vendor } from '../shared/model.ts';
import type { OutsideTool } from '../shared/projects.ts';
import { isTable, parseToml, type TomlValue } from '../store/project_rules/toml.ts';
import { claudeFolder } from './person_setup.ts';
import { frontValue } from './project_skills/front.ts';
import { startOf } from './tool_inventory.ts';

const FILE_BYTES = 16 * 1024 * 1024;
const HEAD_BYTES = 8 * 1024;
const MOST = 400;
const PROGRAMS = new Set(['.py', '.js', '.mjs', '.cjs', '.ts', '.sh', '.ps1', '.bat', '.cmd', '.exe', '.rb', '.pl', '.jar', '.dll', '.node', '.vbs', '.wsf', '.hta', '.psm1', '.pyw', '.msi', '.scr', '.com', '.lnk', '.php', '.go', '.rs']);

/** One of them, with what bringing it needs: where a skill is, or how a server starts. */
export interface Outside {
  readonly tool: Omit<OutsideTool, 'here'>;
  readonly path?: string;
  readonly server?: OwnServer;
}
interface Places {
  readonly claude: string | undefined;
  /** Claude Code's list of servers, beside its folder. */
  readonly claudeList: string | undefined;
  readonly codex: string;
  readonly home: string;
}
const placesOf = (home: string, env: NodeJS.ProcessEnv): Places => ({
  home,
  claude: claudeFolder(home, env),
  claudeList: env['CLAUDE_CONFIG_DIR'] ? join(env['CLAUDE_CONFIG_DIR'], '.claude.json') : join(home, '.claude.json'),
  codex: env['CODEX_HOME'] || join(home, '.codex'),
});
const textAt = async (path: string, limit = FILE_BYTES): Promise<string | undefined> => {
  const bytes = await startOf(path, limit).catch(() => undefined);
  return bytes && (limit === HEAD_BYTES || bytes.length <= limit) ? bytes.toString('utf8').replace(/^\ufeff/, '') : undefined;
};
const jsonAt = async (path: string): Promise<unknown> => {
  try {
    return parseJson((await textAt(path)) ?? 'null');
  } catch {
    return null;
  }
};
const namesIn = async (folder: string): Promise<string[]> => (await readdir(folder).catch((): string[] => [])).filter((name) => !name.startsWith('.')).sort(byteOrder).slice(0, MOST);

// ---- Secrets ----

const SECRET_NAME = /key|token|secret|pass|pwd|auth|credential|cookie|session|private|signature|bearer|(?:^|[_-])pat(?:$|[_-])/i;
/** A long run of letters and digits with nothing of a path, a package or an address. */
const secretLike = (value: string): boolean => /^(?:sk-|gh[a-z]_|xox|bearer\s)/i.test(value) || (/^[A-Za-z0-9+/_=-]{20,}$/.test(value) && /\d/.test(value) && /[A-Za-z]/.test(value) &&
  !value.split(/[-_/]/).every((part) => /^(?:[A-Za-z]{0,14}\d{0,2}|\d{1,4})$/.test(part)));
/** What a setting of a server says without being anybody's: a switch, a mode, a port, a place on this disk. */
const plainValue = (value: string): boolean => /^(?:\d{1,6}|true|false|on|off|yes|no|none|auto|default|fast|slow|stdio|http|https|sse|json|text|utf-?8|debug|info|warn|error|silent|production|development|test|local|localhost|read-?only)$/i.test(value) || (isAbsolute(value) && existsSync(value));

/** One argument that says nothing secret: a flag, a plain word or number, a file that is there, or the name of a package or file. */
const plainArg = (arg: string, first: boolean): boolean =>
  !secretLike(arg) && (/^--?[a-z][\w-]*$/i.test(arg) || plainValue(arg) || /^[a-z]{1,10}(?:-[a-z]{1,10})?$/.test(arg) || (/[\\/]/.test(arg) && isAbsolute(arg)) || (first ? /^@?[\w./@-]+$/ : /^(?:@[\w.-]+\/)?[\w./-]*(?:[\w-]\.(?:[cm]?js|ts|py|json|toml|ya?ml|exe|jar|sh|ps1|txt|db|sqlite)|@latest)$/i).test(arg));
/** An address without what may be a key in it. */
const safeUrl = (address: string): string => {
  if (!URL.canParse(address)) return address === '' ? '' : FILL;
  const [base = '', query] = address.split('#')[0]!.split(/\?(.*)/s);
  const path = base.replace(/^([a-z]+:\/\/)[^/@]*@/i, `$1`).split('/').map((part, i) => (i > 2 && !/^(?:[a-z]{0,24}(?:[-_.][a-z]{1,24})*|v\d{1,2})$/i.test(part) ? FILL : part)).join('/');
  const asked = (query ?? '').split('&').filter((pair) => pair !== '').map((pair) => {
    const [name = '', value = ''] = pair.split(/=(.*)/s);
    return !SECRET_NAME.test(name) && plainValue(value) ? pair : `${name}=${FILL}`;
  });
  return asked.length === 0 ? path : `${path}?${asked.join('&')}`;
};
/** The arguments with what may be a key left out. */
export function safeArgs(args: readonly string[]): string[] {
  // What the launcher runs: the name of a package has no other sign.
  const firstWord = args.findIndex((arg) => !arg.startsWith('-'));
  return args.map((arg, i) => {
    const [name, value] = /^(-{0,2}[\w.-]+)=(.+)$/s.exec(arg)?.slice(1) ?? [];
    if (name !== undefined && value !== undefined) return /^https?:/i.test(value) && !SECRET_NAME.test(name) ? `${name}=${safeUrl(value)}` : SECRET_NAME.test(name) || !plainArg(value, false) ? `${name}=${FILL}` : arg;
    if (/^[a-z]+:\/\//i.test(arg)) return safeUrl(arg);
    const before = args[i - 1] ?? '';
    // A header is given as one argument: its name stays.
    const header = /^([\w-]+):\s*(.+)$/s.exec(arg);
    if (/^(?:-H|--header)$/.test(before) && header) return `${header[1]}: ${FILL}`;
    return (before.startsWith('-') && !before.includes('=') && !arg.startsWith('-') && SECRET_NAME.test(before)) || !plainArg(arg, i === firstWord) ? FILL : arg;
  });
}

// ---- Servers ----

const nameFor = (name: string): string => name.toLowerCase().split(/[^a-z0-9]+/).filter((part) => part !== '').join('-').slice(0, 32).replace(/-$/, '') || 'server';
const texts = (value: unknown): Record<string, string> => (isRecord(value) ? Object.fromEntries(Object.entries(value).filter((one): one is [string, string] => typeof one[1] === 'string')) : {});
/** A value that cannot be a key comes along; any other is left for the person to write. */
const shown = (values: Record<string, string>): [string, string][] => Object.entries(values).map(([key, value]) => [key, !SECRET_NAME.test(key) && !secretLike(value) && plainValue(value) ? value : '']);
const blank = (all: readonly (readonly [string, string])[]): string[] => all.filter(([, value]) => value === '').map(([key]) => key);
/** One server as any of the three CLIs writes it, as Faber would save it. */
export function serverFrom(name: string, said: unknown): { readonly server: OwnServer; readonly needs: string[] } | undefined {
  if (!isRecord(said)) return undefined;
  const of = (key: string): string => (typeof said[key] === 'string' ? said[key] : '');
  const url = of('url') || of('serverUrl') || of('httpUrl');
  const own = { name: nameFor(name), revision: '' };
  if (url !== '') {
    const fromEnv = [...Object.keys(texts(said['env_http_headers'])), ...(of('bearer_token_env_var') === '' ? [] : ['Authorization'])];
    const headers = shown({ ...texts(said['headers']), ...texts(said['http_headers']), ...Object.fromEntries(fromEnv.map((one) => [one, ''])) });
    const address = safeUrl(url);
    return { server: { ...own, url: address, ...(headers.length > 0 ? { headers: Object.fromEntries(headers) } : {}) }, needs: [...blank(headers), ...(address.includes(FILL) ? ['URL'] : [])] };
  }
  const command = of('command');
  if (command === '') return undefined;
  const cwd = of('cwd');
  // Faber starts a server in the project: what its own folder held is named in full.
  const placed = (arg: string): string => (cwd !== '' && !isAbsolute(arg) && /[./\\]/.test(arg) && existsSync(join(cwd, arg)) ? join(cwd, arg) : arg);
  const given = (Array.isArray(said['args']) ? said['args'] : []).filter((one): one is string => typeof one === 'string');
  const args = safeArgs(given).map(placed);
  const env = { ...Object.fromEntries((Array.isArray(said['env_vars']) ? said['env_vars'] : []).filter((one): one is string => typeof one === 'string').map((one) => [one, ''])), ...texts(said['env']) };
  const kept = shown(env);
  const needs = [...blank(kept), ...args.flatMap((arg, i) => (!arg.includes(FILL) ? [] : [arg === FILL ? (args[i - 1] ?? `#${i + 1}`) : arg.replace(/[=:]\s*<\.\.\.>.*$/s, '')]))];
  return { server: { ...own, command: placed(command), ...(args.length > 0 ? { args } : {}), ...(kept.length > 0 ? { env: Object.fromEntries(kept) } : {}) }, needs };
}

/** The value of one key at the top of a JSON file, found without reading any other: this file also holds the sign-in. */
export function topValue(text: string, key: string): unknown {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const from = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      if (depth !== 1 || text.slice(from + 1, i) !== key) continue;
      const start = /^\s*:\s*(?=\{)/.exec(text.slice(i + 1, i + 200));
      if (start) return objectFrom(text, i + 1 + start[0].length);
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
  }
  return null;
}
function objectFrom(text: string, from: number): unknown {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') for (i++; i < text.length && text[i] !== '"'; i++) { if (text[i] === '\\') i++; }
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return parseJson(text.slice(from, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}
/** Only the tables of this name in a TOML file, so no other setting is read. */
export const tablesOf = (text: string, name: string): string => {
  let inside = false;
  return text.split(/\r?\n/).filter((line) => {
    if (/^\s*\[{1,2}\s*["'\w]/.test(line) && /\]\s*(?:#.*)?$/.test(line)) inside = new RegExp(`^\\s*\\[\\s*${name}\\s*[.\\]]`).test(line);
    return inside;
  }).join('\n');
};
const plainToml = (value: TomlValue | undefined): unknown => (isTable(value) ? Object.fromEntries([...value].map(([key, one]) => [key, plainToml(one)])) : Array.isArray(value) ? value.map(plainToml) : value);
const tomlTable = (text: string, name: string): Record<string, unknown> => {
  try {
    const found = plainToml(parseToml(tablesOf(text, name)).get(name));
    return isRecord(found) ? found : {};
  } catch {
    return {};
  }
};

// ---- Skills, commands, plugins and hooks ----

/** Whether a skill brings a program: one among its first files says so. */
async function hasPrograms(folder: string): Promise<boolean> {
  const pending = [folder];
  let seen = 0;
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (++seen > MOST || PROGRAMS.has(extname(entry.name).toLowerCase())) return true;
      if (entry.isDirectory()) pending.push(join(dir, entry.name));
    }
  }
  return false;
}
const lineOf = (text: string): string => takeChars(words(frontValue(text, 'description') ?? '').map((word) => (secretLike(word) ? FILL : word)).join(' '), 200);
async function skillAt(folder: string, name: string, vendor: Vendor, from?: string): Promise<Outside | undefined> {
  // The person's folder may be a link to where they keep it.
  const path = await realpath(join(folder, name)).catch(() => undefined);
  const text = path === undefined ? undefined : await textAt(join(path, 'SKILL.md'), HEAD_BYTES);
  if (path === undefined || text === undefined) return undefined;
  const note = lineOf(text);
  return { path, tool: { id: `skill:${from ?? ''}:${name}`, name, kind: 'skill', vendors: [vendor], programs: await hasPrograms(path), needs: [], ...(note === '' ? {} : { note }), ...(from === undefined ? {} : { from }) } };
}
const some = <T>(all: readonly (T | undefined)[]): T[] => all.filter((one) => one !== undefined);
const skillsIn = async (folder: string, vendor: Vendor, from?: string): Promise<Outside[]> => some(await Promise.all((await namesIn(folder)).map((name) => skillAt(folder, name, vendor, from))));
const commandsIn = async (folder: string, vendor: Vendor): Promise<Outside[]> =>
  some(await Promise.all((await namesIn(folder)).filter((name) => name.endsWith('.md')).map(async (file): Promise<Outside | undefined> => {
    const [name, path] = [file.slice(0, -3), join(folder, file)];
    const text = (await lstat(path).catch(() => undefined))?.isFile() ? await textAt(path, HEAD_BYTES) : undefined;
    return text === undefined ? undefined : { path, tool: { id: `command::${name}`, name, kind: 'command', vendors: [vendor], programs: false, needs: [], ...(lineOf(text) === '' ? {} : { note: lineOf(text) }) } };
  })));
/** A plugin is listed by its skills, which can be brought one by one; one without any, by its name alone. */
async function pluginAt(folder: string, name: string, vendor: Vendor): Promise<Outside[]> {
  const skills = await skillsIn(join(folder, 'skills'), vendor, name);
  return skills.length > 0 ? skills : [{ tool: { id: `plugin::${name}`, name, kind: 'plugin', vendors: [vendor], programs: true, needs: [] } }];
}
/** Hooks run programs at moments of the CLI itself, so they cannot be brought: only when they ran is said. */
const hooksIn = (said: unknown, vendor: Vendor): Outside[] => {
  const moments = isRecord(said) ? Object.keys(said).filter((one) => /^\w{1,40}$/.test(one)).sort(byteOrder) : [];
  return moments.length === 0 ? [] : [{ tool: { id: `hooks::${vendor}`, name: moments.join(', '), kind: 'hooks', vendors: [vendor], programs: true, needs: [] } }];
};
const serversIn = (said: unknown, vendor: Vendor): Outside[] =>
  Object.entries(isRecord(said) ? said : {}).flatMap(([name, one]) => {
    const found = serverFrom(name, one);
    return found ? [{ server: found.server, tool: { id: `server::${name}`, name, kind: 'server' as const, vendors: [vendor], programs: found.server.command !== undefined, needs: found.needs } }] : [];
  });

async function ofClaude({ claude, claudeList }: Places): Promise<Outside[]> {
  if (claude === undefined) return [];
  const [settings, record, list] = await Promise.all([jsonAt(join(claude, 'settings.json')), jsonAt(join(claude, 'plugins', 'installed_plugins.json')), claudeList === undefined ? undefined : textAt(claudeList)]);
  const installed = Object.entries(isRecord(field(record, 'plugins')) ? (field(record, 'plugins') as Record<string, unknown>) : {});
  const plugins = installed.filter(([name]) => field(field(settings, 'enabledPlugins'), name) === true).map(([name, installs]) => {
    const path = Array.isArray(installs) ? field(installs.at(-1), 'installPath') : null;
    return typeof path === 'string' && isAbsolute(path) ? pluginAt(path, name.split('@')[0]!, 'claude') : [];
  });
  return [
    ...serversIn(list === undefined ? null : topValue(list, 'mcpServers'), 'claude'),
    ...(await Promise.all([skillsIn(join(claude, 'skills'), 'claude'), commandsIn(join(claude, 'commands'), 'claude'), ...plugins])).flat(),
    ...hooksIn(field(settings, 'hooks'), 'claude'),
  ];
}
async function ofCodex({ codex, home }: Places): Promise<Outside[]> {
  const config = (await textAt(join(codex, 'config.toml'))) ?? '';
  const plugins = Object.entries(tomlTable(config, 'plugins')).filter(([, one]) => field(one, 'enabled') !== false).map(async ([name]) => {
    const [own = '', market = ''] = name.split('@');
    // Codex's own come with it and stand for its tools, not for something the person added.
    if (market.startsWith('openai-bundled') || [own, market].some((part) => !/^[\w.-]+$/.test(part))) return [];
    const folder = join(codex, 'plugins', 'cache', market, own);
    const version = (await namesIn(folder)).at(-1);
    return version === undefined ? [] : pluginAt(join(folder, version), own, 'codex');
  });
  return [
    ...serversIn(tomlTable(config, 'mcp_servers'), 'codex'),
    ...(await Promise.all([skillsIn(join(home, '.agents', 'skills'), 'codex'), skillsIn(join(codex, 'skills'), 'codex'), commandsIn(join(codex, 'prompts'), 'codex'), ...plugins])).flat(),
    ...hooksIn(field(await jsonAt(join(codex, 'hooks.json')), 'hooks'), 'codex'),
  ];
}
async function ofAntigravity({ home }: Places): Promise<Outside[]> {
  const folders = ['config', 'antigravity'].map((name) => join(home, '.gemini', name));
  const lists = await Promise.all(folders.map((folder) => jsonAt(join(folder, 'mcp_config.json'))));
  const skills = await Promise.all([join(home, '.gemini'), ...folders].map((folder) => skillsIn(join(folder, 'skills'), 'gemini')));
  return [...lists.flatMap((one) => serversIn(field(one, 'mcpServers'), 'gemini')), ...skills.flat()];
}

const KINDS = ['server', 'skill', 'command', 'plugin', 'hooks'];
/** Everything found, one row for what several CLIs have under one name, servers first. Nothing is started. */
export async function outsideTools(home: string, env: NodeJS.ProcessEnv = process.env): Promise<Outside[]> {
  const places = placesOf(home, env);
  const all = new Map<string, Outside>();
  for (const one of (await Promise.all([ofClaude(places), ofCodex(places), ofAntigravity(places)])).flat()) {
    const { kind, name } = one.tool;
    // The same skill in a plugin and on its own is one choice.
    const key = `${kind === 'hooks' ? one.tool.id : kind} ${name.toLowerCase()}`;
    const known = all.get(key);
    all.set(key, known ? { ...known, tool: { ...known.tool, vendors: [...new Set([...known.tool.vendors, ...one.tool.vendors])] } } : one);
  }
  return [...all.values()].sort((a, b) => KINDS.indexOf(a.tool.kind) - KINDS.indexOf(b.tool.kind) || byteOrder(a.tool.name.toLowerCase(), b.tool.name.toLowerCase()));
}

/** Two names of one thing: `Context7 MCP` is `context7`. */
export const alike = (name: string): string => trim(name).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^mcp(?=.)|(?<=.)(?:mcp|skill)$/g, '');
