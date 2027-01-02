// What of the person's own Claude Code setup still reaches a session now that its `user` source stays out (R652): their written
// instructions, as text, and the settings that are neither a tool nor a program of theirs. Skills, plugins, hooks, servers,
// commands and agents are never read here; an unknown setting is left out, so what a later version adds stays out too.
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PersonSetup } from '../contract/driver.ts';
import { isRecord } from '../lib/json.ts';
import { startOf } from './tool_inventory.ts';

const SETTINGS_BYTES = 1024 * 1024;
/** Sign-in, permissions, memory and how it answers. */
const KEPT = [
  'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'proxyAuthHelper', 'forceLoginMethod', 'forceLoginOrgUUID',
  'autoMemoryEnabled', 'autoMemoryDirectory', 'claudeMdExcludes', 'cleanupPeriodDays', 'attribution', 'includeCoAuthoredBy', 'includeGitInstructions',
  'modelOverrides', 'fallbackModel', 'alwaysThinkingEnabled', 'showThinkingSummaries', 'respectGitignore', 'language', 'fastMode', 'sandbox',
] as const;
/** The value of one of these may be a key: Faber never takes it from the file. It counts when it is a variable of the system. */
const SECRET = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|HEADERS|COOKIE)$/i;

/** These start a program or a file of theirs inside everything a session runs. */
const STARTS = /^(?:PATH|ENV|BASH_ENV|ZDOTDIR|SHELL|COMSPEC|PYTHONSTARTUP|PERL5OPT|RUBYOPT|JAVA_TOOL_OPTIONS|LD_PRELOAD|DYLD_.*|.*_OPTIONS|.*_PREFIX)$/i;

export const NO_SETUP: PersonSetup = { settings: {}, env: {} };

export const claudeFolder = (home: string | undefined = homedir(), env: NodeJS.ProcessEnv = process.env): string | undefined =>
  env['CLAUDE_CONFIG_DIR'] || (home === undefined ? undefined : join(home, '.claude'));

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);
/** In the person's file `/x` is a place under its folder; in the settings Faber gives, one under the project. */
const anchored = (rule: string): string => rule.replace(/^(\w+)\(\/(?!\/)/, '$1(~/.claude/');

export function setupFrom(text: string): PersonSetup {
  let saved: unknown;
  try {
    saved = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    return NO_SETUP;
  }
  if (!isRecord(saved)) return NO_SETUP;
  const rules = isRecord(saved['permissions']) ? saved['permissions'] : {};
  const permissions = Object.fromEntries(['allow', 'ask', 'deny', 'additionalDirectories'].flatMap((kind) => {
    const list = texts(rules[kind]).map(anchored);
    return list.length > 0 ? [[kind, list]] : [];
  }));
  const env = isRecord(saved['env']) ? saved['env'] : {};
  return {
    settings: {
      ...Object.fromEntries(KEPT.flatMap((key) => (saved[key] === undefined ? [] : [[key, saved[key]]]))),
      ...(Object.keys(permissions).length > 0 ? { permissions } : {}),
    },
    env: Object.fromEntries(Object.entries(env).flatMap(([name, value]) =>
      SECRET.test(name) || STARTS.test(name) || /^FABER_/i.test(name) || !['string', 'number', 'boolean'].includes(typeof value) ? [] : [[name, String(value)]])),
  };
}
/** Read at every start, so a rule the person added counts at the next one. */
export async function personSetup(folder = claudeFolder()): Promise<PersonSetup> {
  if (folder === undefined) return NO_SETUP;
  const bytes = await startOf(join(folder, 'settings.json'), SETTINGS_BYTES).catch(() => undefined);
  return !bytes || bytes.length > SETTINGS_BYTES ? NO_SETUP : setupFrom(bytes.toString('utf8'));
}
