import type { ProjectAtlas } from '../src/shared/engine.ts';

// Where everything of the project map sits (ui/ProjectAtlas.tsx). Pure arithmetic over what the engine read, so the same project
// always draws the same map: each part is a circle that holds its files, and parts that use each other sit close.

export type Kind = 'code' | 'look' | 'words' | 'test';
export const KINDS: readonly Kind[] = ['code', 'look', 'words', 'test'];
const LOOK = /\.(?:css|scss|less|html?|svg|png|jpe?g|webp|gif|ico|bmp|tga|dds|psd|ttf|otf|woff2?|mp[34]|wav|ogg|flac|webm|mov|glb|gltf|fbx|obj|blend|rbxmx?|rbxlx?|vmat|vmdl|vtex|vmap|tscn|xnb)$/i;
const WORDS = /\.(?:md|mdx|txt|rst|pdf|docx?|json|jsonl|ya?ml|toml|xml|csv|tsv|ini|cfg|conf|env|lock|log|db|sqlite)$|(?:^|\/)[^.]+$/i;
const TEST = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|qa)\/|[._-](?:test|spec|check)\.[^/]+$|(?:^|\/)test_[^/]+\.py$/i;
/** What a file is for, in the four words a person knows. */
export const kindOf = (path: string): Kind => (TEST.test(path) ? 'test' : LOOK.test(path) ? 'look' : WORDS.test(path) ? 'words' : 'code');

export interface Circle { x: number; y: number; r: number }
export interface Box { w: number; h: number }
export interface Layout { areas: Circle[]; files: Circle[] }

/** Circles side by side around one point, in the order given, each where `cost` is least among the places that touch another. */
function beside(radii: readonly number[], gap: number, cost: (n: number, x: number, y: number, placed: readonly (Circle & { n: number })[]) => number, order = radii.map((_, n) => n)): Circle[] {
  const placed: (Circle & { n: number })[] = [];
  for (const n of order) {
    const r = radii[n]!;
    let best = { x: 0, y: 0, cost: Infinity };
    if (placed.length) for (const one of placed) for (let i = 0; i < 48; i += 1) {
      const far = one.r + r + gap;
      const x = one.x + far * Math.cos((i / 24) * Math.PI);
      const y = one.y + far * Math.sin((i / 24) * Math.PI);
      if (placed.some((other) => (other.x - x) ** 2 + (other.y - y) ** 2 < (other.r + r + gap - 0.01) ** 2)) continue;
      const price = cost(n, x, y, placed);
      if (price < best.cost - 1e-9) best = { x, y, cost: price };
    }
    placed.push({ n, x: best.x, y: best.y, r });
  }
  return placed.sort((a, b) => a.n - b.n).map(({ x, y, r }) => ({ x, y, r }));
}
/** The files of one part. Few fit tight and centred; many take the nearest free spot of a spiral, which is far quicker. */
const TIGHT = 40;
function pack(radii: readonly number[], gap: number): { at: Circle[]; r: number } {
  if (radii.length > TIGHT) return spiral(radii, gap);
  const at = beside(radii, gap, (_, x, y) => Math.hypot(x, y));
  const weight = at.reduce((sum, one) => sum + one.r ** 2, 0) || 1;
  const mid = { x: at.reduce((sum, one) => sum + one.x * one.r ** 2, 0) / weight, y: at.reduce((sum, one) => sum + one.y * one.r ** 2, 0) / weight };
  const moved = at.map((one) => ({ ...one, x: one.x - mid.x, y: one.y - mid.y }));
  return { at: moved, r: Math.max(0, ...moved.map((one) => Math.hypot(one.x, one.y) + one.r)) };
}

/** Places for circles around one point, biggest first, each at the nearest free spot of a spiral. */
function spiral(radii: readonly number[], gap: number): { at: Circle[]; r: number } {
  const at: Circle[] = [];
  let outer = 0;
  let from = 0;
  for (const r of radii) {
    // What is free near the centre was filled by the ones before; only a much smaller one may still fit there.
    for (let turn = from; ; turn += 1) {
      const far = 2.1 * Math.sqrt(turn);
      const angle = turn * 2.399963;
      const x = far * Math.cos(angle);
      const y = far * Math.sin(angle);
      if (at.some((one) => (one.x - x) ** 2 + (one.y - y) ** 2 < (one.r + r + gap) ** 2)) continue;
      at.push({ x, y, r });
      outer = Math.max(outer, far + r);
      from = Math.floor(turn * 0.85);
      break;
    }
  }
  return { at, r: outer };
}

const fileRadius = (bytes: number): number => Math.min(2.6 + 1.05 * Math.log2(bytes / 600 + 1), 12);

/** A part with this few files leaves room for the name of each. */
const FEW = 12;
type Drawn = Pick<ProjectAtlas, 'areas' | 'files'>;
/** The files inside each part, which a window of another size does not change. */
const packed = new WeakMap<Drawn, { held: number[][]; packs: { at: Circle[]; r: number }[] }>();
const packsOf = (atlas: Drawn) => {
  const known = packed.get(atlas);
  if (known) return known;
  const held = atlas.areas.map((_, n) => atlas.files.flatMap((file, i) => (file.area === n ? [i] : [])).sort((a, b) => atlas.files[b]!.bytes - atlas.files[a]!.bytes || a - b));
  const made = { held, packs: held.map((list) => pack(list.map((i) => fileRadius(atlas.files[i]!.bytes)), list.length <= FEW ? 7 : 2.2)) };
  packed.set(atlas, made);
  return made;
};

/** The most one unit grows: a project of three files is not three planets. */
const MOST_SCALE = 6;

/** The whole project inside `box`, `under` pixels left below each part for its name. */
export function layoutOf(atlas: Drawn, box: Box, under = 34): Layout {
  const { held, packs } = packsOf(atlas);
  const near = new Map<string, number>();
  const pair = (a: number, b: number) => (a < b ? `${a} ${b}` : `${b} ${a}`);
  for (const [from, area] of atlas.areas.entries()) for (const { to, count } of area.uses ?? []) near.set(pair(from, to), (near.get(pair(from, to)) ?? 0) + Math.log2(count + 1));
  const order = packs.map((_, n) => n).sort((a, b) => packs[b]!.r - packs[a]!.r || a - b);
  const aspect = Math.max(box.w / Math.max(box.h, 1), 0.4);
  /** One try: parts drawn together more along the width or the height, for names as big as `scale` makes them. */
  const tried = (stretch: number, scale: number) => {
    const radii = packs.map(({ r }) => Math.max(r + 5, 20 / scale));
    const need = radii.map((r) => Math.max(r, 46 / scale));
    const at = beside(need, under / scale, (n, x, y, placed) => placed.reduce((sum, one) => sum + Math.hypot(one.x - x, one.y - y) * (near.get(pair(n, one.n)) ?? 0) * 0.05, Math.hypot(x / stretch, y)), order);
    const left = Math.min(0, ...at.map((c, n) => c.x - need[n]!));
    const right = Math.max(0, ...at.map((c, n) => c.x + need[n]!));
    const top = Math.min(0, ...at.map((c, n) => c.y - radii[n]!));
    const bottom = Math.max(0, ...at.map((c, n) => c.y + radii[n]!));
    return { at, radii, left, right, top, bottom, fits: Math.min((box.w - 16) / Math.max(right - left, 1), (box.h - 16 - under) / Math.max(bottom - top, 1), MOST_SCALE) };
  };
  // The space for a name is in pixels and the circles are not: each pass uses the scale the one before found.
  let best = { ...tried(aspect, 1), scale: 0 };
  for (const stretch of [aspect, aspect * 0.6, aspect * 1.7, aspect * 3]) {
    let scale = 1;
    for (let pass = 0; pass < 5; pass += 1) {
      const one = tried(stretch, scale);
      const next = Math.min(one.fits, scale);
      if (one.fits >= scale * 0.995 && scale > best.scale) best = { ...one, scale };
      scale = one.fits > scale * 1.02 && pass < 4 ? one.fits : next * 0.97;
    }
  }
  const scale = best.scale || best.fits;
  const shift = { x: box.w / 2 - ((best.left + best.right) / 2) * scale, y: (box.h - under) / 2 - ((best.top + best.bottom) / 2) * scale };
  const areas = best.at.map((one, n): Circle => ({ x: one.x * scale + shift.x, y: one.y * scale + shift.y, r: best.radii[n]! * scale }));
  const files: Circle[] = atlas.files.map(() => ({ x: 0, y: 0, r: 0 }));
  for (const [n, list] of held.entries()) for (const [i, file] of list.entries()) {
    const spot = packs[n]!.at[i]!;
    files[file] = { x: areas[n]!.x + spot.x * scale, y: areas[n]!.y + spot.y * scale, r: spot.r * scale };
  }
  return { areas, files };
}

/** A line from the edge of one circle to the edge of another, bent a little so two that cross stay apart. */
export function bend(a: Circle, b: Circle): string {
  const far = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [ux, uy] = [(b.x - a.x) / far, (b.y - a.y) / far];
  const [x1, y1, x2, y2] = [a.x + ux * a.r, a.y + uy * a.r, b.x - ux * b.r, b.y - uy * b.r];
  const lift = Math.min(Math.max(far - a.r - b.r, 0) * 0.14, 36);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${((x1 + x2) / 2 - uy * lift).toFixed(1)} ${((y1 + y2) / 2 + ux * lift).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
