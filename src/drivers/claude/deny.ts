// The deny rules a start of Claude Code carries. They hold in `bypassPermissions` too, but command patterns are no OS
// sandbox: a command can still reach what the file tools cannot. A Read rule also stops Edit and Write on the same path in
// recent CLIs; the Edit rules say it for older ones. https://code.claude.com/docs/en/permissions#read-and-edit
import type { WebSearch } from '../contract.ts';
import type { ToolDelivery } from './launch.ts';
import { type ClaudeWorld, type PermissionPaths, rulePath, type Var } from './world.ts';

const CREDENTIAL_DIRS = [
  '~/.claude',
  '~/.codex',
  '~/.gemini',
  '~/.ssh',
  '~/.aws',
  '~/.docker',
  '~/.azure',
  '~/.kube',
  '~/.config/gh',
  '~/AppData/Roaming/GitHub CLI',
];
const CREDENTIAL_FILES = ['~/.claude.json*', '~/.git-credentials', '~/.npmrc', '//**/*updater.key*'];
/** The AI tools' own sign-in files: their names inside a sign-in folder, and where they sit when nothing moved them. */
const SIGN_IN_NAMES = ['.credentials.json', '.claude.json*', 'auth.json', 'oauth_creds.json'];
const SIGN_IN_FILES = [
  '~/.claude/.credentials.json',
  '~/.claude.json*',
  '~/.codex/auth.json',
  '~/.gemini/oauth_creds.json',
  '//**/*updater.key*',
];

/**
 * Faber's approval records may be read but never changed; an Edit rule covers Write too. The person's own MCP servers are
 * under them and may not be read either: they hold keys.
 * The names are `FABER_RECORDS` and `ENGINE_NOTES` of src/store/permissions.ts and `own_servers::FOLDER`.
 */
const RECORD_RULES = [
  'Edit(//**/decisions-kept.json)',
  'Edit(//**/faber-trust/**)',
  'Edit(//**/Faber-storage.json)',
  'Write(//**/Faber-storage.json)',
  'Edit(//**/Faber-place.json)',
  'Write(//**/Faber-place.json)',
  'Edit(//**/local-models.json)',
  'Edit(//**/taste.md)',
  'Edit(//**/lessons.md)',
  'Read(//**/faber-trust/own-mcp/**)',
];

const readAndEdit = (path: string): string[] => [`Read(${path})`, `Edit(${path})`];
/** A network path is written with two slashes as well: how the CLI spells one in a rule could not be checked. */
const spellings = (paths: PermissionPaths, path: string): string[] =>
  path.startsWith('//') ? [path, paths.claudeRulePath(path)] : [paths.claudeRulePath(path)];

/**
 * Every deny rule of the isolated and the guarded modes, one string per rule. Where a documented variable (CLAUDE_CONFIG_DIR
 * and the like) moved a sign-in folder, the new place is denied as well.
 */
export const toolDeny = (paths: PermissionPaths, env: Var): string[] => {
  const moved = paths
    .relocatedCredentials(env)
    .flatMap(([path, file]) => spellings(paths, path).map((rule) => (file ? rule : `${rule}/**`)));
  return [
    'Edit(//**/.git/**)',
    ...[...CREDENTIAL_DIRS.map((dir) => `${dir}/**`), ...CREDENTIAL_FILES, ...moved].flatMap(readAndEdit),
    ...RECORD_RULES,
  ];
};

/**
 * The deny rules of Full access: the file tools reach every folder, as commands already did. What stays closed is the AI
 * tools' own sign-in files, since a token a file tool read would be saved in the conversation and sent to the model's maker,
 * the release signing key, and changes to Faber's approval records.
 */
export const fullAccessDeny = (paths: PermissionPaths, env: Var): string[] => {
  const moved = paths
    .relocatedSignIns(env)
    .flatMap((path) => spellings(paths, path).flatMap((dir) => SIGN_IN_NAMES.map((name) => `${dir}/${name}`)));
  return [...[...SIGN_IN_FILES, ...moved].flatMap(readAndEdit), ...RECORD_RULES];
};

/**
 * Native tools whose promise Faber does not keep: it closes an idle session, and a `ScheduleWakeup` timer dies with it,
 * unsaid; no screen draws the findings `ReportFindings` says replace the text; `ListAgents` lists the PC's other sessions,
 * which Faber's own conversation tool does for the ones it keeps.
 */
export const UNKEPT_TOOLS = ['ScheduleWakeup', 'ReportFindings', 'ListAgents'];

/** Off drops both web tools; Cached has no equivalent in Claude Code, so it keeps searching and stops fetching pages. */
export const webDeny = (web: WebSearch): string[] => (web === 'live' ? [] : web === 'cached' ? ['WebFetch'] : ['WebSearch', 'WebFetch']);

const writes = (path: string): string[] => [`Edit(${path}/**)`, `Write(${path}/**)`];
/**
 * What a session of the person's may not change: Faber's catalog, its guide, its copies of the project's skills (a skill is
 * changed in the project, where the change is seen) and the "never touch" paths. A folder's rule covers what is inside it,
 * and an Edit rule covers Write: each rule lengthens the launch line, which Windows limits.
 */
export const ownDeny = (world: ClaudeWorld, tools: ToolDelivery, catalog: boolean, kept: readonly string[]): string[] => {
  const guide = 'dir' in tools.guide ? tools.guide.dir : undefined;
  const folders = [catalog ? tools.root : undefined, guide, tools.projectSkills?.plugin].filter((dir) => dir !== undefined);
  return [
    ...UNKEPT_TOOLS,
    ...folders.flatMap((dir) => writes(rulePath(world.paths, dir))),
    ...kept.map((path) => rulePath(world.paths, path)).flatMap((path) => [`Edit(${path})`, `Edit(${path}/**)`]),
  ];
};
