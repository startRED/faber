// What a request for approval shows on its card, and what the guards read of it.
import { at, isObject, text } from '../json.ts';
import { PERMISSIONS } from './replies.ts';

const picked = (params: unknown, names: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(names.map((name) => [name, at(params, name)]).filter(([, value]) => value !== null));

/**
 * What the credential and data-folder guards read: the command, or the changes and the folder they ask for, never the
 * explanation beside them.
 */
export const approvalAction = (params: unknown): unknown => {
  const [changes, grantRoot] = [at(params, 'changes'), at(params, 'grantRoot')];
  return at(params, 'command') ?? (changes !== null && grantRoot !== null ? { changes, grantRoot } : changes) ?? params;
};

/**
 * Whether Codex asks to run again, without its sandbox, a command the sandbox stopped (0.179.0 on). The retry keeps the
 * command's `itemId` and is told apart only by the prefix of its `approvalId`; other approval ids are ordinary requests.
 */
const sandboxRetry = (params: unknown): boolean => text(at(params, 'approvalId')).startsWith('sandbox-retry:');

export const approvalDetails = (method: string, params: unknown): { readonly tool: string; readonly input: unknown } => {
  if (method === PERMISSIONS) return { tool: 'permissions', input: picked(params, ['permissions', 'reason', 'cwd']) };
  const names: Readonly<Record<string, string>> = {
    'item/commandExecution/requestApproval': 'command',
    'item/fileChange/requestApproval': 'fileChange',
  };
  const tool = names[method];
  if (tool === undefined) return { tool: typeof at(params, 'kind') === 'string' ? text(at(params, 'kind')) : method, input: params };
  // The request's explanation and folder stay beside the action, without the identifiers that only route it.
  const input = picked(params, ['command', 'changes', 'cwd', 'reason', 'grantRoot', 'networkApprovalContext']);
  return { tool, input: sandboxRetry(params) ? { ...input, outsideSandbox: true } : input };
};

/** The card names the folder a request runs in when it is not the conversation's own. */
export const withFolder = (input: unknown, cwd: string | undefined, own: string): unknown => {
  if (cwd === undefined || samePath(cwd, own)) return input;
  if (typeof input === 'string') return { command: input, cwd };
  if (Array.isArray(input)) return { changes: input, cwd };
  return isObject(input) ? { ...input, cwd } : input;
};

/** Two spellings of one path, piece by piece: separators, a `.` inside and a last separator say nothing. */
export const samePath = (a: string, b: string): boolean => {
  const pieces = (path: string): string => {
    const [first = '', ...rest] = (process.platform === 'win32' ? path.replaceAll('\\', '/') : path).split('/');
    return [first, ...rest.filter((piece) => piece !== '' && piece !== '.')].join('/');
  };
  return pieces(a) === pieces(b);
};
