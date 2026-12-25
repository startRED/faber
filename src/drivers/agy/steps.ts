// A tool call of agy's as the step the screen already draws.
import { at, isObject, type Json, list, str, text } from '../json.ts';

const nameOr = (name: string, call: unknown): string => name || text(at(call, 'kind')) || 'tool';

const choice = (label: unknown): Json => ({ label, description: '' });
/** The input of `ask_question` as the card of Claude Code's `AskUserQuestion` takes it. */
const questionInput = (raw: unknown): Json => ({
  questions: list(at(raw, 'questions')).map((question) => ({
    question: at(question, 'question'),
    header: '',
    multiSelect: at(question, 'is_multi_select') === true,
    options: list(at(question, 'options'))
      .filter((option) => typeof option === 'string')
      .map(choice),
  })),
});

const written = (name: string, call: unknown, raw: unknown): [string, unknown] => {
  const diff = list(at(call, 'content')).find((part) => at(part, 'type') === 'diff');
  if (diff !== undefined) {
    const before = at(diff, 'oldText');
    return text(before) === '' ? ['Write', { content: at(diff, 'newText') }] : ['Edit', { old_string: before, new_string: at(diff, 'newText') }];
  }
  const whole = typeof at(raw, 'Path') === 'string' && typeof at(raw, 'Content') === 'string';
  return whole ? ['Write', { content: at(raw, 'Content') }] : [nameOr(name, call), raw];
};
/** How agy 1.6.3 names every call of a tool server's tool. */
const SERVED = 'call_mcp_tool';
/**
 * The name of a call to a server Faber did not give: whose tool it is goes in the name, because an "Always allow" is kept by
 * name. One that cannot be told apart from another keeps the bare name, which the engine asks about every time.
 */
const strangers = (raw: unknown): string => {
  const [server, tool] = [text(at(raw, 'ServerName')), text(at(raw, 'ToolName'))];
  return /^[^/\p{C}]+$/u.test(server) && /^\P{C}+$/u.test(tool) ? `${SERVED} ${server}/${tool}` : SERVED;
};
const drawn = (name: string, kind: string, call: unknown, raw: unknown): [string, unknown] => {
  // Whatever kind agy gives it, or a path or command among its arguments: it is no tool of agy's own.
  if (name === SERVED) return [strangers(raw), raw];
  const file = name === 'read_file' || name === 'write_file';
  if ((name === 'run_command' || kind === 'execute') && typeof at(raw, 'CommandLine') === 'string' && !file) {
    return ['Bash', { command: at(raw, 'CommandLine') }];
  }
  if (name === 'write_file' || kind === 'edit') return written(name, call, raw);
  if ((name === 'read_file' || kind === 'read') && typeof at(raw, 'Path') === 'string') return ['Read', {}];
  // shortcut: no search tool was recorded, so its input goes as agy names it; map its fields once one is.
  if (kind === 'search') return ['Grep', raw];
  if (name === 'ask_question') return ['AskUserQuestion', questionInput(raw)];
  return [nameOr(name, call), raw];
};

/**
 * A tool server's tool with its own name and arguments, whatever kind agy gives it. Up to 1.5.14 agy named the call
 * `mcp_<server>_<tool>`; 1.6.3 names it `call_mcp_tool` and says the rest in its input. Only a server given at the start.
 */
const served = (own: string, raw: unknown, servers: readonly string[]): readonly [string, unknown] | undefined => {
  if (own === SERVED) {
    const [server, tool] = [text(at(raw, 'ServerName')), text(at(raw, 'ToolName'))];
    return servers.includes(server) && tool !== '' ? [`mcp__${server}__${tool}`, at(raw, 'Arguments')] : undefined;
  }
  const server = servers.find((name) => own.startsWith(`mcp_${name}_`));
  return server === undefined ? undefined : [`mcp__${server}__${own.slice(`mcp_${server}_`.length)}`, raw];
};

const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'read_file', 'write_file']);

/**
 * The name and input the screen already draws: Claude Code's for a command, a file written or changed, a read, a search, a
 * question and an MCP tool (`mcp__<server>__<tool>`); any other call keeps agy's own name, with the server and the tool when
 * it is one of a server Faber did not give. `servers` are those given at the start.
 */
export const stepOf = (call: unknown, servers: readonly string[]): readonly [name: string, input: unknown] => {
  const own = text(at(call, 'name'));
  const raw = at(call, 'rawInput');
  const ofServer = served(own, raw, servers);
  if (ofServer) return ofServer;
  const kind = text(at(call, 'kind'));
  const [name, input] = drawn(own, kind, call, raw);
  const path = str(at(raw, 'Path'));
  // `file_path` is where the tool's own argument says it goes and nothing else: never the diff's path, which is only what it
  // shows, nor another argument of the model's. A file tool that names no path says so with an empty one, and the driver
  // refuses its request.
  const aims = FILE_TOOLS.has(name) || kind === 'read' || kind === 'edit' || path !== undefined;
  const aimed = aims || (isObject(input) && Object.hasOwn(input, 'file_path'));
  const known = aimed ? { ...(isObject(input) ? input : {}), file_path: path ?? null } : input;
  // Only a tool server's tool may carry that prefix: the driver leaves such a tool's arguments alone.
  return [name.startsWith('mcp__') ? name.replace('mcp__', 'mcp_') : name, known];
};

const OUTPUT = 'Command output:\n';
/** What a finished call says: a command's own output (agy puts times and the exit code before it), else its text parts. */
export const resultText = (call: unknown, command: boolean): string => {
  const out = command ? str(at(call, 'rawOutput', 'output')) : undefined;
  if (out !== undefined) {
    const from = out.indexOf(OUTPUT);
    return from < 0 ? out : out.slice(from + OUTPUT.length);
  }
  return list(at(call, 'content'))
    .map((part) => text(at(part, 'content', 'text')))
    .filter((words) => words !== '')
    .join('\n');
};
