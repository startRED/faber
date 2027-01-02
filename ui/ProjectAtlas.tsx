import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { api, type ProjectAtlas as Atlas } from './api.ts';
import { bend, type Box, type Circle, kindOf, KINDS, type Kind, layoutOf } from './atlas-layout.ts';
import { Icon } from './Glyphs.tsx';
import { bytes, lang, t } from './i18n.ts';
import { Markdown } from './markdown.tsx';
import { level } from './motion.ts';
import './project-atlas.css';

// The whole project on one screen: each part is a circle with its files inside, lines join the parts that use each other, and the
// notes an AI keeps stand at the sides, tied to what they are about. A click says in words what a thing is, what it touches and
// what was last done there. One read per opening and per answer that ends; everything it draws goes with it when it closes.

type Picked = { kind: 'area' | 'file' | 'note' | 'work'; id: string };
type Note = Atlas['notes'][number];
type Camera = { x: number; y: number; k: number };

const INDEX = '.faber/notes/index.md';
/** Parts never closer than this nor farther: below the whole there is nothing to see. */
const NEAREST = 9;
/** A dot this big, in pixels, has room for the name of its file. */
const NAMED_FROM = 13;
const MOST_NAMES = 70;
const MOST_FOUND = 24;
const PANEL_FILES = 12;
/** Notes one side holds before the rest is only in the panel. */
const NOTE_H = 66;
/** Under this width the notes leave the sides of the map for a row above it, by name only. */
const SIDES_FROM = 780;
const SIDE = 176;
const ROW_H = 32;
const ROW_W = 116;

const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** A file as a person tells it from the others: ten of them may be called `index`. */
const fileName = (path: string) => (/(?:^|\/)(?:index|__init__|init|mod|main|page|readme)\.[^/]+$/i.test(path) ? path.split('/').slice(-2).join('/') : last(path));
const lower = (text: string) => text.toLowerCase();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const noteName = (path: string) => capital(last(path).replace(/\.md$/i, '').replace(/[-_]+/g, ' '));
/** A line of a note as plain words: no list mark, no code marks, no brackets of a link. */
const plain = (line: string) => line.replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/, '').replace(/\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g, (_, to: string, as?: string) => as || to).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/ \(stale\?\)$/u, '').trim();
const linesOf = (note: Note) => note.text.split('\n').map((line) => ({ line, words: plain(line) })).filter(({ words }) => words && !/^-{3,}$/.test(words));
const day = (at: number) => new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short' }).format(at);

export function ProjectAtlas(props: {
  projectId: string; name: string;
  /** Changes when a conversation of the project ends an answer: the map is read again. */
  stamp?: number;
  /** The files the answer on screen is changing now, from the project's folder. */
  working?: string[];
  onAsk: (text: string) => void; onOpen: (conversation: string) => void; onClose: () => void;
}) {
  const [read, { refetch }] = createResource(() => ({ id: props.projectId, stamp: props.stamp }), async ({ id }) => ({ id, atlas: await api.projectAtlas(id).catch(() => undefined) }));
  const atlas = () => (read.latest?.id === props.projectId ? read.latest.atlas : undefined);
  const [picked, setPicked] = createSignal<Picked>();
  const [hover, setHover] = createSignal<Picked>();
  const [search, setSearch] = createSignal('');
  const [only, setOnly] = createSignal<Kind>();
  const [recent, setRecent] = createSignal(false);
  const [box, setBox] = createSignal<Box>({ w: 0, h: 0 });
  const [camera, setCamera] = createSignal<Camera>({ x: 0, y: 0, k: 1 });
  let root!: HTMLElement;
  let stage!: HTMLDivElement;
  let close!: HTMLButtonElement;

  createEffect(on(() => props.projectId, () => { setPicked(undefined); setSearch(''); setOnly(undefined); setRecent(false); setCamera({ x: 0, y: 0, k: 1 }); }, { defer: true }));
  onMount(() => {
    const measure = () => setBox({ w: stage.clientWidth, h: stage.clientHeight });
    const sizes = new ResizeObserver(measure);
    sizes.observe(stage);
    measure();
    close.focus({ preventScroll: true });
    onCleanup(() => sizes.disconnect());
  });

  const notes = createMemo(() => (atlas()?.notes ?? []).filter((note) => note.path !== INDEX));
  const sides = () => box().w >= SIDES_FROM && notes().length > 0;
  const bySides = createMemo(() => Math.max(Math.floor((box().h - 96) / NOTE_H), 1));
  const above = () => !sides() && notes().length > 0;
  /** The part of the stage the circles may use: between the notes or under them, above the row of kinds. */
  const field = createMemo(() => ({ x: sides() ? SIDE + 28 : 8, y: above() ? ROW_H + 34 : 14, w: Math.max(box().w - (sides() ? 2 * (SIDE + 28) : 16), 120), h: Math.max(box().h - (above() ? ROW_H + 94 : 74), 120) }));
  const layout = createMemo(() => {
    const all = atlas();
    if (!all || box().w === 0) return undefined;
    const { areas, files } = layoutOf(all, field());
    const moved = (one: Circle): Circle => ({ ...one, x: one.x + field().x, y: one.y + field().y });
    return { areas: areas.map(moved), files: files.map(moved) };
  });
  const seen = (one: Circle): Circle => ({ x: one.x * camera().k + camera().x, y: one.y * camera().k + camera().y, r: one.r * camera().k });

  const fileAt = createMemo(() => new Map((atlas()?.files ?? []).map((file, n) => [lower(file.path), n])));
  const areaAt = createMemo(() => new Map((atlas()?.areas ?? []).map((area, n) => [area.at, n])));
  const usedBy = createMemo(() => {
    const out = (atlas()?.files ?? []).map((): number[] => []);
    for (const [n, file] of (atlas()?.files ?? []).entries()) for (const to of file.uses) out[to]?.push(n);
    return out;
  });
  /** A part that ends like another is told apart by the folder it is in. */
  const areaName = (n: number): string => {
    const at = atlas()?.areas[n]?.at ?? '';
    if (at === '') return t('atlas.root');
    if (at === '*') return t('atlas.rest');
    const name = last(at);
    return atlas()!.areas.some((one, m) => m !== n && last(one.at) === name) && at.includes('/') ? at.split('/').slice(-2).join('/') : name;
  };
  /** The part a path is in, whether its file is drawn or not. */
  const homeOf = (path: string): number | undefined => {
    const drawn = fileAt().get(lower(path));
    if (drawn !== undefined) return atlas()!.files[drawn]!.area;
    const areas = atlas()?.areas ?? [];
    const found = areas.map((area, n) => ({ n, at: area.at })).filter(({ at }) => at !== '' && at !== '*' && lower(path).startsWith(`${lower(at)}/`)).sort((a, b) => b.at.length - a.at.length)[0];
    return found?.n;
  };
  const noteAreas = createMemo(() => new Map(notes().map((note) => [note.path, [...new Set(note.files.flatMap((file) => homeOf(file) ?? []))]])));
  const works = () => (atlas()?.work ?? []).filter((one) => one.files.length || one.recap);
  const newest = createMemo(() => new Set((atlas()?.work.find((one) => one.files.length)?.files ?? []).flatMap((file) => fileAt().get(lower(file)) ?? [])));
  const workingAreas = createMemo(() => new Set((props.working ?? []).flatMap((file) => homeOf(file) ?? [])));

  /** What a thing reaches: the parts, files and notes that stay lit while the rest steps back. */
  const reach = (one: Picked | undefined): { areas: Set<number>; files: Set<number>; notes: Set<string> } | undefined => {
    const all = atlas();
    if (!one || !all) return undefined;
    if (one.kind === 'area') {
      const n = areaAt().get(one.id);
      if (n === undefined) return undefined;
      const uses = (all.areas[n]!.uses ?? []).map(({ to }) => to);
      const users = all.areas.flatMap((area, m) => (area.uses?.some(({ to }) => to === n) ? [m] : []));
      return { areas: new Set([n, ...uses, ...users]), files: new Set(all.files.flatMap((file, i) => (file.area === n ? [i] : []))), notes: new Set(notes().filter((note) => noteAreas().get(note.path)!.includes(n)).map((note) => note.path)) };
    }
    if (one.kind === 'file') {
      const n = fileAt().get(lower(one.id));
      if (n === undefined) return undefined;
      const files = new Set([n, ...all.files[n]!.uses, ...usedBy()[n]!]);
      return { areas: new Set([...files].map((i) => all.files[i]!.area)), files, notes: new Set(notes().filter((note) => note.files.some((file) => lower(file) === lower(one.id))).map((note) => note.path)) };
    }
    const note = one.kind === 'note' ? notes().find((each) => each.path === one.id) : undefined;
    const work = one.kind === 'work' ? all.work.find((each) => each.id === one.id) : undefined;
    const paths = note?.files ?? work?.files;
    if (!paths) return undefined;
    const near = note ? [note.path, ...note.links, ...notes().filter((each) => each.links.includes(note.path)).map((each) => each.path)] : [];
    return { areas: new Set(paths.flatMap((file) => homeOf(file) ?? [])), files: new Set(paths.flatMap((file) => fileAt().get(lower(file)) ?? [])), notes: new Set(near) };
  };
  const wanted = () => lower(search().trim());
  const found = createMemo(() => {
    const all = atlas();
    const word = wanted();
    if (!all || !word) return undefined;
    const areas = all.areas.flatMap((area, n) => (lower(area.at).includes(word) || lower(areaName(n)).includes(word) ? [n] : []));
    const files = all.files.flatMap((file, n) => (lower(file.path).includes(word) ? [n] : []));
    return { areas, files, notes: notes().filter((note) => lower(note.path).includes(word) || lower(note.text).includes(word)) };
  });
  const lit = createMemo(() => {
    const hit = found();
    if (hit) return { areas: new Set([...hit.areas, ...hit.files.map((n) => atlas()!.files[n]!.area)]), files: new Set(hit.files), notes: new Set(hit.notes.map((note) => note.path)) };
    return reach(hover() ?? picked());
  });
  const shown = createMemo(() => hover() ?? picked());
  const isLitFile = (n: number): boolean => {
    const file = atlas()?.files[n];
    if (!file || (only() && kindOf(file.path) !== only()) || (recent() && !newest().has(n))) return false;
    return lit()?.files.has(n) ?? true;
  };
  const isLitArea = (n: number) => lit()?.areas.has(n) ?? true;

  // The lines: the strongest of each part while nothing is picked, all of the picked one's then.
  const areaLines = createMemo(() => {
    const all = atlas();
    const place = layout();
    if (!all || !place) return [];
    const pairs = new Map<string, { a: number; b: number; count: number }>();
    for (const [a, area] of all.areas.entries()) for (const { to: b, count } of area.uses ?? []) {
      const key = a < b ? `${a} ${b}` : `${b} ${a}`;
      const pair = pairs.get(key);
      if (pair) pair.count += count;
      else pairs.set(key, { a: Math.min(a, b), b: Math.max(a, b), count });
    }
    const list = [...pairs.values()].sort((x, y) => y.count - x.count);
    const strong = new Set<(typeof list)[number]>();
    for (const n of all.areas.keys()) for (const one of list.filter((pair) => pair.a === n || pair.b === n).slice(0, 2)) strong.add(one);
    return list.map((pair) => ({ ...pair, strong: strong.has(pair), path: bend(place.areas[pair.a]!, place.areas[pair.b]!), width: Math.min(1 + Math.log2(pair.count) * 0.55, 5) }));
  });
  const centre = () => (shown()?.kind === 'area' ? areaAt().get(shown()!.id) : undefined);
  const fileLines = createMemo(() => {
    const one = shown();
    const place = layout();
    const n = one?.kind === 'file' ? fileAt().get(lower(one.id)) : undefined;
    if (n === undefined || !place) return [];
    return [...new Set([...atlas()!.files[n]!.uses, ...usedBy()[n]!])].map((to) => bend(place.files[n]!, place.files[to]!));
  });

  // Each note stands on the side its files are on, in their order from top to bottom, so its lines cross few others.
  const placedNotes = createMemo(() => {
    const place = layout();
    if (!place || notes().length === 0) return [];
    const middle = field().x + field().w / 2;
    const rows = notes().map((note) => {
      const at = noteAreas().get(note.path)!.map((n) => place.areas[n]!);
      const mean = (of: (one: Circle) => number, none: number) => (at.length ? at.reduce((sum, one) => sum + of(one), 0) / at.length : none);
      return { note, x: mean((one) => one.x, middle), y: mean((one) => one.y, box().h) };
    }).sort((a, b) => a.x - b.x);
    if (!sides()) {
      const fit = rows.slice(0, Math.max(Math.floor((box().w - 20) / (ROW_W + 8)), 1));
      const w = Math.min((box().w - 20) / fit.length - 8, SIDE);
      const from = (box().w - fit.length * (w + 8) + 8) / 2;
      return fit.map(({ note }, n) => ({ note, side: 2, x: from + n * (w + 8), y: 8, w, h: ROW_H }));
    }
    const room = bySides();
    const half = Math.min(Math.ceil(rows.length / 2), room);
    const columns = [rows.slice(0, half), rows.slice(half, half + room)];
    return columns.flatMap((column, side) => {
      const sorted = column.toSorted((a, b) => a.y - b.y);
      const step = Math.min((box().h - 84) / Math.max(sorted.length, 1), 112);
      const top = (box().h - 74 - step * sorted.length) / 2 + 8;
      return sorted.map(({ note }, n) => ({ note, side, x: side ? box().w - SIDE - 14 : 14, y: top + step * n + (step - NOTE_H) / 2, w: SIDE, h: NOTE_H - 10 }));
    });
  });
  const noteLines = createMemo(() => {
    const place = layout();
    if (!place) return [];
    return placedNotes().flatMap(({ note, side, x, y, w, h }) => noteAreas().get(note.path)!.map((n) => {
      const to = seen(place.areas[n]!);
      const from = side === 2 ? { x: x + w / 2, y: y + h } : { x: side ? x : x + w, y: y + h / 2 };
      const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      const end = { x: to.x - ((to.x - from.x) / far) * to.r, y: to.y - ((to.y - from.y) / far) * to.r };
      const mid = { x: (from.x + end.x) / 2, y: (from.y + end.y) / 2 };
      const [one, two] = side === 2 ? [{ x: from.x, y: mid.y }, { x: end.x, y: mid.y }] : [{ x: mid.x, y: from.y }, { x: mid.x, y: end.y }];
      return { note: note.path, area: n, path: `M${from.x.toFixed(1)} ${from.y.toFixed(1)}C${one.x.toFixed(1)} ${one.y.toFixed(1)} ${two.x.toFixed(1)} ${two.y.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}` };
    }));
  });
  const isLineLit = (note: string, area: number) => {
    const one = shown();
    if (one?.kind === 'note') return one.id === note;
    if (one?.kind === 'area') return areaAt().get(one.id) === area;
    return !!one && !!lit()?.notes.has(note) && lit()!.areas.has(area);
  };

  // Names of files, once they have room: the biggest in view first, and none over another.
  const names = createMemo(() => {
    const place = layout();
    const all = atlas();
    if (!place || !all) return [];
    const one = shown();
    const told = one !== undefined && one.kind !== 'area';
    const taken: { l: number; r: number; t: number; b: number }[] = [];
    const list = all.files.map((file, n) => ({ n, file, at: seen(place.files[n]!) })).filter(({ n, at }) => isLitFile(n) && (at.r >= NAMED_FROM || (told && lit()?.files.has(n))) && at.x > 0 && at.x < box().w && at.y > 0 && at.y < box().h);
    return list.sort((a, b) => Number(one?.id === b.file.path) - Number(one?.id === a.file.path) || b.at.r - a.at.r).flatMap(({ n, file, at }) => {
      const name = fileName(file.path);
      const wide = name.length * 3.4;
      const spot = { l: at.x - wide, r: at.x + wide, t: at.y + at.r + 1, b: at.y + at.r + 15 };
      if (taken.length >= MOST_NAMES || taken.some((other) => spot.l < other.r && spot.r > other.l && spot.t < other.b && spot.b > other.t)) return [];
      taken.push(spot);
      return [{ n, name, x: at.x, y: spot.b - 2 }];
    });
  });

  // Moving over the map. Zoomed out fully it stays whole and centred; it can never be lost out of the window.
  const held = (next: Camera): Camera => {
    const k = Math.min(Math.max(next.k, 1), NEAREST);
    const limit = (at: number, size: number) => Math.min(Math.max(at, size * (1 - k)), 0);
    return { k, x: limit(next.x, box().w), y: limit(next.y, box().h) };
  };
  let moving = 0;
  const glide = (to: Camera) => {
    cancelAnimationFrame(moving);
    const end = held(to);
    if (level(root) !== 'full') return void setCamera(end);
    const from = camera();
    const start = performance.now();
    const step = (now: number) => {
      const part = Math.min((now - start) / 260, 1);
      const ease = 1 - (1 - part) ** 3;
      setCamera({ x: from.x + (end.x - from.x) * ease, y: from.y + (end.y - from.y) * ease, k: from.k + (end.k - from.k) * ease });
      if (part < 1) moving = requestAnimationFrame(step);
    };
    moving = requestAnimationFrame(step);
  };
  onCleanup(() => cancelAnimationFrame(moving));
  createEffect(on(box, () => setCamera((now) => held(now)), { defer: true }));
  const zoomed = (by: number, x = box().w / 2, y = box().h / 2): Camera => {
    const now = camera();
    const k = Math.min(Math.max(now.k * by, 1), NEAREST);
    return { k, x: x - ((x - now.x) / now.k) * k, y: y - ((y - now.y) / now.k) * k };
  };
  const whole = () => glide({ x: 0, y: 0, k: 1 });
  const closer = (n: number) => {
    const at = layout()?.areas[n];
    if (!at) return;
    const k = Math.min(Math.max((Math.min(box().w, box().h) * 0.42) / at.r, 1.4), NEAREST);
    glide({ k, x: box().w / 2 - at.x * k, y: box().h / 2 - at.y * k });
  };
  onMount(() => {
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(moving);
      const rect = stage.getBoundingClientRect();
      setCamera(held(zoomed(Math.exp(-e.deltaY * 0.0016), e.clientX - rect.left, e.clientY - rect.top)));
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => stage.removeEventListener('wheel', wheel));
  });
  let drag: { x: number; y: number; from: Camera; moved: boolean } | undefined;
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('button, input')) return;
    drag = { x: e.clientX, y: e.clientY, from: camera(), moved: false };
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const [x, y] = [e.clientX - drag.x, e.clientY - drag.y];
    if (!drag.moved && Math.hypot(x, y) < 5) return;
    if (!drag.moved) { drag.moved = true; cancelAnimationFrame(moving); stage.setPointerCapture(e.pointerId); }
    setHover(undefined);
    setCamera(held({ ...drag.from, x: drag.from.x + x, y: drag.from.y + y }));
  };
  const targetOf = (e: Event): Picked | undefined => {
    const el = (e.target as Element).closest<SVGElement>('[data-file], [data-area]');
    if (!el) return undefined;
    return el.dataset.file !== undefined ? { kind: 'file', id: atlas()!.files[Number(el.dataset.file)]!.path } : { kind: 'area', id: atlas()!.areas[Number(el.dataset.area)]!.at };
  };
  const pick = (one: Picked | undefined) => { setSearch(''); setHover(undefined); setPicked(one); };
  const up = (e: PointerEvent) => {
    const was = drag;
    drag = undefined;
    if (!was || was.moved) return;
    pick(targetOf(e));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (search()) return void setSearch('');
      if (picked()) return void pick(undefined);
      if (camera().k > 1) return whole();
      return props.onClose();
    }
    if ((e.target as Element).closest('input') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') glide(zoomed(1.5));
    else if (e.key === '-') glide(zoomed(1 / 1.5));
    else if (e.key === '0') whole();
    else if (e.key === '/') { e.preventDefault(); root.querySelector<HTMLInputElement>('.atlas-search input')?.focus(); }
  };

  const counts = createMemo(() => {
    const out: Record<Kind, number> = { code: 0, look: 0, words: 0, test: 0 };
    for (const file of atlas()?.files ?? []) out[kindOf(file.path)] += 1;
    return out;
  });
  const bare = createMemo(() => (atlas()?.areas ?? []).flatMap((area, n) => (area.files >= 3 && area.at !== '*' && !notes().some((note) => noteAreas().get(note.path)!.includes(n)) ? [n] : [])));
  /** What the notes say of a part or a file: the lines that name it. */
  const said = (inside: (path: string) => boolean) => notes().flatMap((note) => {
    const files = note.files.filter(inside);
    const lines = files.length ? linesOf(note).filter(({ line }) => files.some((file) => line.includes(file))).map(({ words }) => words).slice(0, 5) : [];
    return lines.length ? [{ note, lines }] : [];
  });
  const doneIn = (inside: (path: string) => boolean) => works().filter((one) => one.files.some(inside)).slice(0, 4);

  const Chip = (own: { one: Picked; children: string }) => (
    <button type="button" class="atlas-chip" onPointerEnter={() => setHover(own.one)} onPointerLeave={() => setHover(undefined)} onClick={() => pick(own.one)}>{own.children}</button>
  );
  const Chips = (own: { label: string; list: Picked[]; name: (one: Picked) => string }) => (
    <Show when={own.list.length}>
      <section><h3>{own.label}</h3><div class="atlas-chips"><For each={own.list}>{(one) => <Chip one={one}>{own.name(one)}</Chip>}</For></div></section>
    </Show>
  );
  const Files = (own: { label: string; list: { path: string; drawn?: boolean }[] }) => {
    const [all, setAll] = createSignal(false);
    return <Show when={own.list.length}>
      <section><h3>{own.label}</h3>
        <ul class="atlas-files"><For each={all() ? own.list : own.list.slice(0, PANEL_FILES)}>{({ path }) => (
          <li><Show when={fileAt().has(lower(path))} fallback={<span class="atlas-file"><span class="atlas-dot" data-kind={kindOf(path)} />{fileName(path)}</span>}>
            <button type="button" class="atlas-file" title={path} onPointerEnter={() => setHover({ kind: 'file', id: path })} onPointerLeave={() => setHover(undefined)} onClick={() => pick({ kind: 'file', id: path })}><span class="atlas-dot" data-kind={kindOf(path)} />{fileName(path)}</button>
          </Show></li>
        )}</For></ul>
        <Show when={!all() && own.list.length > PANEL_FILES}><button type="button" class="btn ghost" onClick={() => setAll(true)}>{t('atlas.allFiles', { n: own.list.length })}</button></Show>
      </section>
    </Show>;
  };
  const Said = (own: { list: { note: Note; lines: string[] }[]; none: string }) => (
    <section><h3>{t('atlas.said')}</h3>
      <Show when={own.list.length} fallback={<p class="atlas-quiet">{own.none}</p>}>
        <ul class="atlas-said"><For each={own.list}>{({ note, lines }) => <li><Chip one={{ kind: 'note', id: note.path }}>{noteName(note.path)}</Chip><For each={lines}>{(line) => <p>{line}</p>}</For></li>}</For></ul>
      </Show>
    </section>
  );
  const Works = (own: { list: Atlas['work'] }) => (
    <Show when={own.list.length}>
      <section><h3>{t('atlas.work')}</h3>
        <ul class="atlas-works"><For each={own.list}>{(one) => (
          <li><button type="button" onPointerEnter={() => setHover({ kind: 'work', id: one.id })} onPointerLeave={() => setHover(undefined)} onClick={() => pick({ kind: 'work', id: one.id })}>
            <span class="atlas-work-name">{one.title}</span><span class="atlas-when">{day(one.at)}</span>
            <Show when={one.recap}><span class="atlas-recap">{one.recap}</span></Show>
          </button></li>
        )}</For></ul>
      </section>
    </Show>
  );
  const Head = (own: { kind: string; name: string; path?: string }) => (
    <header class="atlas-about">
      <p class="atlas-what">{own.kind}</p><h2>{own.name}</h2>
      <Show when={own.path && own.path !== own.name}><p class="atlas-path">{own.path}</p></Show>
    </header>
  );
  const Ask = (own: { text: string; label: string }) => <button type="button" class="btn primary" onClick={() => props.onAsk(own.text)}>{own.label}</button>;

  const Overview = () => <>
    <Head kind={t('atlas.whole')} name={props.name} />
    <p class="atlas-lead">{t('atlas.sum', { files: new Intl.NumberFormat(lang()).format(atlas()!.total), n: atlas()!.areas.length })}{notes().length ? ` ${t('atlas.kept', { n: notes().length })}` : ''}</p>
    <Works list={works().slice(0, 4)} />
    <Chips label={t('atlas.notes')} list={notes().map((note) => ({ kind: 'note', id: note.path }))} name={(one) => noteName(one.id)} />
    <Show when={atlas()!.own && !notes().length}><section><h3>{t('atlas.notes')}</h3><p class="atlas-quiet">{t('atlas.own', { at: atlas()!.own! })}</p></section></Show>
    <Show when={bare().length && !atlas()!.own}>
      <section><h3>{t('atlas.bare')}</h3>
        <p class="atlas-quiet">{t('atlas.bareWhy')}</p>
        <div class="atlas-chips"><For each={bare()}>{(n) => <Chip one={{ kind: 'area', id: atlas()!.areas[n]!.at }}>{areaName(n)}</Chip>}</For></div>
        <Ask label={t('atlas.write')} text={t('atlas.writeText', { parts: bare().map((n) => atlas()!.areas[n]!.at || areaName(n)).join(', ') })} />
      </section>
    </Show>
    <Show when={atlas()!.left.length}><section><h3>{t('atlas.left')}</h3><p class="atlas-quiet">{atlas()!.left.map(last).join(', ')}</p></section></Show>
    <Show when={atlas()!.cut}><p class="atlas-quiet">{t('atlas.cut')}</p></Show>
  </>;
  const AreaPanel = (own: { n: number }) => {
    const area = () => atlas()!.areas[own.n]!;
    const inside = (path: string) => homeOf(path) === own.n;
    const areas = (list: number[]): Picked[] => list.map((n) => ({ kind: 'area', id: atlas()!.areas[n]!.at }));
    const name = (one: Picked) => areaName(areaAt().get(one.id)!);
    const uses = () => (area().uses ?? []).toSorted((a, b) => b.count - a.count).slice(0, 8).map(({ to }) => to);
    const users = () => atlas()!.areas.map((one, n) => ({ n, count: one.uses?.find(({ to }) => to === own.n)?.count ?? 0 })).filter(({ count }) => count).sort((a, b) => b.count - a.count).slice(0, 8).map(({ n }) => n);
    const files = () => atlas()!.files.filter((file) => file.area === own.n).map((file) => ({ path: file.path, weight: file.bytes })).sort((a, b) => b.weight - a.weight);
    return <>
      <Head kind={t('atlas.part', { n: area().files })} name={areaName(own.n)} path={area().at === '*' ? undefined : area().at} />
      <div class="atlas-do">
        <Ask label={t('map.ask')} text={t('map.askText', { name: areaName(own.n), at: area().at || '.' })} />
        <button type="button" class="btn" onClick={() => closer(own.n)}>{t('atlas.closer')}</button>
      </div>
      <Said list={said(inside)} none={atlas()!.own && !notes().length ? t('atlas.own', { at: atlas()!.own! }) : t('atlas.unsaid')} />
      <Chips label={t('atlas.uses')} list={areas(uses())} name={name} />
      <Chips label={t('atlas.usedBy')} list={areas(users())} name={name} />
      <Works list={doneIn(inside)} />
      <Files label={t('atlas.files')} list={files()} />
    </>;
  };
  const FilePanel = (own: { n: number }) => {
    const file = () => atlas()!.files[own.n]!;
    const same = (path: string) => lower(path) === lower(file().path);
    const list = (ns: number[]) => ns.map((n) => ({ path: atlas()!.files[n]!.path }));
    return <>
      <Head kind={`${t(`atlas.kind.${kindOf(file().path)}`)} · ${bytes(file().bytes)}`} name={last(file().path)} path={file().path} />
      <div class="atlas-do"><Ask label={t('atlas.askFile')} text={t('map.askText', { name: last(file().path), at: file().path })} /></div>
      <Said list={said(same)} none={t('atlas.unsaidFile')} />
      <Chips label={t('atlas.in')} list={[{ kind: 'area', id: atlas()!.areas[file().area]!.at }]} name={() => areaName(file().area)} />
      <Files label={t('atlas.uses')} list={list(file().uses)} />
      <Files label={t('atlas.usedBy')} list={list(usedBy()[own.n]!)} />
      <Works list={doneIn(same)} />
    </>;
  };
  /** A file named in a note is a place on this map. */
  const inWords = (e: MouseEvent) => {
    const path = (e.target as Element).closest('a, button, code')?.textContent?.trim() ?? '';
    if (!fileAt().has(lower(path))) return;
    e.preventDefault();
    e.stopPropagation();
    pick({ kind: 'file', id: path });
  };
  const NotePanel = (own: { note: Note }) => {
    const near = () => [...new Set([...own.note.links, ...notes().filter((each) => each.links.includes(own.note.path)).map((each) => each.path)])].filter((path) => path !== INDEX && notes().some((each) => each.path === path));
    return <>
      <Head kind={t('atlas.note')} name={noteName(own.note.path)} path={own.note.path} />
      <Show when={own.note.stale}><p class="atlas-quiet">{t('atlas.stale')}</p></Show>
      <div class="atlas-words" ref={(el) => el.addEventListener('click', inWords, true)}><Markdown text={own.note.text.replace(/\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g, (_, to: string, as?: string) => `**${as || to}**`).replace(/ \(stale\?\)$/gmu, '')} /></div>
      <Chips label={t('atlas.to')} list={near().map((id) => ({ kind: 'note', id }))} name={(one) => noteName(one.id)} />
      <Show when={own.note.missing.length}><section><h3>{t('atlas.missing')}</h3><p class="atlas-quiet">{own.note.missing.join(', ')}</p></section></Show>
      <Files label={t('atlas.about')} list={own.note.files.map((path) => ({ path }))} />
    </>;
  };
  const WorkPanel = (own: { work: Atlas['work'][number] }) => <>
    <Head kind={`${t('atlas.conversation')} · ${day(own.work.at)}`} name={own.work.title} />
    <Show when={own.work.recap}><p class="atlas-lead">{own.work.recap}</p></Show>
    <div class="atlas-do"><button type="button" class="btn primary" onClick={() => props.onOpen(own.work.id)}>{t('atlas.openConversation')}</button></div>
    <Files label={t('atlas.changed')} list={own.work.files.map((path) => ({ path }))} />
  </>;
  const Found = () => {
    const hit = () => found()!;
    return <>
      <Head kind={t('atlas.results')} name={search().trim()} />
      <Show when={hit().areas.length || hit().files.length || hit().notes.length} fallback={<p class="atlas-quiet">{t('atlas.nothing')}</p>}>
        <Chips label={t('atlas.parts')} list={hit().areas.map((n) => ({ kind: 'area', id: atlas()!.areas[n]!.at }))} name={(one) => areaName(areaAt().get(one.id)!)} />
        <Chips label={t('atlas.notes')} list={hit().notes.map((note) => ({ kind: 'note', id: note.path }))} name={(one) => noteName(one.id)} />
        <Files label={t('atlas.files')} list={hit().files.slice(0, MOST_FOUND).map((n) => ({ path: atlas()!.files[n]!.path }))} />
      </Show>
    </>;
  };
  const panel = () => {
    const one = picked();
    if (found()) return <Found />;
    if (one?.kind === 'area' && areaAt().has(one.id)) return <AreaPanel n={areaAt().get(one.id)!} />;
    if (one?.kind === 'file' && fileAt().has(lower(one.id))) return <FilePanel n={fileAt().get(lower(one.id))!} />;
    const note = one?.kind === 'note' && notes().find((each) => each.path === one.id);
    if (note) return <NotePanel note={note} />;
    const work = one?.kind === 'work' && atlas()!.work.find((each) => each.id === one.id);
    return work ? <WorkPanel work={work} /> : <Overview />;
  };
  let side: HTMLElement | undefined;
  createEffect(on(picked, () => side?.scrollTo({ top: 0 }), { defer: true }));

  const pointed = () => {
    const one = hover();
    const n = one?.kind === 'file' ? fileAt().get(lower(one.id)) : undefined;
    return n === undefined || !layout() || names().some((one) => one.n === n) ? undefined : { at: seen(layout()!.files[n]!), path: atlas()!.files[n]!.path };
  };
  return (
    <section class="atlas" ref={root} aria-labelledby="atlas-title" onKeyDown={keys}>
      <header class="atlas-head">
        <button type="button" class="iconbtn" ref={close} aria-label={t('atlas.back')} title={t('atlas.back')} onClick={props.onClose}><Icon name="left" /></button>
        <h1 id="atlas-title">{t('atlas.title')}</h1>
        <Show when={picked() || search()}><button type="button" class="btn ghost" onClick={() => { pick(undefined); whole(); }}>{t('atlas.all')}</button></Show>
        <label class="atlas-search"><Icon name="search" small /><input type="search" placeholder={t('atlas.search')} aria-label={t('atlas.search')} value={search()} onInput={(e) => setSearch(e.currentTarget.value)} /></label>
      </header>
      <div class="atlas-body">
        <div class="atlas-stage" ref={stage} classList={{ focused: !!lit(), close: camera().k > 1 }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag = undefined)}
          onPointerOver={(e) => { if (!drag && !(e.target as Element).closest('button')) setHover(targetOf(e)); }} onPointerLeave={() => setHover(undefined)}>
          <Show when={layout()} fallback={<p class="atlas-wait" role="status">{read.loading ? t('map.loading') : t('map.failed')}<Show when={!read.loading}><button type="button" class="btn" onClick={() => void refetch()}>{t('atlas.again')}</button></Show></p>}>
            {(place) => <Show when={atlas()!.files.length} fallback={<p class="atlas-wait">{t('atlas.empty')}</p>}>
              <svg class="atlas-map" width={box().w} height={box().h} role="group" aria-label={t('atlas.label', { name: props.name })}>
                <g class="atlas-ties" aria-hidden="true"><For each={noteLines()}>{(line) => <path d={line.path} classList={{ lit: isLineLit(line.note, line.area) }} />}</For></g>
                <g transform={`translate(${camera().x} ${camera().y}) scale(${camera().k})`}>
                  <g class="atlas-links" aria-hidden="true"><For each={areaLines()}>{(line) => (
                    <path d={line.path} stroke-width={line.width} classList={{ strong: line.strong, lit: centre() === line.a || centre() === line.b }} />
                  )}</For></g>
                  <For each={atlas()!.areas}>{(area, n) => (
                    <circle class="atlas-area" classList={{ dim: !isLitArea(n()), on: picked()?.kind === 'area' && picked()!.id === area.at, busy: workingAreas().has(n()) }} data-area={n()}
                      cx={place().areas[n()]!.x} cy={place().areas[n()]!.y} r={place().areas[n()]!.r} role="button" tabindex="0" aria-pressed={picked()?.kind === 'area' && picked()!.id === area.at}
                      aria-label={`${areaName(n())}, ${t('atlas.part', { n: area.files })}`} onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setHover({ kind: 'area', id: area.at }); }} onBlur={() => setHover(undefined)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick({ kind: 'area', id: area.at }); } }} />
                  )}</For>
                  <g class="atlas-links files" aria-hidden="true"><For each={fileLines()}>{(path) => <path d={path} class="lit" stroke-width={1.4} />}</For></g>
                  <g aria-hidden="true"><For each={atlas()!.files}>{(file, n) => (
                    <circle class="atlas-dot" data-file={n()} data-kind={kindOf(file.path)} classList={{ dim: !isLitFile(n()), new: newest().has(n()), on: picked()?.kind === 'file' && picked()!.id === file.path }}
                      cx={place().files[n()]!.x} cy={place().files[n()]!.y} r={place().files[n()]!.r} />
                  )}</For></g>
                </g>
                <g class="atlas-names" aria-hidden="true">
                  <For each={atlas()!.areas}>{(area, n) => {
                    const at = () => seen(place().areas[n()]!);
                    return <text classList={{ dim: !isLitArea(n()) }} x={at().x} y={at().y + at().r + 15}>{areaName(n())}<tspan x={at().x} dy="14">{new Intl.NumberFormat(lang()).format(area.files)}</tspan></text>;
                  }}</For>
                  <For each={names()}>{(one) => <text class="file" x={one.x} y={one.y}>{one.name}</text>}</For>
                </g>
              </svg>
              <For each={placedNotes()}>{({ note, x, y, w, h }) => (
                <button type="button" class="atlas-note" style={{ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` }} aria-pressed={picked()?.kind === 'note' && picked()!.id === note.path}
                  classList={{ dim: !!lit() && !lit()!.notes.has(note.path) }} onPointerEnter={() => setHover({ kind: 'note', id: note.path })} onPointerLeave={() => setHover(undefined)} onClick={() => pick({ kind: 'note', id: note.path })}>
                  <span class="atlas-note-name"><Icon name="file" small />{noteName(note.path)}</span>
                  <Show when={h > ROW_H}><span class="atlas-note-words">{linesOf(note)[0]?.words}</span></Show>
                </button>
              )}</For>
              <Show when={pointed()}>{(one) => <p class="atlas-tip" aria-hidden="true" style={{ left: `${Math.min(Math.max(one().at.x, 90), box().w - 90)}px`, top: `${one().at.y - one().at.r - 8}px` }}>{fileName(one().path)}</p>}</Show>
              <div class="atlas-foot">
                <div class="atlas-kinds" role="group" aria-label={t('atlas.show')}>
                  <For each={KINDS.filter((kind) => counts()[kind])}>{(kind) => (
                    <button type="button" aria-pressed={only() === kind} onClick={() => setOnly(only() === kind ? undefined : kind)}><span class="atlas-dot" data-kind={kind} />{t(`atlas.kind.${kind}`)}</button>
                  )}</For>
                  <Show when={newest().size}><button type="button" aria-pressed={recent()} onClick={() => setRecent(!recent())}><span class="atlas-dot new" />{t('atlas.newest')}</button></Show>
                </div>
                <div class="atlas-zoom">
                  <button type="button" class="iconbtn" aria-label={t('atlas.out')} title={t('atlas.out')} disabled={camera().k <= 1} onClick={() => glide(zoomed(1 / 1.6))}><Icon name="min" small /></button>
                  <button type="button" class="iconbtn" aria-label={t('atlas.near')} title={t('atlas.near')} disabled={camera().k >= NEAREST} onClick={() => glide(zoomed(1.6))}><Icon name="plus" small /></button>
                  <button type="button" class="iconbtn" aria-label={t('atlas.fit')} title={t('atlas.fit')} disabled={camera().k <= 1} onClick={whole}><Icon name="expand" small /></button>
                </div>
              </div>
            </Show>}
          </Show>
        </div>
        <Show when={atlas()}><aside class="atlas-side" aria-live="polite" ref={side}>{panel()}</aside></Show>
      </div>
    </section>
  );
}
