// What an agent may ask to change of Faber itself: the card the person reads, which Faber builds from its own catalog, the
// sentences the agent hears, and the line that stays in the record. The model writes no word of a card.
import { SERVER } from './definitions.ts';
import { takeChars } from '../../lib/text.ts';
import type { PluginDefinition, ToolItem } from '../../shared/projects.ts';

/** The cards' names in the reply. They are Faber's own, never a CLI's request. */
export type ChangeKind = 'install' | 'switch' | 'remove' | 'update' | 'repair';
export const changeTool = (kind: ChangeKind | 'bring'): string => `faber.tools.${kind}`;
const SELF_CHANGES: ReadonlySet<string> = new Set([...(['install', 'switch', 'remove', 'update', 'repair', 'bring'] as const).map(changeTool), 'faber.settings.web_search']);
export const isSelfChange = (tool: string): boolean => SELF_CHANGES.has(tool);

export const PERSONS_SKILL = 'This skill is the person\'s own version: only they switch or remove it, in Catalog. You may leave a changed version there with skill_draft. Do not retry.';
export const PERSON_ONLY = 'Only the person turns computer control on, in Catalog. Do not retry.';
export const NOT_ALLOWED = 'The person said no. Do not retry; they can install it from Catalog.';
export const ALREADY = 'Already installed.';
export const REINSTALL = 'It needs reinstalling; the person does that in Catalog.';
export const SWITCHED_OFF = 'It is installed but switched off; the person turns it on in Catalog.';
export const REMOVED = 'The person removed it; they can bring it back in Catalog.';
export const BUSY = 'Another install of it is already running; nothing was changed.';
export const NO_RECORD = 'Nothing was changed: Faber could not write its record of the install.';
export const UPDATING = 'Faber is about to restart for an update, so nothing was installed. Ask again afterwards.';
export const NO_NODE = 'Needs Node.js to run, which is not installed on this computer. Nothing was changed.';
export const FAILED = 'Download failed; nothing changed.';
export const UNKNOWN = 'No tool with that id is in the catalog. Search it first and use a Faber Kit id from the results; unchecked public discoveries cannot be installed yet, by Faber or by you.';
export const WAITING = "Another install is already waiting for the person's answer. Wait for it, then ask again.";
/** About something the person has in a CLI and not in Faber. */
export const NOWHERE = 'Faber does not have it, and nothing of that name is set up for an AI on this computer. Look for a tool for the job with query, or tell the person they can add their own in Catalog. Do not look for it in the folders of the AI programs.';
export const STAYS_OUT = 'The person has it in an AI program, outside Faber, and it cannot be brought in: it is a plugin or a hook without a skill of its own. Say so and go on without it.';
export const NOT_BROUGHT = 'It could not be brought in; nothing changed. The person can try it in Catalog, under "Outside Faber".';
export const isHere = (id: string): string => `Faber already has it: ${id}. Use it, or install it with this tool when it is not installed yet.`;
export const needsValues = ({ name, needs }: { readonly name: string; readonly needs: readonly string[] }): string =>
  `The person has ${JSON.stringify(name)} outside Faber, and it needs values only they can write (${needs.map((one) => JSON.stringify(one)).join(', ')}). Tell them to open Catalog, "Outside Faber", and click to bring it. Never ask for a key here or look for one yourself. Go on with what does not depend on it.`;
export const broughtServer = (name: string): string => `The person allowed it. Faber now has the tool server ${name}. Nothing of it runs yet: open it with \`${SERVER}\` when this request needs it.`;
export const broughtSkill = (id: string, folder: string | undefined, text: string | undefined): string =>
  `The person allowed it. Faber now has the skill ${id}. Follow it for this request${folder === undefined ? '' : `; its other files are in ${folder}`}.${text === undefined ? '' : `\n\n${takeChars(text, 40_000)}`}`;
export const PLAN = 'Faber is in Plan or Isolated mode, which changes nothing here. The person can install it from Catalog.';
export const NOT_HERE = "Faber installs tools only for a project's own agent.";

/** The pinned version an install brings: a server's release, or the start of a commit. */
export const versionOf = ({ server, commit }: ToolItem): string => server?.version ?? commit.slice(0, 7);
/** The page of the pinned source. */
export const homeOf = ({ runtime, repo, commit, path }: ToolItem): string => {
  if (!runtime) return `https://github.com/${repo}/tree/${commit}/${path}`;
  return repo.startsWith('kenney.nl/') ? `https://kenney.nl/assets/${repo.slice(10)}` : `https://github.com/${repo}`;
};
/** Whether Node starts it, or a part of it. */
export const requiresNode = (item: ToolItem, plugin: PluginDefinition | undefined): boolean => item.server !== undefined || (plugin?.parts.some((part) => part.server != null) ?? false);
export const kindOf = ({ runtime, server }: ToolItem, plugin: boolean): 'audio runtime' | 'tool server' | 'plugin' | 'skill' =>
  server !== undefined || runtime?.capability === 'computer' ? 'tool server' : runtime ? 'audio runtime' : plugin ? 'plugin' : 'skill';

/** The card of a change. `code`: it runs code on this computer, which the card says. */
export function installCard(item: ToolItem, plugin: PluginDefinition | undefined): Record<string, unknown> {
  const { runtime, server, id, repo, license } = item;
  const kind = runtime ? 'runtime' : server ? 'server' : plugin ? 'plugin' : 'skill';
  const code = requiresNode(item, plugin) || runtime?.kind === 'python' || (runtime?.command.endsWith('.exe') ?? false);
  return { kind, id, repo, license, version: versionOf(item), server: server !== undefined, code, ...(runtime ? { runtime } : {}) };
}
export const installed = (item: ToolItem, plugin: boolean): string =>
  `Installed ${item.id} (${kindOf(item, plugin)}, licence ${item.license}) from github.com/${item.repo} at ${versionOf(item)}. ${item.server ? `Open it with \`${SERVER}\` when a step needs it` : 'It loads in a new conversation, not this one'}.`;

/** One decision about Faber itself or its result: when, what, from which pin to which, how it was allowed. No path and no
 * words of anybody: it stays on this computer. */
export interface Change {
  readonly at: number;
  readonly kind: ChangeKind;
  readonly item: Pick<ToolItem, 'id' | 'commit'>;
  /** The pin that was there, for an update or a repair. */
  readonly from?: string;
  readonly enabled?: boolean;
  readonly how: string;
  readonly result: string;
  /** Empty when the person did it on the screen. */
  readonly conversation: string;
}
export function changeLine({ at, kind, item: { id, commit }, from, enabled, how, result, conversation }: Change): Record<string, unknown> {
  const pins = {
    install: { from: null, to: commit },
    switch: { from: commit, to: commit, enabled },
    remove: { from: commit, to: null },
    update: { from, to: commit },
    repair: { from, to: commit },
  }[kind];
  return { at, kind: `tools.${kind}`, id, ...pins, how, result, conv: conversation };
}
