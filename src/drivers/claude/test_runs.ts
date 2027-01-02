// Faber's own hook on the AI's shell commands (task 455). A long test run that passed reaches the AI as its runner, tally and
// the path of the whole output instead of every line it printed.
//
// The hook is a callback of the driver's own, registered with the stream-json `initialize` request and answered as a
// `hook_callback` control request: never a command, never a settings file. Guarded modes keep `"disableAllHooks": true`,
// which turns off the person's and the project's hooks and not this one.
//
// Only a result that came back without an error is read. A command that exits with an error fires `PostToolUseFailure`, whose
// answer may only add context, so a failing run keeps its whole output.
import { at, isObject, type Json, str } from '../json.ts';
import { controlRequest } from './input.ts';

/** The id of Faber's one callback. */
const CALLBACK = 'faber-test-runs';
/** The id of the request that registers it. Nobody reads what its answer says (the CLI's commands, models and account), only that it came. */
export const REGISTER = 'faber-hooks';

/** Registers the hook: after Bash or PowerShell, and nothing else. Without it, the CLI only says that its start is over. */
export const initialize = (hook = true): Json =>
  controlRequest(REGISTER, {
    subtype: 'initialize',
    ...(hook && { hooks: { PostToolUse: [{ matcher: 'Bash|PowerShell', hookCallbackIds: [CALLBACK] }] } }),
  });

/**
 * The short form of a passing run whose whole output it saved under the conversation's folder, or undefined to leave it.
 * It comes from src/projects/verify, with exit code 0 and no stderr.
 */
export type Shorten = (command: string, output: string) => Promise<string | undefined>;

/**
 * The answer to a `hook_callback`: the result with the short form in place of its output, or an empty answer that leaves it
 * as it was. A log that could not be written changes nothing.
 */
export const answer = async (request: unknown, shorten: Shorten): Promise<Json> => {
  const input = at(request, 'input');
  const result = at(input, 'tool_response');
  const [stdout, command] = [str(at(result, 'stdout')), str(at(input, 'tool_input', 'command'))];
  const ours = at(request, 'callback_id') === CALLBACK && at(input, 'hook_event_name') === 'PostToolUse';
  const tool = at(input, 'tool_name');
  // A finished run in the foreground only: an interrupted or timed-out one, one left in the background, an image, or one
  // whose exit code the tool read as something other than an error (as for grep) keeps its output.
  const plain =
    isObject(result) &&
    result.interrupted !== true &&
    result.isImage !== true &&
    at(result, 'backgroundTaskId') === null &&
    at(result, 'returnCodeInterpretation') === null;
  if (!ours || (tool !== 'Bash' && tool !== 'PowerShell') || !plain || stdout === undefined || command === undefined) return {};
  const text = await shorten(command, stdout).catch(() => undefined);
  if (text === undefined) return {};
  // Bash's `stdout` holds the command's two streams; its `stderr` holds the tool's own notices, which reach the agent.
  return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...result, stdout: text } } };
};
