// How the app server is started and greeted.
import { guarded } from '../contract.ts';
import type { AppAnswer, AppRequest, Area, Permissions } from '../contract.ts';
import { at, isObject, list, str, valueText } from '../json.ts';
import { keys } from './fields.ts';

/**
 * Every guarded mode (Ask, Accept edits, Plan, Auto) keeps the Ask setup. Isolated servers turn integrations off and require
 * MXC on Windows. Full access (R121) configures no sandbox. What the person installed in the CLI itself stays out everywhere
 * (R652): plugins and the program told of every turn here; servers, skills and hooks by name as each thread opens (`outside.ts`).
 */
export const codexArgs = (area: Area, windows: boolean, userHooks: boolean, permissions: Permissions): string[] => {
  const isolated = permissions === 'isolated';
  const watched = guarded(permissions);
  const args = ['app-server', '--disable', 'plugins', '-c', 'notify=[]'];
  if (isolated || (watched && !userHooks)) args.push('--disable', 'hooks');
  if (windows && permissions !== 'dontAsk') {
    args.push('-c', isolated ? 'windows.sandbox="mxc"' : 'windows.sandbox="unelevated"', '-c', 'allow_login_shell=false');
  }
  if (isolated || (area === 'chat' && watched)) {
    for (const feature of ['apps', 'computer_use', 'browser_use']) args.push('--disable', feature);
  }
  if (area === 'chat' && permissions !== 'dontAsk') args.push('-c', 'project_doc_max_bytes=0');
  if (isolated) args.push('--disable', 'skill_mcp_dependency_install');
  return args;
};

export const initializeParams = (apps: boolean): unknown => ({
  clientInfo: { name: 'faber', title: 'Faber', version: '0.0.0' },
  capabilities: {
    experimentalApi: true,
    requestAttestation: false,
    ...(apps ? { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } : {}),
  },
});

/**
 * The app server's request for what an app's host asks, on the thread's own MCP client. Undefined for a tool call: the app
 * server's `mcpServer/tool/call` goes straight to the server, past the person's approval rules and hooks.
 */
export const appRequest = (thread: string, request: AppRequest): { readonly method: string; readonly params: unknown } | undefined => {
  switch (request.kind) {
    case 'tools':
      return { method: 'mcpServerStatus/list', params: { threadId: thread, detail: 'toolsAndAuthOnly', limit: 100 } };
    case 'read':
      return { method: 'mcpServer/resource/read', params: { threadId: thread, server: request.server, uri: request.uri } };
    case 'call':
      return undefined;
  }
};

/** What the app server refused with, in its own words. */
export const refusedWith = (message: unknown): string | undefined => {
  const error = at(message, 'error');
  return error === null ? undefined : (str(at(error, 'message')) ?? valueText(error));
};

export const appAnswer = (request: AppRequest, message: unknown): AppAnswer => {
  const error = refusedWith(message);
  if (error !== undefined) return { error };
  const result = at(message, 'result');
  if (request.kind !== 'tools') return { ok: result };
  // ponytail: one page of 100 servers; follow `nextCursor` if anyone ever has more.
  const tools = at(
    list(at(result, 'data')).find((server) => at(server, 'name') === request.server),
    'tools',
  );
  if (!isObject(tools)) return { error: 'server not connected' };
  return { ok: { tools: keys(tools).map((name) => ({ ...(isObject(tools[name]) ? tools[name] : {}), name })) } };
};
