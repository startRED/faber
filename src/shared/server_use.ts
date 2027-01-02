// A call of Faber's own tool that opens MCP servers, as what it did: a server opened, or a tool of one called. Every list and
// every row reads it from here, as if the AI's own program had that server.
import type { ToolUse } from './model.ts';

/** The step's name, as both drivers give it. */
const TOOL = 'McpServer';
type Call = Pick<ToolUse, 'name' | 'input'>;

const textAt = (input: unknown, key: string): string => {
  const value = (input as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === 'string' ? value.trim() : '';
};
export interface ServerCall {
  readonly server: string;
  /** The tool called; nothing when it only opened the server or asked what its tools take. */
  readonly tool?: string;
  readonly input?: unknown;
  /** Why it was opened, in the AI's own words. */
  readonly why?: string;
  readonly opens: boolean;
}
export function serverCall({ name, input }: Call): ServerCall | undefined {
  if (name !== TOOL) return undefined;
  // The AI may use the name its own program would list it under.
  const named = (key: string): string => textAt(input, key).replace(/^own-(?=.)/, '');
  const open = named('open');
  if (open !== '') return { server: open, opens: true, ...(textAt(input, 'why') === '' ? {} : { why: textAt(input, 'why') }) };
  const [server, tool] = [named('server'), textAt(input, 'tool')];
  if (server === '') return undefined;
  return { server, opens: false, ...(tool === '' ? {} : { tool, input: (input as { arguments?: unknown }).arguments }) };
}
