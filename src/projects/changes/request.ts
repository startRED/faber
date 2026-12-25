// One reading of a copy: every git call of it shares one deadline and names its work tree.
import { GitError, invocation, nativePath, past, type Executor, type Invocation } from '../project/git.ts';

export const LIST_BYTES: number = 2 * 1024 * 1024;
export const MAX_FILES = 2_000;
/** Bytes of paths given to one git call, under what Windows takes in a command line. */
export const PATH_ARGS: number = 12 * 1024;
export const REQUEST_TIME = 10_000;

export interface Request {
  readonly git: Executor;
  /** On `performance.now()`'s clock. */
  readonly deadline: number;
}
export const requestFor = (git: Executor, withinMs: number = REQUEST_TIME): Request => ({ git, deadline: performance.now() + withinMs });
export const over = ({ deadline }: Request): boolean => past(deadline);

/** The call, told which folder is its work tree whatever the repository's settings say. */
export const inWorkTree = (root: string, call: Invocation): Invocation => ({ ...call, args: ['-c', `core.worktree=${nativePath(root)}`, ...call.args] });

/** What git printed after `skip`: at most `limit + 1` bytes, the last one saying there is more. Null: no answer in time. */
export async function reading(request: Request, root: string, args: readonly string[], limit: number, skip = 0): Promise<Buffer | null> {
  if (over(request)) return null;
  try {
    const out = await request.git.executeWindow(inWorkTree(root, invocation(root, args, request.deadline)), skip, limit);
    return out.success ? out.stdout : null;
  } catch (e) {
    if (e instanceof GitError) return null;
    throw e;
  }
}
/** The same, null too when there is more than `limit`. */
export async function whole(request: Request, root: string, args: readonly string[], limit: number = LIST_BYTES): Promise<Buffer | null> {
  const out = await reading(request, root, args, limit);
  return out && out.length <= limit ? out : null;
}
