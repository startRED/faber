import type { ProjectAtlas } from '../src/shared/engine.ts';

// Where everything of the project map sits (ui/ProjectAtlas.tsx). Pure arithmetic over what the engine read, so the same project
// always draws the same map. A place of the map is a folder: the folders in it are regions, bigger for more work, each with the
// folders and the files that stand for it; entering one makes it the place.

export type Kind = 'code' | 'look' | 'words' | 'test';
export const KINDS: readonly Kind[] = ['code', 'look', 'words', 'test'];
const LOOK = /\.(?:css|scss|less|html?|svg|png|jpe?g|webp|avif|gif|ico|bmp|tga|dds|psd|ttf|otf|woff2?|mp[34]|m4a|wav|ogg|opus|flac|webm|mov|glb|gltf|fbx|blend|rbxmx?|rbxlx?|vmat|vmdl|vtex|vmap|tscn|xnb)$/i;
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rs|lua|luau|cs|java|kts?|gd|go|rb|php|c|h|cc|cpp|hpp|m|mm|swift|dart|zig|hlsl|glsl|fx|shader|sql|sh|bash|ps1|psm1|bat|cmd|vbs|ahk|r|jl|ex|exs|hs|scala|pl|asm)$/i;
const TEST = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|qa)\/|[._-](?:test|spec|check)\.[^/]+$|(?:^|\/)test_[^/]+\.py$/i;
/** What a file is for, in the four words a person knows. What no one reads as code is data. */
export const kindOf = (path: string): Kind => (TEST.test(path) ? 'test' : LOOK.test(path) ? 'look' : CODE.test(path) ? 'code' : 'words');
/** A picture the map shows instead of its name. */
export const PICTURE = /\.(?:png|jpe?g|webp|gif|svg)$/i;

/** A folder of the project. One with nothing but another folder in it is that folder, under both names. */
export interface Part {
  at: string;
  name: string;
  /** Places of its own files in the list, and of all below it. */
  own: number[];
  all: number[];
  parts: Part[];
  /** How much of the work it holds. */
  weight: number;
  /** Others wrote what is in it. */
  foreign: boolean;
}

const last = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const ending = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
/** What one file says of where the work is: a folder of a thousand pictures is not a bigger part than the code that uses them. */
const WORTH: Record<Kind, number> = { code: 1, test: 0.8, words: 0.5, look: 0.25 };
/** From here on more files of one kind in one folder are a collection, which hardly grows. */
const MANY = 40;

/** The folders of the project as the map draws them. */
export function partsOf(atlas: Pick<ProjectAtlas, 'files' | 'foreign'>): Part {
  const foreign = new Set(atlas.foreign.map(({ at }) => at));
  const made = new Map<string, Part>();
  const get = (at: string): Part => {
    const known = made.get(at);
    if (known) return known;
    const above = at === '' ? undefined : get(at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : '');
    const one: Part = { at, name: last(at), own: [], all: [], parts: [], weight: 0, foreign: foreign.has(at) || !!above?.foreign };
    made.set(at, one);
    above?.parts.push(one);
    return one;
  };
  const root = get('');
  for (const [n, { path }] of atlas.files.entries()) get(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '').own.push(n);
  const close = (one: Part): Part => {
    one.parts = one.parts.map(close).sort((a, b) => Number(a.foreign) - Number(b.foreign) || b.weight - a.weight || (a.at < b.at ? -1 : 1));
    one.all = [...one.own, ...one.parts.flatMap(({ all }) => all)];
    const groups = new Map<string, number>();
    let weight = one.parts.reduce((sum, part) => sum + part.weight, 0);
    for (const n of one.own) {
      const { path } = atlas.files[n]!;
      const held = (groups.get(ending(path)) ?? 0) + 1;
      groups.set(ending(path), held);
      const kind = kindOf(path);
      weight += held > MANY && kind !== 'code' ? WORTH[kind] / held : WORTH[kind];
    }
    // What others wrote stays in the background, however big it is.
    one.weight = foreign.has(one.at) ? 0 : weight;
    const [only] = one.parts;
    return one.at !== '' && one.own.length === 0 && one.parts.length === 1 ? { ...only!, name: `${one.name}/${only!.name}` } : one;
  };
  return close(root);
}
/** The part at a path; one that was folded into the folder in it answers for both. Undefined when the folder is gone. */
export function partAt(root: Part, at: string): Part | undefined {
  let here: Part | undefined = root;
  while (here && here.at !== at && !here.at.startsWith(`${at}/`)) here = here.parts.find((part) => at === part.at || at.startsWith(`${part.at}/`) || part.at.startsWith(`${at}/`));
  return here;
}
/** The places from the whole project down to `at`, the whole first. */
export function wayTo(root: Part, at: string): Part[] {
  const out = [root];
  for (let here = root; here.at !== at; ) {
    const next = here.parts.find((part) => at === part.at || at.startsWith(`${part.at}/`));
    if (!next) break;
    out.push(next);
    here = next;
  }
  return out;
}

export interface Box { x: number; y: number; w: number; h: number }
export interface Region extends Box {
  part: Part;
  /** 1 for a folder of this place, 2 for one in it. */
  deep: 1 | 2;
  /** The files beside the folders of this place, which are no folder of their own. */
  loose?: boolean;
}
export interface Tile extends Box { file: number; picture: boolean }
/** From this height on a name has a second line under it. */
export const TWO_LINES = 38;
/** The files or folders with no room here: how many, and of which kinds. */
export interface More extends Box { at: string; count: number; kinds: Record<Kind, number>; loose?: boolean }
export interface Mosaic { regions: Region[]; tiles: Tile[]; more: More[] }

const GAP = [10, 6];
export const HEAD = [32, 24] as const;
const PAD = 8;
const ROW = 26;
/** A name has this much room, and grows to fill its row. */
const NAME_W = 124;
const THUMB = { w: 76, h: 58 };
const SPACE = 4;
/** A region should not be smaller than this, or its name would not fit; `low` is the line of its name alone, which every one keeps. */
const LEAST = [{ w: 118, h: 62, low: 36 }, { w: 104, h: 54, low: 26 }] as const;
/** A folder is opened inside its region from this much room on. */
const OPENS = { w: 250, h: 150 };
/** Names of one folder while there are others beside it: past a handful they are a wall of text. The rest is one line under them. */
const MOST_NAMES = 12;
/** The rank of the file that is open beside the map: it always has a place on it. */
export const OPEN = 1e6;
/** Pictures drawn on one map. */
const MOST_PICTURES = 48;

/** The lengths of one row again, none under `least`: what the short ones get, the long ones give. */
function runs(lengths: number[], side: number, least: number): number[] {
  if (least * lengths.length >= side) return lengths.map(() => side / lengths.length);
  for (;;) {
    const short = lengths.filter((one) => one <= least).length;
    const left = lengths.reduce((sum, one) => sum + (one > least ? one : 0), 0);
    const next = lengths.map((one) => (one <= least ? least : (one / left) * (side - short * least)));
    if (next.every((one, n) => Math.abs(one - lengths[n]!) < 0.01)) return next;
    lengths = next;
  }
}

/** Rectangles that fill `box`, one for each size, in their order: each row or column as close to squares as it gets. */
export function squares(sizes: readonly number[], box: Box, gap: number, least = { w: 0, h: 0, low: 0 }): Box[] {
  const out: Box[] = [];
  let { x, y, w, h } = box;
  let from = 0;
  while (from < sizes.length) {
    const rest = sizes.slice(from).reduce((sum, size) => sum + size, 0);
    const across = w >= h;
    const side = across ? h : w;
    const long = across ? w : h;
    let best = { count: 1, worst: Infinity };
    let held = 0;
    for (let count = 1; from + count <= sizes.length; count += 1) {
      held += sizes[from + count - 1]!;
      const thick = (held / rest) * long;
      const worst = Math.max(...sizes.slice(from, from + count).map((size) => {
        const run = (size / held) * side;
        // A name is wide and low: a region a little wider than high reads best.
        const shape = across ? thick / run : run / thick;
        const [wide, high] = across ? [thick, run] : [run, thick];
        // One too thin for its name is worse than any shape.
        const thin = Math.max((least.w + gap) / wide, (least.h + gap) / high, 1);
        return Math.max(shape / 1.5, 1.5 / shape) * thin ** 3;
      }));
      if (worst >= best.worst) break;
      best = { count, worst };
    }
    // What is left after this row must have room of its own, or it joins the row.
    if (from + best.count < sizes.length) {
      const taken = sizes.slice(from, from + best.count).reduce((sum, size) => sum + size, 0) / rest;
      if ((1 - taken) * long < (across ? least.w : least.h) + gap) best = { count: sizes.length - from, worst: 0 };
    }
    const row = sizes.slice(from, from + best.count);
    const sum = row.reduce((total, size) => total + size, 0);
    const ends = from + best.count === sizes.length;
    const thick = ends ? long : (sum / rest) * long;
    let at = 0;
    for (const run of runs(row.map((size) => (size / sum) * side), side, (across ? least.low : least.w) + gap)) {
      out.push(across ? { x, y: y + at, w: thick, h: run } : { x: x + at, y, w: run, h: thick });
      at += run;
    }
    if (across) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    from += best.count;
  }
  const inner = (one: Box): Box => ({ x: one.x + gap / 2, y: one.y + gap / 2, w: Math.max(one.w - gap, 0), h: Math.max(one.h - gap, 0) });
  return out.map(inner);
}

/** Parts of `box` for so many weights: none below the room for a name, none above `needs`, the room its files can fill. What does
 * not fit is left to the end of the list. Together they may ask for less than the whole. */
function shares(weights: readonly number[], needs: readonly number[], box: Box, least: { w: number; h: number }): number[] {
  const whole = Math.max(box.w * box.h, 1);
  const floor = (least.w * least.h * 1.7) / whole;
  const kept = weights.slice(0, Math.max(Math.floor(0.9 / floor), 1)).map((weight) => (weight > 0 ? Math.max(weight, 0.5) ** 0.7 : 0));
  const at = (level: number) => kept.map((one, n) => Math.max(Math.min(one * level, needs[n]! / whole), floor));
  const sum = (sizes: number[]) => sizes.reduce((total, one) => total + one, 0);
  // Every step halves where the level can be: the small ones raised and the big ones held, they add up to the box.
  let [low, high] = [0, 4];
  if (sum(at(high)) <= 1) return at(high);
  for (let pass = 0; pass < 24; pass += 1) { const middle = (low + high) / 2; if (sum(at(middle)) > 1) high = middle; else low = middle; }
  return at(low);
}

/**
 * The map of one place in `box`. `rank` says which files stand for a folder that has no room for all of them: the highest first;
 * a file of rank 0 or less is not drawn, nor a folder with no other.
 */
export function mosaicOf(place: Part, box: { w: number; h: number }, paths: readonly { path: string; bytes: number }[], rank: (file: number) => number): Mosaic {
  const out: Mosaic = { regions: [], tiles: [], more: [] };
  const byRank = (files: readonly number[]): number[] => files.map((n) => ({ n, rank: rank(n) })).filter((one) => one.rank > 0).sort((a, b) => b.rank - a.rank || a.n - b.n).map(({ n }) => n);
  const kinds = (files: readonly number[]): Record<Kind, number> => {
    const held: Record<Kind, number> = { code: 0, look: 0, words: 0, test: 0 };
    for (const n of files) held[kindOf(paths[n]!.path)] += 1;
    return held;
  };
  let pictures = 0;
  const asked = (n: number): boolean => rank(n) > 0;

  const fill = (files: readonly number[], at: string, room: Box, loose?: boolean): void => {
    const ranked = byRank(files);
    if (ranked.length === 0 || room.h < ROW || room.w < 60) return;
    const bottom = room.y + room.h;
    const seen = ranked.filter((n) => PICTURE.test(paths[n]!.path));
    const named = ranked.filter((n) => !PICTURE.test(paths[n]!.path));
    const grid = (wide: number) => Math.max(Math.floor((room.w + SPACE) / (wide + SPACE)), 1);
    const most = place.parts.length === 0 ? Infinity : MOST_NAMES;
    const foot = named.length > most ? ROW + SPACE : 0;
    // Few files get bigger cards: as big as all of them still fit.
    const tall = (scale: number) => Math.ceil(seen.length / grid(THUMB.w * scale)) * (THUMB.h * scale + SPACE) + Math.ceil(Math.min(named.length, most) / grid(NAME_W * Math.min(scale, 1.5))) * (ROW * Math.min(scale, 1.7) + SPACE) + foot;
    const scale = seen.length > MOST_PICTURES - pictures ? 1 : ([2.6, 2.1, 1.7, 1.45, 1.2].find((one) => tall(one) <= room.h && THUMB.w * one <= room.w) ?? 1);
    const thumb = { w: THUMB.w * scale, h: THUMB.h * scale };
    const row = Math.floor(ROW * Math.min(scale, 1.7));
    let { y } = room;

    // Pictures first and as themselves: they say what a folder is faster than any name.
    const across = grid(thumb.w);
    const forNames = Math.min(named.length, 1) * (row + SPACE);
    const high = Math.max(Math.floor((room.h - forNames + SPACE) / (thumb.h + SPACE)), 0);
    const stamps = Math.min(seen.length, MOST_PICTURES - pictures);
    const rows = Math.min(scale > 1 ? Infinity : named.length > 3 ? Math.max(Math.floor(high / 2), Math.min(high, 1)) : high, Math.ceil(stamps / across));
    const drawn = Math.min(rows * across, stamps);
    const wide = Math.min((room.w - SPACE * (across - 1)) / across, thumb.w * 1.5);
    for (const [i, file] of seen.slice(0, drawn).entries()) out.tiles.push({ file, picture: true, x: room.x + (i % across) * (wide + SPACE), y: y + Math.floor(i / across) * (thumb.h + SPACE), w: wide, h: thumb.h });
    pictures += drawn;
    if (drawn > 0) y += rows * (thumb.h + SPACE) + 2;

    const rest = [...named, ...seen.slice(drawn)];
    const columns = grid(NAME_W * Math.min(scale, 1.5));
    const fits = (high: number) => columns * Math.max(Math.floor((high + SPACE) / (row + SPACE)), 0);
    const all = rest.length <= Math.min(fits(bottom - y), most);
    // The line of the others comes under whole rows of names.
    const under = Math.min(fits(bottom - y - ROW - SPACE), most, drawn > 0 ? named.length : Infinity);
    const told = all ? rest.length : under < named.length ? under - (under % columns) : under;
    const w = (room.w - SPACE * (columns - 1)) / columns;
    for (const [i, file] of rest.slice(0, told).entries()) out.tiles.push({ file, picture: false, x: room.x + (i % columns) * (w + SPACE), y: y + Math.floor(i / columns) * (row + SPACE), w, h: row });
    const after = y + Math.ceil(told / columns) * (row + SPACE);
    if (!all && after + ROW <= bottom + 1) out.more.push({ at, count: rest.length - told, kinds: kinds(rest.slice(told)), x: room.x, y: after, w: room.w, h: ROW, ...(loose ? { loose } : {}) });
  };

  /** The room the files of a folder fill with the biggest cards there are. */
  const needed = ({ part, loose }: { part: Part; loose?: boolean }, deep: 1 | 2): number => {
    if (part.foreign && !others) return 12_000;
    const cards = (files: readonly number[]) => {
      const shown = files.filter(asked);
      const seen = shown.filter((n) => PICTURE.test(paths[n]!.path)).length;
      return Math.min(seen, 12) * THUMB.w * THUMB.h * 5 + Math.min(shown.length - seen, MOST_NAMES + 2) * NAME_W * ROW * 2.9;
    };
    return 12_000 + (loose || deep === 2 || part.parts.length < 2 ? cards(loose ? part.own : part.all) : cards(part.own) + part.parts.reduce((sum, one) => sum + cards(one.all), 0));
  };
  /** What others wrote is only a name, until the person is in it or there is room that nothing else fills. */
  let others = place.foreign;

  const region = (part: Part, at: Box, deep: 1 | 2, loose?: boolean): void => {
    out.regions.push({ part, deep, ...at, ...(loose ? { loose } : {}) });
    const room: Box = { x: at.x + PAD, y: at.y + HEAD[deep - 1]!, w: at.w - PAD * 2, h: at.h - HEAD[deep - 1]! - PAD };
    const inside = loose ? [] : part.parts;
    if (deep === 1 && inside.length > 1 && room.w >= OPENS.w && room.h >= OPENS.h && (!part.foreign || others)) return divide(part, room, 2);
    if (!part.foreign || others) fill(loose ? part.own : part.all, part.at, room, loose);
  };
  const divide = (part: Part, room: Box, deep: 1 | 2): void => {
    const all: { part: Part; weight: number; loose?: boolean }[] = part.parts.filter((one) => one.all.some(asked)).map((one) => ({ part: one, weight: one.weight }));
    const whole = all.reduce((sum, one) => sum + one.weight, 0);
    if (part.own.some(asked)) all.push({ part, weight: Math.min(Math.max(part.weight - whole, 0.5), whole * 0.5), loose: true });
    all.sort((a, b) => Number(a.part.foreign) - Number(b.part.foreign) || b.weight - a.weight);
    if (all.length === 0) return;
    const gap = GAP[deep - 1]!;
    const asks = () => all.reduce((sum, one) => sum + needed(one, deep), 0) / (room.w * room.h);
    let filled = asks();
    if (deep === 1 && !others && filled < 0.6 && all.some((one) => one.part.foreign)) {
      others = true;
      filled = asks();
      for (const one of all) if (one.part.foreign) one.weight = Math.max(whole, 1);
    }
    // The folder of the open file is never too small to show it.
    for (const one of all) if ((one.loose ? part.own : one.part.all).some((n) => rank(n) >= OPEN)) one.weight = Math.max(one.weight, whole * 0.35);
    // A small project ends where its files end: stretched over the whole window it would be empty boxes.
    if (deep === 1 && filled < 1) room = { ...room, h: room.h * Math.max(filled, 0.4) };
    let sizes = shares(all.map(({ weight }) => weight), all.map((one) => needed(one, deep)), room, LEAST[deep - 1]!);
    const missing = all.length - sizes.length;
    // The biggest come first: one of few files would otherwise be cut thin between the others.
    const order = sizes.map((size, n) => ({ size, one: all[n]! })).sort((a, b) => Number(a.one.part.foreign) - Number(b.one.part.foreign) || b.size - a.size);
    sizes = order.map(({ size }) => size);
    all.splice(0, order.length, ...order.map(({ one }) => one));
    // What has no room is one place at the end, which leads to them.
    if (missing > 0) sizes = [...sizes.slice(0, -1), Math.min(...sizes)];
    const boxes = squares(sizes, { x: room.x - gap / 2, y: room.y - gap / 2, w: room.w + gap, h: room.h + gap }, gap, LEAST[deep - 1]!);
    for (const [n, at] of boxes.entries()) {
      if (missing > 0 && n === boxes.length - 1) out.more.push({ at: part.at, count: missing + 1, kinds: kinds(all.slice(n).flatMap((one) => (one.loose ? part.own : one.part.all))), loose: true, ...at });
      else region(all[n]!.part, at, deep, all[n]!.loose);
    }
  };

  const whole: Box = { x: 0, y: 0, w: box.w, h: box.h };
  if (place.parts.length === 0) fill(place.own, place.at, whole, true);
  else divide(place, whole, 1);
  return out;
}

/** A line between two places, from side to side, bent so that two that cross stay apart. */
export function bend(a: Box, b: Box): string {
  const [from, to] = [{ x: a.x + a.w / 2, y: a.y + a.h / 2 }, { x: b.x + b.w / 2, y: b.y + b.h / 2 }];
  const edge = (box: Box, at: { x: number; y: number }, other: { x: number; y: number }) => {
    const [dx, dy] = [other.x - at.x, other.y - at.y];
    const part = Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity, 1);
    return { x: at.x + dx * part, y: at.y + dy * part };
  };
  const [p, q] = [edge(a, from, to), edge(b, to, from)];
  const far = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const lift = Math.min(far * 0.18, 44);
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}Q${((p.x + q.x) / 2 - ((q.y - p.y) / far) * lift).toFixed(1)} ${((p.y + q.y) / 2 + ((q.x - p.x) / far) * lift).toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
}
