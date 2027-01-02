// What a thread and a turn are asked with: `thread/start`, `thread/resume`, `turn/start` and `turn/steer`.
import { guarded } from '../contract.ts';
import type { Area, Permissions, ServerLaunch, Tuning, UserTurn } from '../contract.ts';
import type { Json } from '../json.ts';
import { draws } from './rules.ts';
import type { CodexDelivery, CodexThread, ReadRules, WordRules } from './rules.ts';

const CHAT_INSTRUCTIONS =
  "You are a helpful, precise assistant in a chat app. Answer in the language of the user's latest message, even when files or tools use another. Use Markdown when it helps. Your working folder belongs to this conversation: run code and create files there when it helps, and mention the files you create.";
const RUN_COMMAND = {
  name: 'run_command',
  description:
    "Run one literal command in the working folder through Faber's sandbox. Supports read-only git inspection, local deletion, builds, tests and local scripts; rejects shell expansion, compound commands and git mutations.",
  inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'], additionalProperties: false },
};
const ISOLATED_SEARCH =
  '\n\nIn run_command, search files with rg PATTERN . or rg PATTERN FILE. Use -t TYPE to filter file types. With no path, rg can read the empty input stream. If Git exclude metadata cannot be read, retry rg with --no-ignore-exclude.';

const ACCESS: Readonly<Record<Permissions, { readonly sandbox: string; readonly approvalPolicy: string; readonly approvalsReviewer?: string }>> = {
  // "untrusted": everything but a short list of plain reads asks first, file changes inside the working folder included.
  ask: { sandbox: 'workspace-write', approvalPolicy: 'untrusted', approvalsReviewer: 'user' },
  acceptEdits: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  plan: { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  auto: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  dontAsk: { sandbox: 'danger-full-access', approvalPolicy: 'never' },
  isolated: { sandbox: 'workspace-write', approvalPolicy: 'never' },
};

/** `params.config`, made when missing. */
export const configOf = (params: Json): Json => {
  params['config'] ??= {};
  return params['config'] as Json;
};
const offer = (params: Json, tools: readonly unknown[]): void => {
  if (tools.length > 0) params['dynamicTools'] = [...((params['dynamicTools'] as unknown[] | undefined) ?? []), ...tools];
};
const boundary = (config: Json): Json => ({ ...config, 'features.shell_tool': false });

/**
 * What both `thread/start` and `thread/resume` share. Ask keeps writes inside the working folder and asks before every
 * command that is not a plain read and before every file change, inside that folder too. The other guarded modes (R140) keep
 * that sandbox and ask only for what leaves it: Accept edits and Auto let `on-request` decide, Plan makes the folder
 * read-only, and Auto sends what remains to Codex's own reviewer (`auto_review`). The reviewer is named in every guarded
 * mode, so a person's own config file cannot pick a looser one.
 * Full access runs without Codex's sandbox and never asks. Isolated runs Faber's own sandbox and fails what it does not allow.
 *
 * Full access cannot keep Codex away from the credential folders: Codex's only filesystem deny rules live in a permission
 * profile, and on Windows a profile that grants the whole disk and denies a few folders is refused when any drive letter is
 * unreachable, or needs the elevated sandbox. The same limit is written in docs/security-r97-review.md.
 */
export const codexThread = (area: Area, model: string | undefined, permissions: Permissions, access: Pick<ReadRules['access'], 'sandboxConfig'>): Json => {
  const thread: Json = { ...(model === undefined ? {} : { model }), ...ACCESS[permissions] };
  if (permissions === 'isolated') {
    delete thread['sandbox'];
    thread['config'] = boundary(access.sandboxConfig('.', true));
    thread['dynamicTools'] = [RUN_COMMAND];
  }
  if (area === 'chat') thread['baseInstructions'] = CHAT_INSTRUCTIONS;
  return thread;
};

/**
 * The settings that go into the thread's `config` (R140): web search always, and the two Codex-only choices when the person
 * made one. Only the person's own Chat and project sessions get them: an internal question never does.
 */
const tuned = (tuning: Tuning): Json => {
  const web = { off: 'disabled', cached: 'cached', live: 'live' }[tuning.web ?? 'off'];
  const { summary = 'default', replyStyle } = tuning;
  const verbosity = replyStyle === 'short' ? 'low' : replyStyle === 'explained' ? 'high' : undefined;
  return {
    web_search: web,
    ...(summary === 'default' ? {} : { model_reasoning_summary: summary }),
    ...(verbosity === undefined ? {} : { model_verbosity: verbosity }),
  };
};

/** Developer instructions sit beside Codex's own, so a project keeps its default prompt. */
export const developerWords = (area: Area, t: CodexThread, words: WordRules): string => {
  const tuning = t.tuning;
  const input = {
    tuning,
    ...(t.userName === undefined ? {} : { name: t.userName }),
    ...(t.research === undefined ? {} : { research: t.research }),
  };
  // The guarded modes ask for, or leave out, what reaches the person's accounts.
  const parts = [words.personaWith(input, draws(t), draws(t) && t.permissions === 'dontAsk' ? words.APPS : '')];
  if (area === 'project') {
    parts.push(words.projectDetails(tuning, t.verify === true, t.helper === 'is' || t.helper === 'reviewer'));
    if (t.helper === 'offers') parts.push(words.HELPERS);
    if (t.progress) parts.push(words.BIGGER_OFFER);
    if (t.progress && tuning.assumptions) parts.push(words.ASSUMPTIONS);
    if (t.leads) parts.push(words.LEADS);
  }
  if (t.groupInstructions !== undefined) parts.push(`\n\nThe person's instructions for this chat group:\n${t.groupInstructions}`);
  if (t.modelInstructions !== undefined) parts.push(`\n\n${t.modelInstructions.text}`);
  if (t.permissions === 'isolated') parts.push(ISOLATED_SEARCH);
  return parts.join('');
};

/** Faber's tools, each where the conversation offers it. */
const offeredTools = (t: CodexThread, { tools }: ReadRules): readonly unknown[] => {
  const { tuning } = t;
  const creative = (tool: Json): boolean => tuning.benchCreativeOff !== true || tool['name'] !== tools.toolbox.CREATIVE;
  return [
    ...(t.helper === 'offers' ? [tools.helper.codexTool()] : []),
    ...(t.helper === 'is' ? [tools.helper.teamCodexTool()] : []),
    ...(t.browse ? [tools.browser.codexTool()] : []),
    ...(t.conversations ? [tools.sibling.codexTool()] : []),
    ...(t.verify && !tuning.benchChecksOff ? [tools.verify.codexTool()] : []),
    ...(t.verify ? [tools.map.codexTool()] : []),
    ...(t.progress && !tuning.benchReviewOff ? [tools.review.codexTool()] : []),
    ...(t.progress ? [...tools.progress.codexTools(), ...tools.toolbox.codexTools().filter(creative)] : []),
    ...(draws(t) ? tools.showView.codexTools() : []),
    ...(t.faber ? [tools.faberTool.codexTool()] : []),
  ];
};

/**
 * An internal question keeps the same credential and network boundary as the person's turns, with its working folder
 * read-only: legacy read-only still permits disk-wide reads. On Windows the shell cannot start under that profile ("MXC
 * launcher: failed to create the process security environment", Codex 0.162), so it answers from Faber's record alone.
 * There is nothing to resume later, so it stays out of the person's Codex history.
 */
const asQuestion = (params: Json, t: CodexThread, instructions: string, access: ReadRules['access']): void => {
  params['baseInstructions'] = instructions;
  delete params['sandbox'];
  params['config'] = boundary(access.sandboxConfig(t.cwd, false));
  delete params['dynamicTools'];
  params['approvalPolicy'] = 'never';
  params['ephemeral'] = true;
};

const asConversation = (params: Json, area: Area, t: CodexThread, rules: ReadRules): void => {
  const { access } = rules;
  if (!t.tuning.benchPersonaOff) params['developerInstructions'] = developerWords(area, t, rules.words);
  // A helper itself leaves no history to resume (R161).
  if (t.helper === 'is' || t.helper === 'reviewer') params['ephemeral'] = true;
  offer(params, offeredTools(t, rules));
  if (t.permissions === 'isolated') params['config'] = boundary(access.sandboxConfig(t.cwd, true));
  else params['config'] = tuned(t.tuning);
  if (guarded(t.permissions)) {
    delete params['sandbox'];
    Object.assign(configOf(params), access.dataSandboxConfig(t.cwd, t.permissions !== 'plan'));
  }
};

const isAbsolute = (path: string): boolean => (process.platform === 'win32' ? /^([a-z]:[\\/]|[\\/]{2})/i.test(path) : path.startsWith('/'));

export interface Asked {
  readonly method: string;
  readonly params: Json;
}
/** Rule 2 of docs/product/models.md: a thread always names its model, whoever forgot to choose one. */
export const threadParams = (area: Area, t: CodexThread, rules: ReadRules): Asked => {
  const model = t.model !== undefined && t.model !== '' ? t.model : rules.launch.defaultModel();
  const params = codexThread(area, model, t.permissions, rules.access);
  if (t.temporary) params['ephemeral'] = true;
  if (t.instructions === undefined) asConversation(params, area, t, rules);
  else asQuestion(params, t, t.instructions, rules.access);
  if (t.tuning.publishApproval) {
    // A custom native role can carry its own configuration. Only helpers launched by Faber inherit its gate.
    Object.assign(configOf(params), { 'agents.enabled': false, 'features.multi_agent': false, 'features.multi_agent_v2': false });
  }
  // The documented defaults of every agent Codex spawns by itself without naming a model.
  if (t.subagents && area === 'project' && t.helper === 'offers' && t.instructions === undefined) {
    const { model: builder, effort } = t.subagents.build;
    configOf(params)['agents.default_subagent_model'] = builder;
    if (effort !== undefined) configOf(params)['agents.default_subagent_reasoning_effort'] = effort;
  }
  if ((t.permissions !== 'dontAsk' || t.instructions !== undefined) && isAbsolute(t.cwd)) params['runtimeWorkspaceRoots'] = [t.cwd];
  params['cwd'] = t.cwd;
  if (t.resume === undefined) return { method: 'thread/start', params };
  // Dynamic tools persist with the thread; this API only accepts their definition on start.
  delete params['dynamicTools'];
  params['threadId'] = t.resume;
  return { method: 'thread/resume', params };
};

// --------------------------------------------------------------------------------------------------------------- the turn

const turnParams = (thread: string, turn: UserTurn): Json => ({
  threadId: thread,
  input: [
    ...(turn.images ?? []).map((image) => ({ type: 'image', url: `data:${image.mediaType};base64,${image.base64}` })),
    { type: 'text', text: turn.text, text_elements: [] },
  ],
});

/**
 * `expectedTurnId` makes Codex refuse the message if that turn is no longer the active one, so a steer never lands in a turn
 * the person did not mean. `clientUserMessageId` comes back as the `clientId` of the user message item.
 */
export const steerParams = (thread: string, expectedTurn: string, turn: UserTurn, tag: string): Json => ({
  ...turnParams(thread, turn),
  expectedTurnId: expectedTurn,
  clientUserMessageId: tag,
});

/**
 * Collaboration mode selects Codex's actual planning prompt; a read-only sandbox alone is not Plan mode. The server keeps its
 * current mode, so Plan goes only with a Plan turn, and `leavePlan` once takes it back. It uses the model the thread's own
 * reply named, never a guess. Every turn names its effort, never the account's own (rule 2 of docs/product/models.md).
 */
export const startParams = (
  thread: string,
  t: CodexThread,
  model: string,
  turn: UserTurn,
  launch: { readonly leavePlan: boolean; readonly effort: string },
): Json => {
  const effort = t.effort !== undefined && t.effort !== '' ? t.effort : launch.effort;
  const plan = t.permissions === 'plan';
  const params: Json = { ...turnParams(thread, turn), effort };
  if ((plan || launch.leavePlan) && t.instructions === undefined && model !== '') {
    params['collaborationMode'] = {
      mode: plan ? 'plan' : 'default',
      settings: { model, reasoning_effort: effort, developer_instructions: null },
    };
  }
  return params;
};

// ------------------------------------------------------------------------------------------- what Faber's tool store adds

/** Faber's servers, and off every one the CLI has of its own. All in one table: with a dotted key beside it Codex drops one. */
export const addServers = (params: Json, servers: readonly ServerLaunch[], off: readonly string[], disabled: readonly string[]): void => {
  const table: Json = Object.fromEntries(off.map((name) => [name, { enabled: false }]));
  for (const { name, remote, command, args, env } of servers) {
    const enabled = !disabled.includes(name);
    table[name] = remote
      ? { url: remote.url, http_headers: remote.headers, enabled }
      : // Codex starts MCP with its safe baseline; inherit no additional shell variables from user config.
        { command, args, env, env_vars: [], enabled };
  }
  if (Object.keys(table).length > 0) configOf(params)['mcp_servers'] = table;
};

/**
 * The project's own skills that are not in use (R606) are switched off for this thread alone: one `skills.config` entry per
 * `SKILL.md`. So are the ones installed in the CLI alone (`outside`). The person's `config.toml` is never written. A CLI that
 * refuses the entry fails the thread, so nothing starts; one that ignored it would load the skill (docs/design/project-skills.md).
 */
export const skipSkills = (params: Json, delivery: Pick<CodexDelivery, 'skillsOff'> | undefined, outside: readonly string[]): void => {
  const off = [...new Set([...(delivery?.skillsOff ?? []), ...outside])];
  if (off.length > 0) configOf(params)['skills.config'] = off.map((path) => ({ path, enabled: false }));
};

/** More words after the ones already there. */
export const addWords = (params: Json, words: string): void => {
  const before = params['developerInstructions'];
  params['developerInstructions'] = `${typeof before === 'string' ? before : ''}\n\n${words}`;
};

/**
 * Keeps Codex from loading a project's own `.codex` (servers and hooks it starts by itself) unless the launch said it may.
 * Its service trusts the folder of any thread that may write, for good; a level named in the thread's settings wins over
 * that record. Codex then skips `AGENTS.md` as well, so a project session gets it as text.
 */
export const holdProjectConfig = (params: Json, folders: readonly string[], delivery: CodexDelivery | undefined, asks: boolean): void => {
  if (delivery?.ownConfig && !asks) return;
  if (folders.length > 0) {
    configOf(params)['projects'] = Object.fromEntries(folders.map((folder) => [folder, { trust_level: 'untrusted' }]));
  }
  if (!asks && delivery?.codexInstructions !== undefined) addWords(params, delivery.codexInstructions);
};
