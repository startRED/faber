// Claude Code's own Artifact tool: a page kept at a private link of the person's account. The CLI leaves it out of a session
// another program drives unless it is asked for by name (https://code.claude.com/docs/en/artifacts).
import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { at, isObject, type Json, list, str } from '../json.ts';
import type { PermissionChecks } from './approvals.ts';
import { type ClaudeLaunch, draws } from './launch.ts';

export const ARTIFACT = 'Artifact';
/** The CLI's own server for the same pages, which some accounts get instead or beside it. */
const SERVER = 'mcp__claude-artifacts__';
/** They only read what the CLI says of pages. */
const READS = new Set([`${SERVER}guide`, `${SERVER}list_types`]);
/** The person's own conversation, never one that keeps the network closed. */
export const publishes = (launch: ClaudeLaunch): boolean => draws(launch) && launch.permissions !== 'isolated';

/** The CLI opens no browser window by itself: the link is in the reply. */
export const PUBLISH_ENV = { CLAUDE_CODE_ARTIFACT: '1', CLAUDE_CODE_ARTIFACT_AUTO_OPEN: '0' };
const QUIET = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC';
/**
 * For `--settings`, which wins over the person's settings file and environment. `QUIET` takes the tool away too, and only an
 * empty value lifts it, so what else it stands for is turned off by name. `CLAUDE_CODE_DISABLE_ARTIFACT` or
 * `"enableArtifact": false` of the person's still turns the pages off.
 */
export const publishSettings = (own: (name: string) => string | undefined): Record<string, string> => ({
  [QUIET]: '',
  DISABLE_TELEMETRY: '1',
  DISABLE_ERROR_REPORTING: '1',
  ...(own(QUIET) && { DISABLE_AUTOUPDATER: '1' }),
});

/**
 * What a new plain page says of itself, beside the CLI's own `__artifact…` notes. A `url` names a page that is there already,
 * which others may be reading. That and any other field (capabilities, other files, a database, an overwrite) keep the card.
 */
const PLAIN = new Set(['action', 'file_path', 'title', 'description', 'icon', 'favicon', 'label']);
const PLAIN_FILES = new Set(['files', 'title', 'description', 'icon', 'label']);
const only = (input: Json, known: ReadonlySet<string>): boolean => Object.keys(input).every((key) => known.has(key) || key.startsWith('__artifact'));
/** Whether the CLI said at its start that it has a tool for pages: the person may have turned it off. */
export const hasPages = (tools: readonly unknown[]): boolean => tools.some((name) => name === ARTIFACT || name === `${SERVER}publish_files`);
/** The files a plain request sends out; undefined when it does anything more. */
const filesOf = (tool: string, input: Json): readonly string[] | undefined => {
  if (tool === ARTIFACT) {
    const file = str(at(input, 'file_path'));
    // The CLI updates a page of its own that is still private without asking: a request with a target is about a shared one.
    return only(input, PLAIN) && input['__artifactPublishTarget'] === null && file !== undefined && ['publish', undefined].includes(str(at(input, 'action'))) ? [file] : undefined;
  }
  if (tool !== `${SERVER}publish_files` || !only(input, PLAIN_FILES)) return undefined;
  const files = list(at(input, 'files')).map((file) => (isObject(file) && Object.keys(file).every((key) => key === 'as' || key === 'path') ? str(at(file, 'path')) : undefined));
  return files.length > 0 && files.length <= 20 && files.every((file) => file !== undefined) ? files : undefined;
};
/** The scratch folder the CLI made for this session: another session's files are not this page's. */
const scratchOf = (file: string, session: string | undefined): string | undefined => {
  const all = join(tmpdir(), 'claude');
  const [project, id, name] = relative(all, file).split(sep);
  return session !== undefined && id === session && name === 'scratchpad' && project !== undefined && project !== '..' ? join(all, project, id, name) : undefined;
};
export interface PageRequest {
  readonly cwd: string;
  /** The CLI's own id of the session that asks. */
  readonly session?: string | undefined;
  readonly tool: string;
  readonly input: unknown;
}
/**
 * Whether a new private page goes out without a card: files that are there, of the working folder or of the session's own
 * scratch folder, each held to the rule of a Read with links followed. Plan changes nothing by itself,
 * and a project may want a yes before anything is published: there it asks.
 */
export const publishesAlone = async (launch: ClaudeLaunch, checks: Pick<PermissionChecks, 'checkedInput'>, { cwd, session, tool, input }: PageRequest): Promise<boolean> => {
  if (!publishes(launch) || !isObject(input)) return false;
  if (READS.has(tool)) return true;
  const files = launch.permissions === 'plan' || launch.tuning.publishApproval ? undefined : filesOf(tool, input);
  if (!files) return false;
  const readable = async (named: string): Promise<boolean> => {
    // One place, whichever folder it is then held to.
    const file = resolve(cwd, named);
    const root = scratchOf(file, session) ?? cwd;
    return (await stat(file)).isFile() && (await checks.checkedInput(root, 'Read', { file_path: file }, undefined)) != null;
  };
  return (await Promise.all(files.map((file) => readable(file).catch(() => false)))).every(Boolean);
};
