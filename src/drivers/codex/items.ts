// What the items of a turn show: a tool's name, its input, and what it returned as words and as parts.
import { valueTextPretty } from '../../shared/codec/json.ts';
import { MAX_PART_IMAGE } from '../contract.ts';
import type { EngineEvent, Part, ToolResultEvent } from '../contract.ts';
import { at, isObject, list, str, text, valueText } from '../json.ts';
import { byteLength, take, trim } from '../text.ts';
import { int, said } from './fields.ts';
import { jsonPart, parts } from '../pending/content.ts';
import type { ToolRules } from './rules.ts';

// contract-request: both limits belong to src/core/events.ts (engine-core/src/events.rs).
/** The persisted tool preview, measured in characters. */
export const TOOL_OUTPUT_CHARS = 4000;
/** The largest complete failed result to pass through the diagnostic masker. */
export const MAX_FAILURE_SCAN_BYTES = 512 * 1024;
/** The name a subagent's call takes on screen, the same as Claude Code's. */
export const SUBAGENT = 'Agent';
/** Leads the second item of Faber's own `run_command`, which only Faber writes. */
export const COMMAND_EXIT_PREFIX = 'Process exit code: ';

/** The few words for a subagent: the last part of the path Codex gives it (`/root/read_docs` reads "read docs"). */
export const subagentTitle = (path: string): string => trim(path.slice(path.lastIndexOf('/') + 1).replace(/[_-]/g, ' '));

// ------------------------------------------------------------------------------------------------------- what a tool is asked

const requestParts = (asked: readonly unknown[]): string | undefined => {
  const words = asked.map(said).filter((part) => part !== undefined);
  return words.length === 0 ? undefined : take(words.join('\n'), TOOL_OUTPUT_CHARS);
};
const actionText = (action: unknown): string | undefined => {
  switch (at(action, 'type')) {
    case 'search':
      return requestParts(list(at(action, 'queries'))) ?? requestParts([at(action, 'query')]);
    case 'openPage':
      return requestParts([at(action, 'url')]);
    case 'findInPage':
      return requestParts([at(action, 'url'), at(action, 'pattern')]);
    default:
      return undefined;
  }
};
/** What a web search asked for; its start may carry no query yet. */
export const webSearchText = (item: unknown, fallback: string): string =>
  actionText(at(item, 'action')) ?? requestParts([at(item, 'query')]) ?? take(fallback, TOOL_OUTPUT_CHARS);

export const toolInput = (kind: string, item: unknown): unknown => {
  if (kind === 'webSearch') return webSearchText(item, '');
  const asked = ['command', 'query', 'changes', 'arguments', 'revisedPrompt'].map((key) => at(item, key)).find((v) => v !== null);
  return asked ?? item;
};

/** A dynamic tool reads by the name both drivers give it; any other step keeps Codex's own kind. */
export const toolName = (kind: string, item: unknown, tools: ToolRules): string => {
  const name = kind === 'dynamicToolCall' ? str(at(item, 'tool')) : undefined;
  if (name === undefined) return kind;
  if (name === 'run_command') return 'Bash';
  const one = [tools.helper, tools.review, tools.browser, tools.sibling, tools.verify, tools.map, tools.faberTool];
  return (
    one.find((tool) => tool.NAME === name)?.TOOL ??
    tools.progress.toolOf(name) ??
    tools.showView.toolOf(name) ??
    tools.toolbox.toolOf(name) ??
    kind
  );
};

// --------------------------------------------------------------------------------------------------------- what it returned

const sameData = (words: string, data: unknown): boolean => {
  try {
    return valueText(JSON.parse(words)) === valueText(data);
  } catch {
    return false;
  }
};
/** What a successful MCP call returned: its text, and its structured data when the text does not already say it. */
const mcpText = (item: unknown): string | undefined => {
  const blocks = list(at(item, 'result', 'content'));
  let words = blocks.flatMap((part) => str(at(part, 'text')) ?? []).join('\n');
  const data = at(item, 'result', 'structuredContent');
  if (data !== null && !sameData(words, data)) words += (words === '' ? '' : '\n') + valueTextPretty(data);
  return words === '' ? undefined : take(words, TOOL_OUTPUT_CHARS);
};

/** A failure keeps its whole words, for the engine to find a secret in and to name the cause, up to what it can scan. */
const mcpFailure = (item: unknown, fallback: string): string => {
  const error = said(at(item, 'error', 'message'));
  if (error !== undefined) return byteLength(error) <= MAX_FAILURE_SCAN_BYTES ? error : take(error, TOOL_OUTPUT_CHARS);
  const texts = list(at(item, 'result', 'content')).flatMap((part) => (at(part, 'type') === 'text' ? (said(at(part, 'text')) ?? []) : []));
  let words = '';
  let size = 0;
  for (const part of texts) {
    const joined = words === '' ? part : `${words}\n${part}`;
    size += byteLength(part) + (words === '' ? 0 : 1);
    if (size > MAX_FAILURE_SCAN_BYTES) return take(joined, TOOL_OUTPUT_CHARS);
    words = joined;
  }
  return words === '' ? fallback : words;
};

/** Where a generated picture was saved, else what it drew; never the picture's bytes. */
const imageText = (item: unknown, status: string): string =>
  take(str(at(item, 'failure', 'message')) ?? str(at(item, 'savedPath')) ?? str(at(item, 'revisedPrompt')) ?? status, TOOL_OUTPUT_CHARS);

/** Each file a patch touched and how; the difference itself is the step's input already. */
const changedFiles = (item: unknown): string | undefined => {
  const lines = list(at(item, 'changes')).flatMap((change) => {
    const path = str(at(change, 'path'));
    const kind = str(at(change, 'kind', 'type')) ?? str(at(change, 'kind')) ?? 'update';
    return path === undefined ? [] : [`${kind} ${path}`];
  });
  return lines.length === 0 ? undefined : take(lines.join('\n'), TOOL_OUTPUT_CHARS);
};

const resultParts = (item: unknown): readonly Part[] => {
  if (at(item, 'type') === 'mcpToolCall') {
    const data = jsonPart(at(item, 'result', 'structuredContent'));
    const uri = str(at(item, 'mcpAppResourceUri'));
    const more: Part[] = [...data, ...(uri === undefined ? [] : [{ type: 'ui' as const, uri, mime: '' }])];
    return parts(at(item, 'result', 'content'), more);
  }
  if (at(item, 'type') === 'imageGeneration') {
    const data = text(at(item, 'result'));
    if (data !== '' && byteLength(data) <= MAX_PART_IMAGE) return [{ type: 'image', mime: 'image/png', data }];
  }
  return [];
};

/** The code of Faber's own `run_command`, from the item only Faber adds. The program writes only the first item's text. */
const isolatedCode = (item: unknown, declined: boolean): number | undefined => {
  const contents = list(at(item, 'contentItems'));
  if (at(item, 'type') !== 'dynamicToolCall' || at(item, 'tool') !== 'run_command' || declined || contents.length !== 2) return undefined;
  if (contents.some((part) => at(part, 'type') !== 'inputText')) return undefined;
  const code = text(at(contents[1], 'text'));
  if (!code.startsWith(COMMAND_EXIT_PREFIX)) return undefined;
  const digits = code.slice(COMMAND_EXIT_PREFIX.length);
  return /^[+-]?\d+$/.test(digits) ? exitCode(Number(digits)) : undefined;
};
const exitCode = (code: number | undefined): number | undefined =>
  code !== undefined && code >= -(2 ** 31) && code < 2 ** 31 ? code : undefined;

const commandFailure = (item: unknown, status: string): string => {
  const code = int(at(item, 'exitCode'));
  if (code === undefined) return status;
  return status === '' ? String(code) : `${status} (${code})`;
};

const resultText = (kind: string, item: unknown, ok: boolean, status: string, ownCode: number | undefined): string => {
  const output = str(at(item, 'aggregatedOutput'));
  switch (kind) {
    case 'dynamicToolCall': {
      const contents = list(at(item, 'contentItems'));
      const shown = ownCode === undefined ? contents : contents.slice(0, 1);
      return shown.flatMap((part) => str(at(part, 'text')) ?? []).join('\n');
    }
    case 'mcpToolCall':
      return ok ? (mcpText(item) ?? status) : mcpFailure(item, status);
    case 'imageGeneration':
      return imageText(item, status);
    case 'fileChange':
      return ok ? (changedFiles(item) ?? status) : (output ?? status);
    // A native search may have no query at its start. The completion does not carry a success status.
    case 'webSearch':
      return webSearchText(item, ok ? '' : status);
    case 'commandExecution':
      return !ok && said(output) === undefined ? commandFailure(item, status) : (output ?? status);
    default:
      return output ?? status;
  }
};

export const toolResult = (item: unknown): ToolResultEvent => {
  const kind = text(at(item, 'type'));
  const status = text(at(item, 'status'));
  const code = at(item, 'exitCode');
  // An item with no status of its own (Codex's `imageView`) ended when it completes.
  const finished = status === 'completed' || at(item, 'status') === null;
  const ok = finished && at(item, 'success') !== false && (code === null || code === 0);
  const declined = status === 'declined';
  const ownCode = isolatedCode(item, declined);
  const exit = kind === 'commandExecution' && !declined ? exitCode(int(code)) : ownCode;
  return {
    type: 'toolResult',
    id: text(at(item, 'id')),
    ok,
    declined,
    text: resultText(kind, item, ok, status, ownCode),
    parts: resultParts(item),
    ...(exit === undefined ? {} : { exitCode: exit }),
  };
};

/** The MCP App of a finished call: its tool's address and the server's whole result. */
export const appEvent = (item: unknown): EngineEvent | undefined => {
  const uri = str(at(item, 'mcpAppResourceUri')) ?? str(at(item, 'mcpAppUi', 'resourceUri'));
  const server = str(at(item, 'server'));
  if (uri === undefined || server === undefined || server === 'faber') return undefined;
  if (at(item, 'type') !== 'mcpToolCall' || at(item, 'status') === 'declined') return undefined;
  const event = { type: 'app' as const, id: text(at(item, 'id')), server, tool: text(at(item, 'tool')), uri };
  const result = at(item, 'result');
  if (isObject(result)) return { ...event, result };
  const error = str(at(item, 'error', 'message'));
  return error === undefined ? event : { ...event, result: { content: [{ type: 'text', text: error }], isError: true } };
};
