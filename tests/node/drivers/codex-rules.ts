// Small stand-ins for the rest of the engine, enough to see what the Codex driver asks of it.
import type { CodexRules, CodexThread, OneTool } from '../../../src/drivers/codex/rules.ts';
import type { Permissions, Tuning } from '../../../src/drivers/codex/contract.ts';
import type { Json } from '../../../src/drivers/codex/json.ts';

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

// USD per million tokens: input, cached input, cache write, output.
const PRICES: Readonly<Record<string, readonly [number, number, number, number]>> = { 'gpt-6-luna': [0.1, 0.01, 0.125, 0.5] };

export const PERSONA = 'PERSONA ';
export const rules: CodexRules = {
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
    personaWith: (input, draws) => `${PERSONA}${input.name === undefined ? '' : `called ${input.name}. `}${draws ? '' : '(no drawing) '}`,
    projectDetails: (_tuning, verify, helper) => `DETAILS${verify ? '+verify' : ''}${helper ? '+helper' : ''} `,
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
  reading: {
    apiPriceForPrompt: (model, input, output, read, write, _write1h, prompt) => {
      const price = PRICES[model];
      if (!price) return undefined;
      const long = prompt > 272_000;
      const fresh = Math.max(0, input - read - write);
      return ((fresh * price[0] + read * price[1] + write * price[2]) * (long ? 2 : 1) + output * price[3] * (long ? 1.5 : 1)) / 1e6;
    },
    codexSignals: () => ({}),
    codexAccount: (message) => {
      const plan = (message as { params?: { planType?: string } }).params?.planType;
      return plan === undefined ? {} : { plan };
    },
    fromCodex: (info) => (info === 'usageLimitExceeded' ? 'quota' : undefined),
    fromText: () => undefined,
    reason: (generic, kind) => (kind === undefined ? generic : `reason.${kind}`),
    failureReason: (terminal) => (terminal === 'interrupted' ? 'reason.interrupted' : 'reason.failed'),
    parts: (_blocks, more) => more,
    jsonPart: (value) => (value === null ? undefined : { type: 'json', value }),
    reported: (rows, status) =>
      rows.flatMap((row) => {
        const { name, [status]: state } = row as Record<string, unknown>;
        return typeof name === 'string' ? [{ name, ...(typeof state === 'string' ? { status: state } : {}) }] : [];
      }),
    cleanVersion: (version) => version.slice(0, 40),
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
