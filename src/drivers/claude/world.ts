// What a start of Claude Code takes from the rest of Faber: the permission rules, the words of the persona, this PC.
import type { Tuning } from '../contract.ts';

/** The value of an environment variable, or undefined. */
export type Var = (name: string) => string | undefined;

/** contract-request: src/store/permissions.ts (engine-store/src/permissions.rs), under the same names. */
export interface PermissionPaths {
  /** Where the documented variables moved the CLIs' sign-ins: a path with forward slashes, and whether it is a file. */
  relocatedCredentials(env: Var): readonly (readonly [path: string, file: boolean])[];
  relocatedSignIns(env: Var): readonly string[];
  /** An absolute path as a permission rule writes it: `//c/Users/me/x`. */
  claudeRulePath(path: string): string;
  /** The rules that close Faber's data at `root`, except the copy the session works in. */
  storeEditRules(root: string, own: readonly string[]): readonly string[];
  /** The variables that keep a sandboxed command away from the person's accounts. */
  childEnv(root: string): Readonly<Record<string, string>>;
}

/** contract-request: src/drivers/persona.ts and src/drivers/helper.ts (`HELPERS`), under the same names. */
export interface PersonaInput {
  readonly name?: string;
  readonly tuning: Tuning;
  readonly research?: string;
}
export interface ClaudeWords {
  personaWith(input: PersonaInput, draws: boolean): string;
  /** What a model on this PC hears instead of all the rest. */
  local(input: PersonaInput, project: boolean, helper: boolean): string;
  projectDetails(tuning: Tuning, verify: boolean, helper: boolean): string;
  readonly HELPERS: string;
  readonly BIGGER_OFFER: string;
  readonly ASSUMPTIONS: string;
  readonly LEADS: string;
}

export interface ClaudeWorld {
  readonly env: Var;
  readonly windows: boolean;
  readonly paths: PermissionPaths;
  readonly words: ClaudeWords;
  /** Every folder that holds Faber's data now (`Store::data_roots`). */
  readonly dataRoots: readonly string[];
  /** The names of Faber's original skills (`guide::ORIGINAL_SKILLS`). */
  readonly originalSkills: readonly string[];
  /** The model a start gets when nobody chose (`router::default_model`). */
  readonly defaultModel: string;
}

// contract-request: src/projects/project/git.ts.
/** A path without the verbatim prefix of Windows. */
export const nativePath = (path: string): string =>
  path.startsWith('\\\\?\\UNC\\') ? `\\\\${path.slice(8)}` : path.startsWith('\\\\?\\') ? path.slice(4) : path;

/** The rule path of a place on this PC. */
export const rulePath = (paths: PermissionPaths, path: string): string => paths.claudeRulePath(nativePath(path));
