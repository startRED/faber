// What the person installed in Codex itself and not in Faber: its servers, skills and hooks (R652). Each thread asks for them as
// it opens and names them off for itself alone, so one installed tomorrow stays out too and the person's own file is never
// written. The project's, which Codex reads only from a folder the person trusted, stay.
import { at, isObject, list, text } from '../json.ts';
import { keys } from './fields.ts';
import type { Json } from '../json.ts';

export interface Outside {
  /** Every server the config names, for a thread that gets none. */
  readonly servers: readonly string[];
  /** The ones a trusted project brings. */
  readonly project: readonly string[];
  /** The `SKILL.md` of each. */
  readonly skills: readonly string[];
  /** The keys Codex keeps hooks under; undefined when it could not say, and then none runs. */
  readonly hooks?: readonly string[];
}
export type Question = 'config' | 'skills' | 'hooks';

/** The reply to `config/read`: names and where each comes from, never a setting. Nothing when it is no such reply. */
export const serversIn = (result: unknown): Pick<Outside, 'servers' | 'project'> | undefined => {
  const config = at(result, 'config');
  const servers = at(config, 'mcp_servers');
  if (!isObject(config) || !(isObject(servers) || servers === null)) return undefined;
  const origins = at(result, 'origins');
  const fromProject = keys(origins).filter((key) => at(origins, key, 'name', 'type') === 'project');
  const names = keys(servers);
  return { servers: names, project: names.filter((name) => fromProject.some((key) => [name, JSON.stringify(name)].some((one) => key === `mcp_servers.${one}` || key.startsWith(`mcp_servers.${one}.`)))) };
};
/** One spelling of a path of Codex's or of Faber's. */
const plain = (path: string): string => {
  const one = path.replaceAll('\\', '/').replace(/^\/\/\?\//, '');
  return process.platform === 'win32' ? one.toLowerCase() : one;
};
/** The reply to `skills/list`: all but the folder's own, the ones Codex is made with and Faber's, which Codex lists as the person's. */
export const skillsIn = (result: unknown, faber?: string): readonly string[] | undefined => {
  const data = at(result, 'data');
  if (!Array.isArray(data)) return undefined;
  const skills = data.flatMap((folder) => list(at(folder, 'skills'))).filter((skill) => !['repo', 'system'].includes(text(at(skill, 'scope'))));
  return [...new Set(skills.map((skill) => text(at(skill, 'path'))).filter((path) => path !== '' && !(faber !== undefined && plain(path).startsWith(`${plain(faber)}/`))))];
};
/** The reply to `hooks/list`. */
export const hooksIn = (result: unknown): readonly string[] | undefined => {
  const data = at(result, 'data');
  if (!Array.isArray(data)) return undefined;
  return data.flatMap((folder) => list(at(folder, 'hooks'))).filter((hook) => at(hook, 'source') !== 'project').map((hook) => text(at(hook, 'key'))).filter((key) => key !== '');
};

/** Hooks of a trusted project alone, or none at all. */
export const holdHooks = (config: Json, hooks: readonly string[] | undefined): void => {
  if (hooks === undefined) config['features.hooks'] = false;
  else if (hooks.length > 0) config['hooks'] = { state: Object.fromEntries(hooks.map((key) => [key, { enabled: false }])) };
};
