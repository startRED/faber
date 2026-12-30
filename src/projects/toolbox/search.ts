// What an agent reads when it looks for a tool: Faber's checked catalog first, what is installed next, and public records last,
// which are data nobody checked and nothing here can install.
import { byteLength, charCount, takeChars } from '../../lib/text.ts';
import type { OpenHit } from '../../shared/host.ts';
import type { ToolItem } from '../../shared/projects.ts';
import { CONTEXT_BUDGET } from '../tools/kits/choose.ts';
import { kindOf } from './changes.ts';

const SHELF_LIMIT = 8;
/** A server in a stranger's project may have a name of any length; no real one is longer. */
const LONGEST_NAME = 64;
/** Shorter words match everything and rank nothing, unless they are a whole id or job word ("ui", "3d"). */
const SHORTEST_WORD = 3;
const GOALS: Readonly<Record<string, readonly string[]>> = {
  roblox: ['roblox', 'luau'],
  godot: ['godot'],
  unity: ['unity'],
  unreal: ['unreal'],
  minecraft: ['minecraft'],
  '3d': ['3d', 'blender', 'map', 'maps', 'modeling'],
  mobile: ['mobile', 'android', 'iphone', 'ios', 'expo', 'flutter'],
  documents: ['document', 'documents', 'word', 'slides', 'spreadsheet', 'excel', 'pdf'],
  launch: ['launch', 'marketing', 'seo'],
  video: ['video', 'film', 'reel'],
  audio: ['voice', 'speech', 'tts', 'audio', 'narration', 'music'],
  'web-games': ['game', 'games', 'phaser', 'threejs'],
  web: ['site', 'website', 'web', 'page', 'landing', 'react'],
};

/** A goal and the catalog items that help with it, in recommended order (`kits` of `tools.json`). */
export interface GoalKit {
  readonly id: string;
  readonly purpose: string;
  readonly items: readonly string[];
}
export interface Entry {
  readonly item: ToolItem;
  readonly plugin: boolean;
  readonly installed: boolean;
  readonly on: boolean;
}
export interface Shelves {
  readonly entries: readonly Entry[];
  readonly kits: readonly GoalKit[];
  /** What the person installed outside Faber: a name and whether it is a skill, a plugin or a server. */
  readonly native: readonly (readonly [string, string])[];
  /** Missing when no public directory answered. */
  readonly open: readonly OpenHit[] | undefined;
  /** The English words of the screen, so a tool is described as the person reads it. */
  readonly words: (key: string) => string | undefined;
}
const firstLine = (text: string): string => text.split('\n', 1)[0]!;

export function catalog(query: string, { entries, kits, native, open, words }: Shelves): string {
  const say = (key: string): string => words(key) ?? '';
  const wanted = query.toLowerCase().split(/[^\p{Alphabetic}\p{N}]+/u).filter((word) => word !== '');
  // The most particular goal wins: "roblox game" is about Roblox, not about games of the browser.
  const goal = Object.keys(GOALS).find((id) => wanted.some((word) => GOALS[id]!.includes(word)));
  const kit = kits.find((one) => one.id === goal);
  const out = [say('catalog.search.checked'), ...(kit ? [firstLine(kit.purpose)] : [])];
  const inKit = (kit?.items.slice(0, SHELF_LIMIT) ?? []).flatMap((id) => entries.find((entry) => entry.item.id === id) ?? []);
  for (const { item: { id, job }, installed } of inKit) out.push(`${id} (${installed ? 'installed' : 'not installed'}): ${firstLine(words(`tools.${id}`) ?? job)}`);

  const found = entries.map((entry) => {
    const { id, job, repo } = entry.item;
    const group = words(`catalog.job.${job}`) ?? job;
    const [name, what] = [words(`catalog.name.${id}`) ?? id, entry.item.own ?? words(`tools.${id}`) ?? group];
    const text = `${id} ${name} ${what} ${group} ${job} ${repo}`.toLowerCase();
    // A short word counts only as a whole word of the id or job, never inside another word.
    const tokens = [...id.split('-'), ...job.split(/[-_]/)];
    const hits = wanted.filter((word) => (charCount(word) >= SHORTEST_WORD ? text.includes(word) : tokens.includes(word))).length;
    return { entry, name, what, hits };
  }).filter(({ hits }) => wanted.length === 0 || hits > 0)
    .sort((a, b) => b.hits - a.hits || Number(a.entry.item.tier !== 'recommended') - Number(b.entry.item.tier !== 'recommended'));
  const checked = found.filter(({ entry }) => entry.item.tier !== 'retired' && (entry.item.tier === 'recommended' || wanted.length > 0) && !inKit.includes(entry));
  const more = (count: number): string => say('catalog.search.more').replace('{count}', String(count));
  let room = inKit.length === 0 ? Infinity : CONTEXT_BUDGET - out.reduce((size, line) => size + byteLength(line) + 1, byteLength(more(checked.length)));
  let shown = 0;
  for (const { entry: { item, plugin, installed, on }, name, what } of checked.slice(0, SHELF_LIMIT - inKit.length)) {
    const state = installed ? `installed, ${on ? 'on' : 'off'}` : 'not installed';
    const line = `${item.id} — ${name} (${kindOf(item, plugin)}): ${firstLine(what)}. Source: github.com/${item.repo}. Licence: ${item.license}. ${state}.`;
    room -= byteLength(line) + 1;
    if (room < 0) break;
    out.push(line);
    shown += 1;
  }
  if (checked.length > shown) out.push(more(checked.length - shown));
  else if (shown === 0 && inKit.length === 0) out.push(say('catalog.search.noChecked'));

  const mine = [...inKit, ...found.map(({ entry }) => entry).filter((entry) => !inKit.includes(entry))].filter(({ installed }) => installed)
    .map(({ item, plugin, on }) => `${item.id} (${kindOf(item, plugin)}, ${on ? 'on' : 'off'})`);
  const outside = native.filter(([name]) => wanted.length === 0 || wanted.some((word) => name.toLowerCase().includes(word)))
    .map(([name, kind]) => `${JSON.stringify(takeChars(name, LONGEST_NAME))} (${say(`catalog.kind.${kind}`)})`);
  out.push(say('catalog.search.mine'), ...new Set([...mine, ...outside]));
  // The same eight at most, whoever installed them.
  const over = new Set([...mine, ...outside]).size - SHELF_LIMIT;
  if (over > 0) out.splice(-over);

  if (!open) return [...out, say('catalog.search.unavailable')].join('\n');
  const seal = say('catalog.search.unchecked');
  return [...out, say('catalog.search.open'), ...open.map(({ id, source, server }) => {
    const kind = say(server ? 'catalog.kind.server' : 'catalog.kind.skill');
    return `${id} (${source === '' || id.startsWith(source) ? kind : `${kind}, github.com/${source}`}) — ${seal}`;
  })].join('\n');
}
