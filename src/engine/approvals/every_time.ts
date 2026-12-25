// Requests no "Always allow" ever answers, because the tool's name does not say what it asks for.
import { asText, field, isRecord } from '../../lib/json.ts';
import { FORM_TOOL } from '../../contract/driver.ts';
import { landing, landings, type Landing } from '../../store/permissions.ts';

/** A command Codex wants to repeat without its sandbox. The tool is checked too: another tool may have an argument of that name. */
export const outsideSandbox = (tool: string, input: unknown): boolean => tool === 'command' && field(input, 'outsideSandbox') === true;

/** The files one request may name before the person is asked about it anyway. */
const MOST_FILES = 256;

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const LOOKS = new Set(['Read', 'Grep', 'Glob', 'LS']);
const pathsOf = (tool: string, input: unknown): unknown[] => {
  if (tool !== 'fileChange') {
    // Antigravity edits with tools of other names too: its driver says the file of each in `file_path`.
    const named = EDITS.has(tool) || LOOKS.has(tool) || (!tool.startsWith('mcp__') && asText(field(input, 'file_path')) !== null);
    return named ? ['file_path', 'path', 'notebook_path'].map((key) => field(input, key)) : [];
  }
  const changes = field(input, 'changes') ?? input;
  const each = Array.isArray(changes) ? changes : isRecord(changes) ? Object.values(changes) : [];
  const names = isRecord(changes) ? Object.keys(changes) : [];
  return [field(input, 'grantRoot'), ...names, ...each.flatMap((change: unknown) => [field(change, 'path'), field(change, 'move_path'), field(field(change, 'kind'), 'move_path')])];
};
/** A patch of Codex's that does not say which files it writes: no guard could judge it, so no mode answers it either. */
export const unnamedFiles = (tool: string, input: unknown): boolean => {
  if (tool !== 'fileChange') return false;
  const changes = field(input, 'changes') ?? input;
  // A list keyed by path, as an older Codex wrote it, is read by no rule but the guards: it is the person's too.
  return !Array.isArray(changes) || changes.length === 0 || changes.some((change: unknown) => !asText(field(change, 'path')));
};
/** Antigravity's name for a tool of any server, without whose (`drivers/agy/steps.ts`): a grant an older Faber kept under it covered them all. */
const ANY_SERVER = 'call_mcp_tool';
/** Leave to write in a whole folder for the rest of the session is more than one edit. */
const asksFolder = (tool: string, input: unknown): boolean => tool === 'fileChange' && (field(input, 'grantRoot') ?? null) !== null;
const filesOf = (tool: string, input: unknown): string[] => [...new Set(pathsOf(tool, input).flatMap((path) => asText(path) || []))];
/** Where the files a request edits or reads lead now. An edit of what a CLI loads or git runs by itself, or of more files than that, is `loaded`. */
export const landingOf = async (tool: string, input: unknown, folder: string | null): Promise<Landing> => {
  const paths = filesOf(tool, input);
  if (paths.length === 0) return { loaded: false, at: '' };
  // A look that fails leaves it to the person.
  const edits = !LOOKS.has(tool);
  const { loaded, at } = await landing(paths, folder, edits).catch(() => ({ loaded: true, at: 'unknown' }));
  return { loaded: edits && (loaded || paths.length > MOST_FILES), at };
};
/** Which of these requests still lead where they did when each was judged, all in one look. One that was not judged does. */
export const stillThere = async <T extends { readonly card: { readonly tool: string; readonly input: unknown }; readonly landing?: Landing }>(asked: readonly T[], folder: string | null): Promise<T[]> => {
  const files = asked.map(({ card, landing: was }) => (was ? filesOf(card.tool, card.input) : []));
  if (files.every((paths) => paths.length === 0)) return [...asked];
  const now = await landings(files, folder).catch(() => null);
  return asked.filter(({ landing: was }, i) => files[i]?.length === 0 || (now === null ? 'unknown' : now[i]) === was?.at);
};

/** `loaded` is what `landingOf` found. A command outside the sandbox, a patch of files nobody named or that asks for a folder, more permissions for Codex (any path, any host), a server's own yes or no, a tool that does not say whose it is. */
export const askedEveryTime = (tool: string, input: unknown, loaded: boolean): boolean =>
  outsideSandbox(tool, input) || unnamedFiles(tool, input) || asksFolder(tool, input) || tool === 'permissions' || tool === ANY_SERVER || tool.endsWith(FORM_TOOL) || loaded;
