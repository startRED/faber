// Small stand-ins for the rest of the engine, enough to see what the Codex driver asks of it.
import type { CodexThread, OneTool, ReadRules } from '../../../src/drivers/codex/rules.ts';
import type { Permissions, Tuning } from '../../../src/drivers/contract.ts';
import type { Json } from '../../../src/drivers/json.ts';

const tool = (NAME: string, TOOL: string): OneTool => ({ NAME, TOOL, codexTool: () => ({ type: 'function', name: NAME }) });
const set = (names: Readonly<Record<string, string>>) => ({
  codexTools: () => Object.keys(names).map((name) => ({ type: 'function', name })),
  toolOf: (name: string) => names[name],
});

/** A profile like the engine's: what the tests read of it, nothing more. */
const profile = (root: string, writable: boolean, network: boolean, home: Json): Json => ({
  default_permissions: 'faber',
  'permissions.faber': {
    network: { enabled: network },
    filesystem: { ':root': 'read', ':workspace_roots': { '.': writable ? 'write' : 'read' }, '~/.codex': 'deny', ...home },
  },
  sandbox_root: root,
});

export const PERSONA = 'PERSONA ';
export const rules: ReadRules = {
  access: {
    sandboxConfig: (root, writable) => ({
      ...profile(root, writable, false, {}),
      web_search: 'disabled',
      'sandbox_workspace_write.network_access': false,
      'shell_environment_policy.set': { TEMP: `${root}/.tmp`, HOME: root },
    }),
    dataSandboxConfig: (root, writable) => profile(root, writable, true, { 'data-folder': 'read' }),
    keepReadOnly: (config, paths) => {
      const { filesystem } = config['permissions.faber'] as { filesystem: Json };
      for (const path of paths) filesystem[path] = 'read';
    },
    touchesCredentials: (input, cwd) => /auth\.json|\.npmrc/.test(JSON.stringify(input)) && /\.codex/.test(`${cwd} ${JSON.stringify(input)}`),
    namesProtected: (_tool, input, _cwd, paths) => paths.some((path) => JSON.stringify(input).includes(path)),
    deniesDataWrite: (mode, _tool, input) => mode !== 'dontAsk' && JSON.stringify(input).includes('data-folder'),
  },
  words: {
    personaWith: (input, draws, own = '') => `${PERSONA}${input.name === undefined ? '' : `called ${input.name}. `}${draws ? '' : '(no drawing) '}${own}`,
    projectDetails: (_tuning, verify, helper) => `DETAILS${verify ? '+verify' : ''}${helper ? '+helper' : ''} `,
    APPS: 'APPS ',
    HELPERS: 'HELPERS ',
    BIGGER_OFFER: 'BIGGER ',
    ASSUMPTIONS: 'ASSUMPTIONS ',
    LEADS: 'LEADS ',
  },
  tools: {
    helper: { ...tool('helper', 'Helper'), TEAM_NAME: 'team', teamCodexTool: () => ({ type: 'function', name: 'team' }) },
    review: tool('review', 'Review'),
    browser: tool('browse', 'Browse'),
    sibling: tool('conversation', 'Conversation'),
    verify: tool('verify', 'Verify'),
    map: tool('map', 'Map'),
    faberTool: tool('faber', 'Faber'),
    progress: set({ plan: 'Plan', status: 'Status', wrap_up: 'WrapUp' }),
    toolbox: { ...set({ quota: 'Quota', catalog: 'Catalog', creative: 'Creative' }), CREATIVE: 'creative' },
    showView: set({ show_view: 'ShowView', view_guide: 'ViewGuide' }),
  },
  launch: { defaultModel: () => 'gpt-6-luna', EFFORT: 'medium', codexFolders: (folder) => [folder] },
};

export const threadOf = (permissions: Permissions = 'ask', more: Partial<CodexThread> = {}, tuning: Tuning = {}): CodexThread => ({
  cwd: 'project',
  permissions,
  tuning,
  helper: 'off',
  ...more,
});
