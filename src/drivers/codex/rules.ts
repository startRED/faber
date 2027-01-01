// What this driver asks of the rest of the engine. Every group is shaped like the module it stands for, so the composition
// is `{ access: permissions, helper, review, ... }` with the modules themselves; tests give small ones.
import type { Helper, Permissions, ServerLaunch, Subagents, Tuning } from '../contract.ts';
import type { Json } from '../json.ts';

/** engine-store/src/permissions.rs */
export interface AccessRules {
  /** The thread's `config` for Faber's own sandbox: no network, only `root` writable (or nothing). It reads the folder first. */
  sandboxConfig(root: string, writable: boolean): Json | Promise<Json>;
  /** The `config` that keeps a guarded thread out of Faber's data and the CLIs' sign-ins, but for its own copy there. */
  dataSandboxConfig(root: string, writable: boolean, ownCopy?: boolean): Json;
  /** Adds the person's "never touch" paths to a config made above, in place. */
  keepReadOnly(config: Json, paths: readonly string[]): void;
  touchesCredentials(input: unknown, cwd: string | undefined, env: (name: string) => string | undefined): Promise<boolean> | boolean;
  namesProtected(tool: string, input: unknown, cwd: string | undefined, paths: readonly string[]): Promise<boolean> | boolean;
  deniesDataWrite(mode: Permissions, tool: string, input: unknown, cwd: string | undefined, copy?: readonly string[]): Promise<boolean> | boolean;
}

/** engine-drivers/src/persona.rs, and `HELPERS` of helper.rs */
export interface WordRules {
  personaWith(input: { readonly name?: string; readonly tuning: Tuning; readonly research?: 'plan' | 'report' }, draws: boolean, own?: string): string;
  projectDetails(tuning: Tuning, verify: boolean, helper: boolean): string;
  readonly APPS: string;
  readonly HELPERS: string;
  readonly BIGGER_OFFER: string;
  readonly ASSUMPTIONS: string;
  readonly LEADS: string;
}

/** A tool Faber offers: `NAME` on the wire, `TOOL` on screen. */
export interface OneTool {
  readonly NAME: string;
  readonly TOOL: string;
  codexTool(): Json;
}
/** A module that offers several tools. */
export interface ToolSet {
  codexTools(): readonly Json[];
  /** The name on screen of one of its tools, undefined for any other. */
  toolOf(name: string): string | undefined;
}
export interface ToolRules {
  readonly helper: OneTool & { readonly TEAM_NAME: string; teamCodexTool(): Json };
  readonly review: OneTool;
  readonly browser: OneTool;
  readonly sibling: OneTool;
  readonly verify: OneTool;
  readonly map: OneTool;
  readonly faberTool: OneTool;
  /** src/drivers/progress.ts */
  readonly progress: ToolSet;
  readonly toolbox: ToolSet & { readonly CREATIVE: string };
  readonly showView: ToolSet;
}

export interface LaunchRules {
  /** The last resort for a caller that chose no model and knows no account. */
  defaultModel(): string;
  readonly EFFORT: string;
  /** The folders whose `.codex` a thread in `folder` would load, as Codex names them (engine-projects/src/project_settings.rs). */
  codexFolders(folder: string): readonly string[] | Promise<readonly string[]>;
}

export interface CodexRules {
  readonly access: AccessRules;
  readonly words: WordRules;
  readonly tools: ToolRules;
  readonly launch: LaunchRules;
}
/** The rules with the folder of the thread already read, so the rest of a request is built at once. */
export interface ReadRules extends CodexRules {
  readonly access: Omit<AccessRules, 'sandboxConfig'> & { sandboxConfig(root: string, writable: boolean): Json };
}

/**
 * What Faber's tool store hands to a Codex thread: the part of the contract's `ToolDelivery` this driver reads.
 */
export interface CodexDelivery {
  /** The catalog's skill root for the whole process. */
  readonly skills?: string;
  /** Immutable project context for a project's own thread. */
  readonly startCard?: string;
  /** The catalog's servers, then the person's own. */
  readonly launches: readonly ServerLaunch[];
  readonly disabledServers: readonly string[];
  /** `project_skill_descriptions(Codex)`. */
  readonly projectSkillDescriptions?: string;
  readonly skillInstructions?: string;
  /** `guide.note()`: goes into a new thread only. */
  readonly guideNote?: string;
  readonly agentOverrides: readonly (readonly [string, unknown])[];
  /** The project's own `SKILL.md` files this session is told to skip. */
  readonly skillsOff: readonly string[];
  /** Codex may load the folder's `.codex`: there is none, or the person trusted it. */
  readonly ownConfig: boolean;
  /** The project's `AGENTS.md` files as text, for a folder whose own config stays out. */
  readonly codexInstructions?: string;
  /** Tells the server at `initialize` that the window can draw MCP Apps. */
  readonly drawsApps: boolean;
}
export const NO_DELIVERY: CodexDelivery = {
  launches: [],
  disabledServers: [],
  agentOverrides: [],
  skillsOff: [],
  ownConfig: false,
  drawsApps: false,
};

/** One conversation inside the shared process. */
export interface CodexThread {
  /** The person asked for a temporary Chat: the CLI must not keep its thread. */
  readonly temporary?: boolean;
  readonly cwd: string;
  readonly model?: string;
  readonly effort?: string;
  readonly resume?: string;
  /** The person's visible title; internal questions leave it out. */
  readonly title?: string;
  /** A side question (such as routing) with its own instructions: it reads nothing and runs nothing. */
  readonly instructions?: string;
  readonly userName?: string;
  readonly research?: 'plan' | 'report';
  /** The person's Chat group words, passed unchanged beside Faber's persona. */
  readonly groupInstructions?: string;
  readonly modelInstructions?: { readonly text: string };
  readonly permissions: Permissions;
  /** Resets the server's sticky Plan mode once, after resuming a thread approved to run. */
  readonly leavePlan?: boolean;
  readonly tuning: Tuning;
  readonly helper: Helper;
  readonly browse?: boolean;
  readonly conversations?: boolean;
  readonly leads?: boolean;
  readonly verify?: boolean;
  readonly progress?: boolean;
  readonly faber?: boolean;
  /** The models of Codex's own subagents. */
  readonly subagents?: Subagents;
}

/** Whether `show_view` goes to this thread: a helper, a reviewer, a side question and Faber's own requests do not draw. */
export const draws = (thread: CodexThread): boolean =>
  thread.instructions === undefined && (thread.helper === 'off' || thread.helper === 'offers');
