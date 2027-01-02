// What one session gets of the checked copy, and the words that tell it so. Nothing here waits or reads a file.
import type { Permissions, ServerLaunch } from '../../../contract/driver.ts';
import { byCodePoint, byteLength, cutBytes, trimEnd } from '../../../lib/text.ts';
import type { Area, KitReport, Vendor } from '../../../shared/model.ts';
import type { KitSelection, ToolItem } from '../../../shared/projects.ts';
import { nativePath } from '../../project/git.ts';
import { frontValue } from '../../project_skills/front.ts';
import { COMPACT_INDEX_BUDGET, renderCompactIndex, type UsageProfile } from './profile.ts';
import { jobAllowsSkill, named, readsOnly } from './selection.ts';
import type { Snapshot } from './snapshot.ts';
import { hasNativeParts, isComputer, launchName, serves } from './store.ts';
import { onStacks } from './uses.ts';

/** One byte per token is deliberately careful, with the skills' whole instructions and what frames them. */
export const CONTEXT_BUDGET = 16 * 1024;
const DESCRIPTION_LIMIT = 160;
const MAX_ITEMS = 6;
const SERVER_COST = 4096;
/** The runtime lines share the 6,000 bytes of the Projects index and take at most this part of it. */
const RUNTIME_INDEX_BUDGET = 2_000;
export const RUNTIME_INDEX_HEAD = '\nInstalled audio runtimes, not loaded for this session. Run one only when the current step needs audio of its kind; otherwise ignore them.\n';

export const isClaude = (vendor: Vendor): boolean => vendor === 'claude' || vendor === 'local';

const shortDescription = (text: string): string => (byteLength(text) <= DESCRIPTION_LIMIT ? text : `${trimEnd(cutBytes(text, DESCRIPTION_LIMIT - 3))}...`);
/** A skill's own description on one short line. */
export const checkedDescription = (body: string, fallback: string): string => shortDescription(frontValue(body, 'description') ?? fallback);

/** Everything switched on, checked and copied once for every session. */
export interface Ready {
  readonly generation: number;
  readonly items: readonly ToolItem[];
  /** Missing when nothing is switched on. */
  readonly snapshot: Snapshot | undefined;
  readonly servers: readonly ServerLaunch[];
  /** Each skill's instructions as a session is given them, and each runtime's line. */
  readonly texts: ReadonlyMap<string, string>;
  readonly profiles: ReadonlyMap<string, UsageProfile>;
  /** Only in the copy an earlier start of Faber left: the programs that are on and not checked yet in this one. */
  readonly unchecked?: readonly ToolItem[];
}
/** The catalog as it is now. */
export interface Shelf {
  readonly resources: readonly ToolItem[];
  readonly installed: ReadonlyMap<string, string>;
  readonly selection: KitSelection;
  readonly failed: ReadonlySet<string>;
  readonly error: string | undefined;
  readonly ready: Ready | undefined;
}
export interface Wants {
  readonly vendor: Vendor;
  readonly area: Area;
  readonly permissions: Permissions;
  readonly request: string;
  /** Names switched off for the project. */
  readonly disabled: readonly string[];
  readonly stacks: ReadonlySet<string>;
  /** A helper's work, and the only skills it was given. */
  readonly job?: string;
  readonly skills?: readonly string[];
  /** Servers the conversation that asked for this helper has open. */
  readonly opened?: readonly string[];
}
export interface Choice {
  /** False while no checked copy is there, which is no change of the servers. */
  readonly catalogReady: boolean;
  readonly wants: Wants;
  readonly ready: Ready | undefined;
  readonly always: ReadonlySet<string>;
  /** Claude Code loads the snapshot as a plugin. */
  readonly plugin: boolean;
  readonly skills: string | undefined;
  readonly skillIds: readonly string[];
  readonly servers: readonly ServerLaunch[];
  /** Skills the index lists, those whose instructions go whole, and installed runtimes nobody loaded. */
  readonly listed: readonly string[];
  /** On, and for other kinds of project: the index only names them. */
  readonly elsewhere: readonly string[];
  /** The skills Claude Code loads by itself: what fits the project and what is pinned, whatever the request names, so the same
   * project keeps the same folder. */
  readonly loaded: readonly string[];
  readonly inline: readonly string[];
  readonly runtimes: readonly string[];
  /** Plugins whose commands and agents a project session gets. */
  readonly plugins: readonly string[];
  readonly report: KitReport;
}

export const eligible = (item: ToolItem, { area, permissions, disabled }: Pick<Wants, 'area' | 'permissions' | 'disabled'>): boolean =>
  permissions !== 'isolated' && !disabled.includes(item.id) && !disabled.includes(launchName(item))
  && (!serves(item) || (permissions === 'dontAsk' && (area === 'project' || item.chatSafe)));
/** Installed, switched on, undamaged and allowed here. */
export const usable = ({ installed, selection, failed }: Shelf, item: ToolItem, wants: Pick<Wants, 'area' | 'permissions' | 'disabled'>): boolean =>
  installed.has(item.id) && !selection.disabled.includes(item.id) && !failed.has(item.id) && eligible(item, wants);
/** Items are told apart by all they say, so a new pin under an old name is another tool. */
const same = (a: ToolItem, b: ToolItem | undefined): boolean => a === b || (b !== undefined && JSON.stringify(a) === JSON.stringify(b));
export const trusted = (resources: readonly ToolItem[], item: ToolItem): boolean => same(item, resources.find((one) => one.id === item.id));

/** Whether a helper's work and the skills it was given leave this item in. A job that only reads, reviews or advises never
 * operates the computer. */
function inScope(item: ToolItem, { job, skills }: Wants, pinned: boolean): boolean {
  if (isComputer(item) && job !== undefined) return false;
  const fits = serves(item) || job === undefined || jobAllowsSkill(job, item);
  if (skills) return skills.includes(item.id) && fits;
  return fits || (pinned && job === undefined);
}
/** A server is never started from a name in a project, where the AI opens it by itself (`engine/opened_servers.ts`). Chat has no
 * such tool: there the person's mark still brings one. */
const asks = ({ request, area }: Wants, item: ToolItem): boolean => named(request, item) && !(serves(item) && area === 'project');
/** How strongly the person asked for it: a skill given to a helper, a name, then a pin. Switching the control of the computer
 * on is the choice to load it: nobody has to name or pin it. */
const score = (item: ToolItem, wants: Wants, pinned: boolean): number =>
  (pinned || isComputer(item) || wants.opened?.includes(item.id) ? 50 : 0) + (asks(wants, item) ? 100 : 0) + (wants.skills?.includes(item.id) ? 200 : 0);

/** Keeps what fits in the session's context, in the order it was asked for. */
function fitting(items: readonly ToolItem[], ready: Ready, whole: (item: ToolItem) => boolean): ToolItem[] {
  let remaining = CONTEXT_BUDGET - 256;
  let count = 0;
  const length = (item: ToolItem): number => byteLength(ready.texts.get(item.id) ?? 'x'.repeat(CONTEXT_BUDGET));
  return items.filter((item) => {
    // The person switched it on: pins and a full budget never push it out unsaid.
    if (isComputer(item)) return true;
    const runtime = item.runtime !== undefined;
    const cost = item.server !== undefined ? SERVER_COST : runtime || whole(item) ? length(item) : 0;
    if (cost > remaining || (!runtime && count >= MAX_ITEMS)) return false;
    remaining -= cost;
    if (!runtime) count += 1;
    return true;
  });
}

const EMPTY = { plugin: false, skills: undefined, skillIds: [], servers: [], listed: [], elsewhere: [], loaded: [], inline: [], runtimes: [], plugins: [] } as const;
const ids = (items: readonly ToolItem[]): string[] => items.map((item) => item.id);

/**
 * The model chooses catalog skills and installed runtimes from the index (R601, R602); code keeps only the pins, the names a
 * person typed, the set given to a helper, and the stack, role, permission and on/off gates.
 */
export function choose(shelf: Shelf, wants: Wants): Choice {
  const { resources, installed, selection, ready } = shelf;
  const { vendor, area, permissions, request, stacks, job, skills } = wants;
  const always = new Set(selection.always);
  const empty = { ...EMPTY, wants, ready: undefined, always };
  if (permissions === 'isolated') return { ...empty, catalogReady: true, report: { ids: [], jobs: [], method: 'code' } };
  const scoped = (item: ToolItem): boolean => inScope(item, wants, always.has(item.id));
  // Only a skill the person names is offered for installing: Faber guesses none from the words.
  const suggested = skills
    ? undefined
    : resources.find((item) => scoped(item) && named(request, item) && item.tier !== 'retired' && eligible(item, wants) && !installed.has(item.id) && !selection.disabled.includes(item.id))?.id;
  const report: KitReport = { ids: [], jobs: [], method: 'code', ...(suggested === undefined ? {} : { suggested }), ...(shelf.error === undefined ? {} : { error: shelf.error }) };
  // A plugin shows every description it holds, so a copy that is not today's catalog is never used in part.
  if (!ready || ready.items.some((item) => !trusted(resources, item) || !installed.has(item.id) || selection.disabled.includes(item.id))) return { ...empty, catalogReady: false, report };

  // One that left the catalog reaches a session only by the person's own word.
  const kept = (item: ToolItem): boolean => item.tier !== 'retired' || always.has(item.id) || asks(wants, item);
  const current = ready.items.filter((item) => usable(shelf, item, wants) && kept(item) && scoped(item) && (!serves(item) || ready.servers.some(({ name }) => name === launchName(item))));
  // A pin or a name is the person's own word, and what a helper was given its lead's: it loads whatever the project's stack says. Chat has no stack at all.
  const fits = (item: ToolItem): boolean => always.has(item.id) || wants.opened?.includes(item.id) === true || skills?.includes(item.id) === true || (item.tier !== 'retired' && onStacks(item, stacks));
  const onStack = current.filter((item) => asks(wants, item) || fits(item));
  const scores = new Map(onStack.map((item) => [item.id, score(item, wants, always.has(item.id))]));
  const asked = onStack.filter((item) => scores.get(item.id)! > 0).sort((a, b) =>
    Number(always.has(b.id)) - Number(always.has(a.id)) || scores.get(b.id)! - scores.get(a.id)! || byCodePoint(a.id, b.id));
  const whole = (item: ToolItem): boolean => area === 'chat' || always.has(item.id) || item.runtime !== undefined;
  const items = fitting(asked, ready, whole);

  const project = area === 'project';
  const discovered = onStack.filter((item) => !serves(item));
  // A plugin would show a helper every skill of the shared copy.
  const filtered = skills !== undefined || readsOnly(job);
  const described = isClaude(vendor) && !filtered ? onStack.filter((item) => !serves(item) && (item.runtime === undefined || items.includes(item))) : items.filter((item) => !serves(item));
  const plugins = ready.snapshot?.plugins ?? [];
  const elsewhere = project ? current.filter((item) => !serves(item) && item.runtime === undefined && !onStack.includes(item)) : [];
  const shown = described.length > 0 || (project && (discovered.length > 0 || elsewhere.length > 0 || hasNativeParts(plugins)));
  return {
    catalogReady: true,
    wants,
    ready,
    always,
    plugin: shown && ready.snapshot?.plugin === true && !(isClaude(vendor) && filtered),
    skills: shown ? ready.snapshot?.skills : undefined,
    skillIds: ids(described),
    servers: ready.servers.filter(({ name }) => items.some((item) => name === launchName(item))),
    listed: ids(project ? discovered.filter((item) => item.runtime === undefined || items.includes(item)) : described),
    elsewhere: ids(elsewhere),
    loaded: ids(described.filter(fits)),
    inline: ids(items.filter((item) => !serves(item) && whole(item))),
    runtimes: ids(current.filter((item) => item.runtime !== undefined && !serves(item))),
    plugins: project && !filtered ? plugins.map((plugin) => plugin.id) : [],
    report: { ...report, ids: ids(items), ...(isClaude(vendor) ? { method: 'catalog' } : {}) },
  };
}

/** One line per installed runtime, so the model runs one only when a step needs that kind of audio. */
function runtimeIndex(texts: ReadonlyMap<string, string>, runtimes: readonly string[], budget: number): string | undefined {
  let text = RUNTIME_INDEX_HEAD;
  for (const id of runtimes) {
    const line = texts.get(id);
    if (line !== undefined && byteLength(text) + byteLength(line) <= Math.min(budget, RUNTIME_INDEX_BUDGET)) text += line;
  }
  return text === RUNTIME_INDEX_HEAD ? undefined : text;
}
function inChat(text: string, id: string): string {
  const at = text.indexOf(':\n');
  return `\nCatalog skill ${id} (provided instructions only; supporting files are unavailable in Chat):\n${at < 0 ? text : text.slice(at + 2)}`;
}

/** The instructions that go whole, within the budget the servers leave; and which skills those are. */
export function instructions({ ready, wants, inline, runtimes, servers }: Choice): { readonly text: string | undefined; readonly inline: readonly string[] } {
  if (!ready) return { text: undefined, inline: [] };
  const chat = wants.area === 'chat';
  let remaining = Math.max(0, CONTEXT_BUDGET - 256 - servers.length * SERVER_COST);
  let text = '';
  const kept = inline.filter((id) => {
    const own = ready.texts.get(id);
    if (own === undefined) return false;
    const body = chat ? inChat(own, id) : own;
    if (byteLength(body) > remaining) return false;
    remaining -= byteLength(body);
    text += body;
    return true;
  });
  // Chat has no catalog index, so the runtimes it may use are listed after the loaded instructions.
  if (chat) text += runtimeIndex(ready.texts, runtimes.filter((id) => !kept.includes(id)), remaining) ?? '';
  return { text: text || undefined, inline: kept };
}

/** The index a project session chooses from. The runtimes are listed apart with their command, all of them, so naming one
 * never changes the index's cached bytes. */
export function skillIndex(choice: Choice): string | undefined {
  const { ready, wants, report, listed, elsewhere, loaded, runtimes, skills, plugin, always } = choice;
  if (!ready || wants.area !== 'project') return undefined;
  const audio = runtimeIndex(ready.texts, runtimes, COMPACT_INDEX_BUDGET);
  // Without a folder of skills there is none to list, not even the runtimes.
  if (skills === undefined) return undefined;
  const first = readFirst(choice, ready, skills);
  const index = renderCompactIndex({
    budget: COMPACT_INDEX_BUDGET - byteLength(audio ?? '') - byteLength(first),
    items: ready.items.filter((item) => item.runtime === undefined && listed.includes(item.id)),
    profiles: ready.profiles,
    skills,
    native: isClaude(wants.vendor) && plugin,
    // A selected guide must still be reachable when the index fills up.
    always: new Set([...always, ...report.ids]),
    elsewhere: ready.items.filter((item) => elsewhere.includes(item.id)),
    apart: new Set(listed.filter((id) => !loaded.includes(id))),
  });
  return index === undefined && audio === undefined ? undefined : (index ?? '') + first + (audio ?? '');
}
/** The skills the person set to always, for a session that was not given their whole text. A helper has its own job. */
function readFirst(choice: Choice, ready: Ready, skills: string): string {
  const { wants, listed, always, loaded, plugin } = choice;
  if (wants.job !== undefined) return '';
  const whole = isClaude(wants.vendor) ? [] : instructions(choice).inline;
  const names = ready.items.filter(({ id }) => always.has(id) && listed.includes(id) && !whole.includes(id)).map(({ id, cliName }) => (isClaude(wants.vendor) && plugin && loaded.includes(id) ? `faber:${cliName ?? id}` : JSON.stringify(nativePath(`${skills}/${id}/SKILL.md`))));
  return names.length === 0 ? '' : `The person wants these in every conversation. Before anything else in your first answer, load each and follow it: ${names.join(', ')}.\n`;
}

/** The catalog as text: the index, then what was loaded. Claude Code reads a project's skills from the plugin itself. */
export function resources(choice: Choice): string | undefined {
  const index = skillIndex(choice);
  if (isClaude(choice.wants.vendor) && choice.wants.area === 'project') return index;
  return [index, instructions(choice).text].filter((part) => part !== undefined).join('\n\n') || undefined;
}
/** Role definitions for each of the plugin's agents, only for a project's own session. */
export const agentOverrides = ({ ready, plugins }: Choice): [string, unknown][] =>
  (ready?.snapshot?.agents ?? []).filter(({ name }) => plugins.some((id) => name.startsWith(`faber-${id}--`)))
    .flatMap(({ name, path, description }): [string, unknown][] => [[`agents.${name}.config_file`, path], [`agents.${name}.description`, description]]);
