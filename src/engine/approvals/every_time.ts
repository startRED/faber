// Requests no "Always allow" ever answers, because the tool's name does not say what it asks for.
import { asText, field, isRecord } from '../../lib/json.ts';
import { FORM_TOOL } from '../../contract/driver.ts';
import { withoutLast } from '../../lib/text.ts';
import { landsAt } from '../../store/permissions/links.ts';

/** A command Codex wants to repeat without its sandbox. The tool is checked too: another tool may have an argument of that name. */
export const outsideSandbox = (tool: string, input: unknown): boolean => tool === 'command' && field(input, 'outsideSandbox') === true;

const LOADED = new Set(['.claude', '.mcp.json', '.codex', '.agents']);
/** Windows opens `.Claude`, `.claude.` and `.claude::$INDEX_ALLOCATION` as the same folder. */
const isLoaded = (path: string): boolean => path.split(/[/\\:]/).some((part) => LOADED.has(withoutLast(part, '. ').toLowerCase()));
/** The files one request may name before the person is asked about it anyway: the disk is asked about each. */
const MOST_FILES = 256;

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const pathsOf = (tool: string, input: unknown): unknown[] => {
  if (EDITS.has(tool)) return ['file_path', 'path', 'notebook_path'].map((key) => field(input, key));
  if (tool !== 'fileChange') return [];
  const changes = field(input, 'changes') ?? input;
  const each = Array.isArray(changes) ? changes : isRecord(changes) ? Object.values(changes) : [];
  const names = isRecord(changes) ? Object.keys(changes) : [];
  return [field(input, 'grantRoot'), ...names, ...each.flatMap((change: unknown) => [field(change, 'path'), field(change, 'move_path'), field(field(change, 'kind'), 'move_path')])];
};
/** A patch of Codex's that does not say which files it writes: no guard could judge it, so no mode answers it either. */
export const unnamedFiles = (tool: string, input: unknown): boolean => {
  if (tool !== 'fileChange') return false;
  const changes = field(input, 'changes') ?? input;
  if (Array.isArray(changes)) return changes.length === 0 || changes.some((change: unknown) => !asText(field(change, 'path')));
  // Keyed by path, as an older Codex listed them.
  return !isRecord(changes) || Object.keys(changes).length === 0 || Object.entries(changes).some(([path, change]) => path === '' || !isRecord(change));
};
/** Leave to write in a whole folder for the rest of the session is more than one edit. */
const asksFolder = (tool: string, input: unknown): boolean => tool === 'fileChange' && (field(input, 'grantRoot') ?? null) !== null;
/** An edit of what a CLI loads by itself: Claude Code reads these files again while it runs. */
const projectSource = (tool: string, input: unknown, folder: string | null): boolean => {
  const paths = [...new Set(pathsOf(tool, input).flatMap((path) => asText(path) || []))];
  // By its name first, then by where its links lead. A place nobody can tell is the person's to judge.
  return paths.some(isLoaded) || paths.length > MOST_FILES || paths.some((path) => isLoaded(landsAt(path, folder) ?? '.claude'));
};

/** A command outside the sandbox, a patch of files nobody named or that asks for a folder, more permissions for Codex (any path, any host), a server's own yes or no. */
export const askedEveryTime = (tool: string, input: unknown, folder: string | null): boolean =>
  outsideSandbox(tool, input) || unnamedFiles(tool, input) || asksFolder(tool, input) || tool === 'permissions' || tool.endsWith(FORM_TOOL) || projectSource(tool, input, folder);
