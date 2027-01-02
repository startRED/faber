import { createEffect, createMemo, createResource, createSignal, For, type JSX, on, onCleanup, onMount, Show } from 'solid-js';
import { api, type ProjectAtlas as Atlas } from './api.ts';
import { bend, type Box, type Kind, kindOf, KINDS, type More, mosaicOf, OPEN, type Part, partAt, partsOf, PICTURE, type Region, type Tile, TWO_LINES, wayTo } from './atlas-layout.ts';
import { Kept, PickMenu } from './controls.tsx';
import { FileReader } from './FileView.tsx';
import { Icon } from './Glyphs.tsx';
import { bytes, lang, t } from './i18n.ts';
import { mediaSession, type MediaSession } from './Media.tsx';
import { level } from './motion.ts';
import './project-atlas.css';

// The whole project on one screen: each folder is a region with its pictures and its main files inside. Entering a region goes into
// that folder, a file opens beside the map as a person reads it (a document as a page, a picture as itself), and what an AI knows,
// what uses what and what was last done are words on a click. One read per opening and per answer that ends; everything it draws
// goes with it when it closes.

/** Where the person is: a folder, and the file or the conversation that is open beside it. */
interface Spot { place: string; loose?: boolean; file?: string; work?: string; search?: string }
type Pointed = { kind: 'part' | 'file' | 'note' | 'work'; id: string };
type Note = Atlas['notes'][number];
type Since = 'visit' | 'today' | 'week';

const INDEX = '.faber/notes/index.md';
/** Rows a list of files shows, and how many more each time. */
const ROWS = 12;
const MORE_ROWS = 200;
const DAY = 864e5;
/** Lines of one region at once: more would be a web. */
const MOST_LINES = 9;
/** A picture this big stays as its name on the map: reading it only to draw a stamp costs more than it says. */
const STAMP_BYTES = 6_000_000;

const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
/** A file as a person tells it from the others: ten of them may be called `index`. */
const fileName = (path: string) => (/(?:^|\/)(?:index|__init__|init|mod|main|page|readme)\.[^/]+$/i.test(path) ? path.split('/').slice(-2).join('/') : last(path));
const lower = (text: string) => text.toLowerCase();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const noteName = (path: string) => capital(last(path).replace(/\.md$/i, '').replace(/[-_]+/g, ' '));
/** A line of a note as plain words: no list mark, no code marks, no brackets of a link. */
const plain = (line: string) => line.replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/, '').replace(/\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g, (_, to: string, as?: string) => as || to).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/ \(stale\?\)$/u, '').replace(/^\s*\|(.*)\|\s*$/, (_, cells: string) => cells.split('|').map((cell) => cell.trim()).filter(Boolean).join(': ')).trim();
const linesOf = (note: Note) => note.text.split('\n').map((line) => ({ line, words: plain(line) })).filter(({ words }) => words && !/^-{3,}$/.test(words));
/** A line that only lists files says nothing in words: the files are on the map already. */
const onlyNames = (line: string) => { const words = line.split(/[\s,;]+/).filter((word) => /[\p{L}\d]/u.test(word) && !/:\W*$/.test(word)); return words.filter((word) => /[/\\]|\.[a-z]\w{0,7}\W*$/i.test(word)).length > words.length * 0.6 && words.length > 0; };
const day = (at: number) => new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short' }).format(at);
const moment = (at: number) => new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at);
const number = (n: number) => new Intl.NumberFormat(lang()).format(n);

/** When the person last left the map of a project. Only on this screen, and the map is whole without it. */
const seenKey = (id: string) => `faber.atlas.seen.${id}`;
const lastVisit = (id: string): number => { try { return Number(localStorage.getItem(seenKey(id))) || 0; } catch { return 0; } };
const left = (id: string) => { try { localStorage.setItem(seenKey(id), String(Date.now())); } catch { /* The next visit has nothing to compare with. */ } };

/** Pictures become small stamps, two at a time: each is read whole, drawn once and let go, so a folder of screenshots never
 * stays in memory. */
function stamps() {
  const waiting: (() => Promise<void>)[] = [];
  let busy = 0;
  const next = () => {
    while (busy < 2 && waiting.length) {
      busy += 1;
      void waiting.shift()!().catch(() => {}).finally(() => { busy -= 1; next(); });
    }
  };
  return (session: MediaSession, path: string, canvas: HTMLCanvasElement, done: (ok: boolean) => void) => {
    waiting.push(async () => {
      if (!canvas.isConnected) return;
      const image = new Image();
      let url: string | undefined;
      try {
        session.forget(path);
        url = await session.grant(path);
        image.src = url;
        await image.decode();
        const [w, h] = [canvas.width, canvas.height];
        const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
        const pen = canvas.getContext('2d')!;
        pen.imageSmoothingQuality = 'medium';
        // Small art keeps its pixels: blown up smooth it would be a smudge.
        pen.imageSmoothingEnabled = scale < 2;
        pen.drawImage(image, (w - image.naturalWidth * scale) / 2, (h - image.naturalHeight * scale) / 2, image.naturalWidth * scale, image.naturalHeight * scale);
        done(true);
      } catch { done(false); } finally {
        image.removeAttribute('src');
        if (url) session.release(url);
      }
    });
    next();
  };
}

export function ProjectAtlas(props: {
  projectId: string; name: string;
  /** The conversation on the screen, when it works in a copy of the project of its own: the map opens on that copy. */
  conversation?: string;
  /** Changes when a conversation of the project ends an answer: the map is read again. */
  stamp?: number;
  /** The files the answer on screen is changing now, from the project's folder. */
  working?: string[];
  /** `copy` is the conversation whose copy the map shows. */
  onAsk: (text: string, copy?: string) => void; onOpen: (conversation: string) => void; onClose: () => void;
}) {
  // eslint-disable-next-line solid/reactivity -- the copy it opens on; the person changes it from there.
  const [version, setVersion] = createSignal<string | undefined>(props.conversation);
  const [read, { refetch }] = createResource(() => ({ id: props.projectId, version: version(), stamp: props.stamp }), async ({ id, version: of }) => {
    const atlas = await api.projectAtlas(id, of).catch(() => undefined);
    // A copy that is gone by now: the project's own folder is always there.
    if (!atlas && of !== undefined && of === version() && id === props.projectId) setVersion(undefined);
    return { id, of, atlas };
  });
  const atlas = () => (read.latest?.id === props.projectId && read.latest.of === version() ? read.latest.atlas : undefined);

  // Every step is kept, so Back returns to what was open and not only to the folder above.
  const [trail, setTrail] = createSignal<{ spots: Spot[]; at: number }>({ spots: [{ place: '' }], at: 0 });
  const spot = () => trail().spots[trail().at]!;
  /** What was pressed may be gone after a step: the keyboard then goes on from where the person is now. */
  const keeping = (step: () => void) => {
    const inside = root.contains(document.activeElement);
    step();
    if (inside && !root.contains(document.activeElement)) (root.querySelector<HTMLElement>('.atlas-reader .rc-body') ?? root.querySelector<HTMLElement>('.atlas-way [aria-current]'))?.focus({ preventScroll: true });
  };
  const go = (next: Spot) => keeping(() => {
    const held = search();
    setSearch(next.search ?? '');
    setHover(undefined);
    if (JSON.stringify(next) === JSON.stringify(spot())) return;
    // Back also returns to the words that were searched here.
    setTrail(({ spots, at }) => ({ spots: [...spots.slice(0, at), { ...spots[at]!, search: held || undefined }, next], at: at + 1 }));
  });
  const step = (by: -1 | 1) => keeping(() => {
    setHover(undefined);
    setTrail(({ spots, at }) => ({ spots, at: Math.min(Math.max(at + by, 0), spots.length - 1) }));
    setSearch(spot().search ?? '');
  });
  const [hover, setHover] = createSignal<Pointed>();
  const [search, setSearch] = createSignal('');
  const [only, setOnly] = createSignal<Kind>();
  const [since, setSince] = createSignal<Since>();
  const [noted, setNoted] = createSignal(false);
  const [wide, setWide] = createSignal(false);
  const [box, setBox] = createSignal({ w: 0, h: 0 });
  const [visit, setVisit] = createSignal(0);
  let root!: HTMLElement;
  let stage!: HTMLDivElement;
  let map: HTMLDivElement | undefined;
  let close!: HTMLButtonElement;
  let side: HTMLElement | undefined;

  const begin = () => { setTrail({ spots: [{ place: '' }], at: 0 }); setSearch(''); setOnly(undefined); setSince(undefined); setNoted(false); setWide(false); };
  // Kept here: when the map closes, what it was given is already gone.
  let mapped = '';
  createEffect(on(() => props.projectId, (id, before) => {
    if (before !== undefined) { left(before); setVersion(props.conversation); begin(); }
    mapped = id;
    setVisit(lastVisit(id));
  }));
  onMount(() => {
    const measure = () => setBox({ w: stage.clientWidth, h: stage.clientHeight });
    const sizes = new ResizeObserver(measure);
    sizes.observe(stage);
    measure();
    close.focus({ preventScroll: true });
    onCleanup(() => { sizes.disconnect(); left(mapped); });
  });
  /** What the reader and the stamps read from: the project's folder, or the copy of a conversation. */
  const reads = () => `map:${version() ?? props.projectId}`;
  const session = createMemo(() => { const made = mediaSession(reads(), ''); onCleanup(() => made.close()); return made; });
  const stamp = stamps();

  const files = () => atlas()?.files ?? [];
  const tree = createMemo(() => (atlas() ? partsOf(atlas()!) : undefined));
  const fileAt = createMemo(() => new Map(files().map((file, n) => [lower(file.path), n])));
  /** A file as a link or a note writes it: `src/a.ts:42` and `a%20b.md` are files too. */
  const fileOf = (written: string): number | undefined => {
    const bare = written.replace(/(?::\d+(?:[-:]\d+)?|#L\d.*)$/, '');
    let open = bare;
    try { open = decodeURIComponent(bare); } catch { /* A name with a percent sign of its own. */ }
    return fileAt().get(lower(bare)) ?? fileAt().get(lower(open));
  };
  const place = createMemo((): Part | undefined => {
    const all = tree();
    if (!all) return undefined;
    const here = partAt(all, spot().place) ?? all;
    // Only the files beside the folders: they are a place like any other.
    return spot().loose ? { ...here, parts: [], all: here.own } : here;
  });
  const way = createMemo(() => (tree() ? wayTo(tree()!, place()!.at) : []));
  const partName = (part: Part) => (part.at === '' ? props.name : part.name);
  const nameAt = (at: string) => { const all = tree(); const part = all && partAt(all, at); return part ? partName(part) : last(at); };
  const notes = createMemo(() => (atlas()?.notes ?? []).filter((note) => note.path !== INDEX));
  const usedBy = createMemo(() => {
    const out = files().map((): number[] => []);
    for (const [n, file] of files().entries()) for (const to of file.uses) out[to]?.push(n);
    return out;
  });
  const works = () => (atlas()?.work ?? []).filter((one) => one.files.length || one.recap);
  const notedFiles = createMemo(() => new Set(notes().flatMap((note) => note.files.flatMap((file) => fileAt().get(lower(file)) ?? []))));
  /** When each file last changed: on the disk, or by a conversation that works in what the map shows. */
  const changed = createMemo(() => {
    const out = files().map(({ at }) => at);
    for (const one of works()) if (version() === undefined ? !one.copy : one.id === version()) for (const file of one.files) {
      const n = fileAt().get(lower(file));
      if (n !== undefined) out[n] = Math.max(out[n]!, one.at);
    }
    return out;
  });
  const start = (of: Since): number => (of === 'visit' ? visit() : of === 'week' ? Date.now() - 7 * DAY : new Date().setHours(0, 0, 0, 0));
  const newIn = createMemo(() => {
    const count = (of: Since) => { const from = start(of); return from ? changed().filter((at) => at >= from).length : 0; };
    return { visit: count('visit'), today: count('today'), week: count('week') };
  });

  // What the person asked to see: a word, a kind, what changed, what an AI wrote about. The map then draws only those files.
  const wanted = () => lower(search().trim());
  const filtered = () => !!wanted() || !!only() || !!since() || noted();
  const matches = createMemo(() => {
    if (!filtered()) return undefined;
    const word = wanted();
    const from = since() ? start(since()!) : 0;
    return new Set(files().flatMap((file, n) => (
      (!word || lower(file.path).includes(word)) && (!only() || kindOf(file.path) === only()) && (!from || changed()[n]! >= from) && (!noted() || notedFiles().has(n)) ? [n] : [])));
  });
  const openFile = () => (spot().file === undefined ? undefined : fileOf(spot().file!));
  const weights = createMemo(() => files().map(({ path, bytes, uses }, n) => 1 + Math.min(usedBy()[n]!.length, 40) * 1.5 + Math.min(uses.length, 20) * 0.3
    + (notedFiles().has(n) ? 12 : 0) + (changed()[n]! > Date.now() - 7 * DAY ? 6 : 0) + (/(?:^|\/)(?:readme|leia-me|index|main|app)\.[^/]+$/i.test(path) ? 8 : 0) + Math.log2(bytes + 2) * 0.2));
  const layout = createMemo(() => {
    const here = place();
    if (!here || box().w < 40) return undefined;
    const hit = matches();
    const open = wanted() ? undefined : openFile();
    // What is asked for and is not here leaves the map whole, and stepped back.
    const found = !hit || here.all.some((n) => hit.has(n));
    return mosaicOf(here, { w: box().w - 24, h: box().h - 66 }, files(), (n) => (n === open ? OPEN : hit && found && !hit.has(n) ? 0 : weights()[n]!));
  });
  /** The smallest region of this map each file is in. */
  const regionOf = createMemo(() => {
    const out = new Map<number, number>();
    for (const [n, { part, loose }] of (layout()?.regions ?? []).entries()) for (const file of loose ? part.own : part.all) out.set(file, n);
    return out;
  });
  const tileOf = createMemo(() => new Map<number, Box>((layout()?.tiles ?? []).map((tile) => [tile.file, tile])));
  /** Two files of one name on this map are told apart by their folders. */
  const twice = createMemo(() => {
    const names = (layout()?.tiles ?? []).map(({ file }) => lower(fileName(files()[file]!.path)));
    return new Set(names.filter((name, n) => names.indexOf(name) !== n));
  });
  const tileName = (path: string) => { const name = fileName(path); return twice().has(lower(name)) && path.includes('/') ? `${last(path)} · ${path.split('/').slice(-3, -1).join('/')}` : name; };

  /** The files a thing speaks of or touches: they stay lit while the rest steps back. */
  const reach = (one: Pointed | undefined): Set<number> | undefined => {
    if (!one) return undefined;
    if (one.kind === 'part') return undefined;
    if (one.kind === 'file') {
      const n = fileOf(one.id);
      const near = n === undefined ? [] : [...files()[n]!.uses, ...usedBy()[n]!];
      // A file that nothing touches leaves the map as it is: there is nothing else to point out.
      return near.length ? new Set([n!, ...near]) : undefined;
    }
    const paths = one.kind === 'note' ? notes().find((each) => each.path === one.id)?.files : atlas()?.work.find((each) => each.id === one.id)?.files;
    const at = paths?.flatMap((file) => fileAt().get(lower(file)) ?? []) ?? [];
    return at.length ? new Set(at) : undefined;
  };
  const openNote = () => notes().find((note) => note.path === spot().file);
  const shown = createMemo((): Pointed | undefined => hover() ?? (wanted() ? undefined : spot().work ? { kind: 'work', id: spot().work! } : openNote() ? { kind: 'note', id: spot().file! } : spot().file ? { kind: 'file', id: spot().file! } : undefined));
  const lit = createMemo(() => reach(shown()));
  const inRegion = ({ part, loose }: Region) => (loose ? part.own : part.all);
  const dimRegion = (one: Region) => { const hit = lit() ?? matches(); return !!hit && !inRegion(one).some((n) => hit.has(n)); };
  /** The smallest region around the open file, for when it is one block among many. */
  const holds = (one: Region) => { const n = openFile(); return n !== undefined && layout()?.regions[regionOf().get(n) ?? -1] === one; };
  const isBusy = (one: Region) => (props.working ?? []).some((path) => (one.loose ? folderOf(path) === one.part.at : path.startsWith(`${one.part.at}/`)));
  const notesIn = (one: Region) => notes().filter((note) => note.files.some((file) => (one.loose ? folderOf(file) === one.part.at : lower(file).startsWith(`${lower(one.part.at)}/`)))).length;

  // What touches the thing pointed at, as lines to where it is on this map.
  const lines = createMemo((): { path: string; width: number }[] => {
    const at = layout();
    const one = hover();
    if (!at || !one || one.kind === 'work' || one.kind === 'note') return [];
    const ends = new Map<Box, number>();
    let from: Box | undefined;
    const add = (n: number, out: (region: Region) => boolean) => {
      const region = at.regions[regionOf().get(n) ?? -1];
      if (region && !out(region)) return;
      const end = (one.kind === 'file' && tileOf().get(n)) || region;
      if (end && end !== from) ends.set(end, (ends.get(end) ?? 0) + 1);
    };
    if (one.kind === 'file') {
      const n = fileOf(one.id);
      if (n === undefined) return [];
      from = tileOf().get(n) ?? at.regions[regionOf().get(n) ?? -1];
      for (const to of new Set([...files()[n]!.uses, ...usedBy()[n]!])) add(to, () => true);
    } else {
      const region = at.regions.find((each) => regionKey(each) === one.id);
      if (!region) return [];
      from = region;
      const inside = new Set(inRegion(region));
      for (const n of inside) for (const to of [...files()[n]!.uses, ...usedBy()[n]!]) if (!inside.has(to)) add(to, (end) => !end.part.at.startsWith(`${region.part.at}/`) && !(end.deep < region.deep && region.part.at.startsWith(`${end.part.at}/`)));
    }
    return from ? [...ends].filter(([end]) => end !== from).sort((a, b) => b[1] - a[1]).slice(0, one.kind === 'file' ? 40 : MOST_LINES).map(([end, count]) => ({ path: bend(from!, end), width: Math.min(1.2 + Math.log2(count) * 0.6, 5) })) : [];
  });

  // Going in grows from the region that was entered, and coming out settles back: the eye keeps where it is.
  const enter = (at: string, loose = false, from?: Box) => {
    if (map && level(root) === 'full') {
      map.style.transformOrigin = from ? `${from.x + from.w / 2}px ${from.y + from.h / 2}px` : 'center';
      map.animate([{ opacity: 0, transform: `scale(${from ? 0.94 : 1.04})` }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    go({ place: at, ...(loose ? { loose } : {}) });
  };
  const up = () => { const above = spot().loose ? place()! : way().at(-2); if (above) enter(above.at); };
  const openPath = (path: string) => {
    const n = fileOf(path);
    const known = n === undefined ? undefined : files()[n]!.path;
    if (known === undefined) try { path = decodeURIComponent(path); } catch { /* A name with a percent sign of its own. */ }
    // The map stays where the person is, unless the file is somewhere else.
    const here = place();
    const inside = known === undefined || !here || here.all.includes(n!);
    go({ place: inside ? spot().place : folderOf(known), ...(inside && spot().loose ? { loose: true } : {}), file: known === undefined ? path : path.replace(path.replace(/(?::\d+(?:[-:]\d+)?|#L\d.*)$/, ''), known) });
  };
  /** Closes the file or the conversation: back to what was there before it, with its search. */
  const shut = () => {
    setWide(false);
    const { spots, at } = trail();
    const from = spots.slice(0, at).findLast((one) => !one.file && !one.work);
    go(from ?? { place: spot().place, ...(spot().loose ? { loose: true } : {}) });
  };
  const plainly = () => { setOnly(undefined); setSince(undefined); setNoted(false); };
  onMount(() => {
    // The wheel goes in and out of folders, one for each turn: a trackpad's long tail must not fall through the whole project.
    let turned = 0;
    let quiet = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const now = performance.now();
      if (now < quiet) return;
      turned = Math.sign(turned) === Math.sign(e.deltaY) ? turned + e.deltaY : e.deltaY;
      if (Math.abs(turned) < 90) return;
      turned = 0;
      quiet = now + 420;
      if (e.deltaY > 0) return up();
      const rect = map?.getBoundingClientRect();
      if (!rect) return;
      const [x, y] = [e.clientX - rect.left, e.clientY - rect.top];
      const region = layout()?.regions.find((one) => one.deep === 1 && x >= one.x && x <= one.x + one.w && y >= one.y && y <= one.y + one.h);
      if (region) enter(region.part.at, region.loose, region);
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => stage.removeEventListener('wheel', wheel));
  });
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // A picture or a menu over the map closes first.
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      if (search()) return void setSearch('');
      if (wide()) return void setWide(false);
      if (spot().file || spot().work) return shut();
      if (filtered()) return plainly();
      if (spot().place || spot().loose) return up();
      return props.onClose();
    }
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); return step(e.key === 'ArrowLeft' ? -1 : 1); }
    if ((e.target as Element).closest('input, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && pictures().length > 1) { e.preventDefault(); return turn(e.key === 'ArrowLeft' ? -1 : 1); }
    if (e.key === '/') { e.preventDefault(); root.querySelector<HTMLInputElement>('.atlas-search input')?.focus(); }
  };

  const counts = createMemo(() => {
    const out: Record<Kind, number> = { code: 0, look: 0, words: 0, test: 0 };
    for (const file of files()) out[kindOf(file.path)] += 1;
    return out;
  });
  const top = () => tree()?.parts ?? [];
  /** The folder of the whole project's map a path is in. */
  const topOf = (path: string) => top().find(({ at }) => lower(path).startsWith(`${lower(at)}/`));
  const bare = createMemo(() => top().filter((part) => part.all.length >= 3 && !part.foreign && !notes().some((note) => note.files.some((file) => lower(file).startsWith(`${lower(part.at)}/`)))));
  /** What the notes say of a folder or a file: the lines that name it. */
  const said = (inside: (path: string) => boolean) => notes().flatMap((note) => {
    const named = note.files.filter(inside);
    const words = named.length ? linesOf(note).filter(({ line }) => named.some((file) => line.includes(file)) && !onlyNames(line)).map((one) => one.words).slice(0, 5) : [];
    return words.length ? [{ note, words }] : [];
  });
  const doneIn = (inside: (path: string) => boolean) => works().filter((one) => one.files.some(inside)).slice(0, 4);
  /** Links to the notes and files a document names, where Markdown has none: `[[balance]]` and `src/a.ts` in code marks. */
  const withLinks = (text: string, from: string) => {
    // What a note lists of its files is above it already, as things to press; its own text stays one press away.
    const own = notes().some(({ path }) => path === from);
    const back = '../'.repeat(from.split('/').length - 1);
    const link = (words: string, to: string) => `[${words}](${back}${encodeURI(to).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})`;
    let fenced = false;
    const lines = text.split('\n');
    const start = own ? lines.findIndex((line) => /^##\s/.test(line)) : 0;
    return lines.filter((line, n) => (start >= 0 && n >= start) || !/[/\\]/.test(line) || !onlyNames(line)).map((line) => {
      if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; return line; }
      if (fenced) return line;
      return line.replace(/ \(stale\?\)$/u, '')
        .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, to: string, as?: string) => {
          const note = atlas()?.notes.find((one) => lower(last(one.path)) === `${lower(to.trim())}.md`)?.path ?? files().find(({ path }) => lower(last(path)) === `${lower(to.trim())}.md`)?.path;
          return note ? link(as || to, note) : `**${as || to}**`;
        })
        .replace(/(?<![[`])`([^`\s]{3,200})`(?!`|\]\()/g, (all, to: string) => { const n = fileOf(to); return n === undefined || !to.includes('.') ? all : link(all, files()[n]!.path); });
    }).join('\n');
  };
  /** A file a document leads to is a step on this map, never a panel under it. */
  const inReader = (e: MouseEvent) => {
    const to = (e.target as Element).closest<HTMLAnchorElement>('a[data-file]')?.dataset.file;
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    openPath(to);
  };

  const regionKey = (one: Region) => `${one.deep} ${one.loose ? '.' : ''}${one.part.at}`;
  const point = (one: Pointed) => ({ onPointerEnter: () => setHover(one), onPointerLeave: () => setHover(undefined) });
  const Chip = (own: { one: Pointed; go: () => void; children: JSX.Element }) => <button type="button" class="atlas-chip" {...point(own.one)} onClick={own.go}>{own.children}</button>;
  const NoteChips = (own: { label: string; list: string[] }) => <Show when={own.list.length}>
    <section><h3>{own.label}</h3><div class="atlas-chips"><For each={own.list}>{(path) => <Chip one={{ kind: 'note', id: path }} go={() => openPath(path)}>{noteName(path)}</Chip>}</For></div></section>
  </Show>;
  const PartChips = (own: { label: string; list: Part[] }) => <Show when={own.list.length}>
    <section><h3>{own.label}</h3><div class="atlas-chips"><For each={own.list}>{(part) => <button type="button" class="atlas-chip" onClick={() => enter(part.at)}>{partName(part)}</button>}</For></div></section>
  </Show>;
  const Files = (own: { label: string; list: string[]; whole?: boolean }) => {
    const [rows, setRows] = createSignal(ROWS);
    return <Show when={own.list.length}>
      <section><h3>{own.label}</h3>
        <ul class="atlas-files"><For each={own.list.slice(0, rows())}>{(path) => <li>
          <button type="button" class="atlas-file" title={path} {...point({ kind: 'file', id: path })} onClick={() => openPath(path)}><span class="atlas-dot" data-kind={kindOf(path)} />{own.whole ? last(path) : fileName(path)}</button>
        </li>}</For></ul>
        <Show when={own.list.length > rows()}><button type="button" class="btn ghost" onClick={() => setRows((n) => n + MORE_ROWS)}>{t('atlas.more', { n: own.list.length - rows() })}</button></Show>
      </section>
    </Show>;
  };
  const Said = (own: { list: { note: Note; words: string[] }[]; none?: string }) => <Show when={own.list.length || own.none}>
    <section><h3>{t('atlas.said')}</h3>
      <Show when={own.list.length} fallback={<p class="atlas-quiet">{own.none}</p>}>
        <ul class="atlas-said"><For each={own.list}>{({ note, words }) => <li><Chip one={{ kind: 'note', id: note.path }} go={() => openPath(note.path)}>{noteName(note.path)}</Chip><For each={words}>{(line) => <p>{line}</p>}</For></li>}</For></ul>
      </Show>
    </section>
  </Show>;
  const Works = (own: { list: Atlas['work'] }) => <Show when={own.list.length}>
    <section><h3>{t('atlas.work')}</h3>
      <ul class="atlas-works"><For each={own.list}>{(one) => <li>
        <button type="button" {...point({ kind: 'work', id: one.id })} onClick={() => go({ place: spot().place, work: one.id })}>
          <span class="atlas-work-name">{one.title}</span><span class="atlas-when">{day(one.at)}</span>
          <Show when={one.recap}><span class="atlas-recap">{one.recap}</span></Show>
        </button>
      </li>}</For></ul>
    </section>
  </Show>;
  const Head = (own: { kind: string; name: string; path?: string }) => <header class="atlas-about">
    <p class="atlas-what">{own.kind}</p><h2>{own.name}</h2>
    <Show when={own.path && own.path !== own.name}><p class="atlas-path">{own.path}</p></Show>
  </header>;
  const Ask = (own: { text: string; label: string }) => <button type="button" class="btn primary" onClick={() => props.onAsk(own.text, version())}>{own.label}</button>;

  /** Folders of the project with no room on this map. */
  const unseen = () => { const seen = new Set((layout()?.regions ?? []).map(({ part }) => part.at)); return top().filter((part) => !seen.has(part.at)); };
  const Overview = () => <>
    <Head kind={t('atlas.whole')} name={props.name} />
    <p class="atlas-lead">{t('atlas.sum', { files: number(files().length), n: top().length })}{notes().length ? ` ${t('atlas.kept', { n: notes().length })}` : ''}</p>
    <Show when={visit() && newIn().visit}>
      <section><h3>{t('atlas.visit', { at: moment(visit()) })}</h3>
        <button type="button" class="atlas-news" aria-pressed={since() === 'visit'} onClick={() => setSince(since() === 'visit' ? undefined : 'visit')}>{t('atlas.visitNews', { n: newIn().visit })}</button>
      </section>
    </Show>
    <div class="atlas-rest"><PartChips label={t('atlas.others')} list={unseen()} /></div>
    <Works list={works().slice(0, 4)} />
    <NoteChips label={t('atlas.notes')} list={notes().map(({ path }) => path)} />
    <Show when={atlas()!.own && !notes().length}><section><h3>{t('atlas.notes')}</h3><p class="atlas-quiet">{t('atlas.own', { at: atlas()!.own! })}</p><button type="button" class="btn" onClick={() => openPath(atlas()!.own!)}>{t('atlas.ownOpen')}</button></section></Show>
    <Show when={bare().length && !atlas()!.own}>
      <section><h3>{t('atlas.bare')}</h3>
        <p class="atlas-quiet">{t('atlas.bareWhy')}</p>
        <div class="atlas-chips"><For each={bare()}>{(part) => <button type="button" class="atlas-chip" onClick={() => enter(part.at)}>{part.name}</button>}</For></div>
        <Ask label={t('atlas.write')} text={t('atlas.writeText', { parts: bare().map(({ at }) => at).join(', ') })} />
      </section>
    </Show>
    <Files label={t('atlas.loose')} list={(tree()?.own ?? []).map((n) => files()[n]!.path)} whole />
    <Show when={atlas()!.foreign.length}><section><h3>{t('atlas.foreign')}</h3><p class="atlas-quiet">{t('atlas.foreignWhy', { at: atlas()!.foreign.map(({ at }) => at).join(', ') })}</p></section></Show>
    <Show when={atlas()!.left.length}><section><h3>{t('atlas.left')}</h3><p class="atlas-quiet">{atlas()!.left.join(', ')}</p></section></Show>
    <Show when={atlas()!.cut}><p class="atlas-quiet">{t('atlas.cut')}</p></Show>
  </>;
  const PlacePanel = (own: { part: Part }) => {
    const inside = (path: string) => (spot().loose ? folderOf(path) === own.part.at : lower(path).startsWith(`${lower(own.part.at)}/`));
    const near = (of: (n: number) => number[]) => {
      const held = new Set(own.part.all);
      const found = new Map<Part, number>();
      for (const n of held) for (const to of of(n)) if (!held.has(to)) { const part = topOf(files()[to]!.path); if (part && !inside(`${part.at}/`)) found.set(part, (found.get(part) ?? 0) + 1); }
      return [...found].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([part]) => part);
    };
    return <>
      <Head kind={t('atlas.part', { n: own.part.all.length })} name={spot().loose ? t('atlas.loose') : partName(own.part)} path={own.part.at} />
      <div class="atlas-do"><Ask label={t('map.ask')} text={t('map.askText', { name: partName(own.part), at: own.part.at || '.' })} /></div>
      <Said list={said(inside)} none={own.part.foreign ? t('atlas.foreignHere') : atlas()!.own && !notes().length ? t('atlas.own', { at: atlas()!.own! }) : t('atlas.unsaid')} />
      <Works list={doneIn(inside)} />
      <PartChips label={t('atlas.uses')} list={near((n) => files()[n]!.uses)} />
      <PartChips label={t('atlas.usedBy')} list={near((n) => usedBy()[n]!)} />
      <PartChips label={t('atlas.parts')} list={own.part.parts} />
      <Files label={t('atlas.files')} list={own.part.own.map((n) => files()[n]!.path)} whole />
    </>;
  };
  const WorkPanel = (own: { work: Atlas['work'][number] }) => <>
    <Head kind={`${t('atlas.conversation')} · ${moment(own.work.at)}`} name={own.work.title} />
    <Show when={own.work.recap}><p class="atlas-lead">{own.work.recap}</p></Show>
    <div class="atlas-do"><button type="button" class="btn primary" onClick={() => props.onOpen(own.work.id)}>{t('atlas.openConversation')}</button>
      <Show when={own.work.copy && version() !== own.work.id}><button type="button" class="btn" onClick={() => see(own.work.id)}>{t('atlas.seeCopy')}</button></Show></div>
    <Show when={own.work.copy && version() !== own.work.id}><p class="atlas-quiet">{t('atlas.copyWhy')}</p></Show>
    <Files label={t('atlas.changed')} list={own.work.files} />
  </>;
  const Found = () => {
    const asked = () => search().trim() || [only() && t(`atlas.kind.${only()!}`), since() && t(since() === 'visit' ? 'atlas.sinceVisit' : since() === 'today' ? 'atlas.sinceToday' : 'atlas.sinceWeek'), noted() && t('atlas.withNotes')].filter(Boolean).join(' · ');
    const parts = () => { if (!wanted()) return []; const word = wanted(); const out: Part[] = []; const look = (part: Part) => { if (part.at && lower(part.name).includes(word)) out.push(part); part.parts.forEach(look); }; if (tree()) look(tree()!); return out.slice(0, 12); };
    const hit = () => notes().filter((note) => wanted() && (lower(note.path).includes(wanted()) || lower(note.text).includes(wanted())));
    const list = createMemo(() => [...(matches() ?? [])].sort((a, b) => Number(lower(last(files()[b]!.path)).includes(wanted())) - Number(lower(last(files()[a]!.path)).includes(wanted())) || weights()[b]! - weights()[a]!));
    return <>
      <Head kind={t(wanted() ? 'atlas.results' : 'atlas.showing')} name={asked()} />
      <Show when={parts().length || list().length || hit().length} fallback={<p class="atlas-quiet">{t('atlas.nothing')}</p>}>
        <PartChips label={t('atlas.parts')} list={parts()} />
        <NoteChips label={t('atlas.notes')} list={hit().map(({ path }) => path)} />
        <Files label={t('atlas.foundFiles', { n: list().length })} list={list().map((n) => files()[n]!.path)} />
      </Show>
    </>;
  };

  /** What surrounds the open file: folded, because the file is what was asked for. */
  const Around = (own: { path: string }) => {
    const n = () => fileOf(own.path);
    const note = () => atlas()!.notes.find((one) => one.path === own.path);
    const same = (path: string) => lower(path) === lower(n() === undefined ? own.path : files()[n()!]!.path);
    const list = (ns: number[]) => ns.map((one) => files()[one]!.path);
    const uses = () => (n() === undefined ? [] : files()[n()!]!.uses);
    const users = () => (n() === undefined ? [] : usedBy()[n()!]!);
    const near = () => (note() ? [...new Set([...note()!.links, ...notes().filter((each) => each.links.includes(own.path)).map(({ path }) => path)])].filter((path) => path !== INDEX && path !== own.path) : []);
    const speaks = () => said(same);
    const done = () => doneIn(same);
    const sum = () => [
      uses().length && t('atlas.sumUses', { n: uses().length }), users().length && t('atlas.sumUsed', { n: users().length }), speaks().length && t('atlas.sumNotes', { n: speaks().length }),
      note()?.files.length && t('atlas.sumAbout', { n: note()!.files.length }), near().length && t('atlas.sumNear', { n: near().length }), done().length && t('atlas.sumWork', { n: done().length }),
    ].filter(Boolean).join(' · ');
    return <>
      <Show when={note()?.stale}><p class="atlas-quiet atlas-flag">{t('atlas.stale')}</p></Show>
      <Show when={note()?.missing.length}><p class="atlas-quiet atlas-flag">{t('atlas.missingHere', { names: note()!.missing.join(', ') })}</p></Show>
      <Show when={sum()}><details class="atlas-around"><summary><Icon name="right" small />{sum()}</summary><div>
        <Said list={speaks()} />
        <NoteChips label={t('atlas.to')} list={near()} />
        <Files label={t('atlas.about')} list={note()?.files ?? []} />
        <Files label={t('atlas.uses')} list={list(uses())} />
        <Files label={t('atlas.usedBy')} list={list(users())} />
        <Works list={done()} />
      </div></details></Show>
    </>;
  };
  /** The pictures beside the open one, in the order of their names: looking through them is one step of the trail, not twenty. */
  const pictures = createMemo((): number[] => {
    const n = openFile();
    if (n === undefined || !PICTURE.test(files()[n]!.path)) return [];
    const at = folderOf(files()[n]!.path);
    return files().flatMap(({ path }, one) => (PICTURE.test(path) && folderOf(path) === at ? [one] : []));
  });
  const turn = (by: -1 | 1) => {
    const all = pictures();
    const next = files()[all[(all.indexOf(openFile()!) + by + all.length) % all.length]!]!.path;
    setTrail(({ spots, at }) => ({ spots: spots.map((one, n) => (n === at ? { ...one, file: next } : one)), at }));
  };
  /** Changes when the file on the disk does: what is open is read again. A note is not among the files, so it is read each time. */
  const stampOf = (path: string) => { const n = fileOf(path); return n === undefined ? `${props.stamp}` : `${files()[n]!.at} ${files()[n]!.bytes}`; };
  const Reader = (own: { path: string }) => (
    <div class="atlas-reader" ref={(el) => {
      el.addEventListener('click', inReader, true);
      // A page's whole capture is read from top to bottom: fitted to the window it would be a thread.
      el.addEventListener('load', ({ target }) => { if (target instanceof HTMLImageElement) target.classList.toggle('long', target.naturalHeight > target.naturalWidth * 2.2); }, true);
    }}>
      <FileReader conversationId={reads()} at={own.path} edited={stampOf(own.path)} session={session()} offline words={withLinks} onBack={() => step(-1)} onClose={shut} head={(path) => <>
        <div class="atlas-bar">
          <button type="button" class="iconbtn" aria-label={t('atlas.before')} title={t('atlas.before')} disabled={trail().at === 0} onClick={() => step(-1)}><Icon name="left" /></button>
          <button type="button" class="iconbtn" aria-label={t('atlas.after')} title={t('atlas.after')} disabled={trail().at >= trail().spots.length - 1} onClick={() => step(1)}><Icon name="right" /></button>
          <h2 title={path()}>{openNote() ? noteName(path()) : last(path())}</h2>
          <button type="button" class="btn" onClick={() => props.onAsk(t('map.askText', { name: last(path()), at: path() }), version())}>{t('atlas.ask')}</button>
          <button type="button" class="iconbtn" aria-label={t(wide() ? 'atlas.narrow' : 'atlas.wide')} title={t(wide() ? 'atlas.narrow' : 'atlas.wide')} aria-pressed={wide()} onClick={() => setWide(!wide())}><Icon name={wide() ? 'shrink' : 'expand'} /></button>
          <button type="button" class="iconbtn" aria-label={t('atlas.shut')} title={t('atlas.shut')} onClick={shut}><Icon name="close" /></button>
        </div>
        <Around path={own.path} />
        <Show when={pictures().length > 1}><div class="atlas-strip">
          <button type="button" class="btn ghost" onClick={() => turn(-1)}><Icon name="left" small />{t('atlas.picBefore')}</button><span>{t('atlas.picAt', { n: pictures().indexOf(openFile()!) + 1, total: pictures().length })}</span><button type="button" class="btn ghost" onClick={() => turn(1)}>{t('atlas.picAfter')}<Icon name="right" small /></button>
        </div></Show>
      </>} />
    </div>
  );
  const reading = () => !wanted() && spot().file !== undefined;
  const panel = () => {
    if (wanted()) return <Found />;
    const work = spot().work && atlas()!.work.find((each) => each.id === spot().work);
    if (work) return <WorkPanel work={work} />;
    return place()!.at || spot().loose ? <PlacePanel part={place()!} /> : filtered() ? <Found /> : <Overview />;
  };
  createEffect(on([spot, wanted], () => side?.scrollTo({ top: 0 }), { defer: true }));

  const copies = () => (atlas()?.work ?? []).filter((one) => one.copy);
  const see = (id: string) => { setVersion(id || undefined); begin(); };
  const Filter = (own: { on: boolean; set: () => void; children: JSX.Element }) => <button type="button" aria-pressed={own.on} onClick={own.set}>{own.children}</button>;
  const pointed = () => {
    const one = hover();
    const n = one?.kind === 'file' ? fileOf(one.id) : undefined;
    const at = n === undefined ? undefined : tileOf().get(n);
    return at ? { at, path: files()[n!]!.path } : undefined;
  };
  const Stamp = (own: { tile: Tile }) => {
    const path = () => files()[own.tile.file]!.path;
    const [bad, setBad] = createSignal(files()[own.tile.file]!.bytes > STAMP_BYTES);
    return <Show when={!bad()} fallback={<span class="atlas-tile-name">{last(path())}</span>}>
      <canvas width={228} height={116} ref={(el) => queueMicrotask(() => stamp(session(), path(), el, (ok) => (ok ? el.classList.add('drawn') : setBad(true))))} />
    </Show>;
  };

  return (
    <section class="atlas" ref={root} aria-labelledby="atlas-title" onKeyDown={keys}>
      <header class="atlas-head">
        <button type="button" class="iconbtn" ref={close} aria-label={t('atlas.back')} title={t('atlas.back')} onClick={props.onClose}><Icon name="left" /></button>
        <h1 id="atlas-title">{t('atlas.title')}</h1>
        <nav class="atlas-way" aria-label={t('atlas.way')}>
          <For each={way()}>{(part, n) => <>
            <Show when={n()}><Icon name="right" small /></Show>
            <button type="button" aria-current={n() === way().length - 1 && !spot().loose ? 'location' : undefined} onClick={() => enter(part.at)}>{partName(part)}</button>
          </>}</For>
          <Show when={spot().loose}><Icon name="right" small /><button type="button" aria-current="location">{t('atlas.loose')}</button></Show>
        </nav>
        <Show when={copies().length || version()}>
          <PickMenu id="atlas-version" compact label={t('atlas.version')} value={version() ?? ''} onPick={see}
            options={[['', t('atlas.versionMain'), t('atlas.versionMainLine')], ...copies().map((one): [string, string, string] => [one.id, one.title, t('atlas.versionCopyLine', { at: moment(one.at) })]),
              ...(version() && !copies().some(({ id }) => id === version()) ? [[version()!, t('atlas.versionThis'), ''] as [string, string, string]] : [])]} />
        </Show>
        <label class="atlas-search"><Icon name="search" small /><input type="search" placeholder={t('atlas.search')} aria-label={t('atlas.search')} value={search()} onInput={(e) => setSearch(e.currentTarget.value)} /></label>
      </header>
      <div class="atlas-body" classList={{ reading: reading(), wide: reading() && wide() }}>
        <div class="atlas-stage" ref={stage}>
          <Show when={layout()} fallback={<p class="atlas-wait" role="status">{read.loading || !read.latest || box().w < 40 ? t('map.loading') : t('map.failed')}<Show when={!read.loading && read.latest && !atlas()}><button type="button" class="btn" onClick={() => void refetch()}>{t('atlas.again')}</button></Show></p>}>
            {(at) => <Show when={files().length} fallback={<p class="atlas-wait">{t('atlas.empty')}</p>}>
              <div class="atlas-map" ref={map} role="group" aria-label={t('atlas.label', { name: partName(place()!) })} classList={{ none: matches()?.size === 0 }}>
                <Kept each={at().regions} key={regionKey}>{(one) => (
                  <button type="button" class="atlas-part" data-deep={one().deep} classList={{ dim: dimRegion(one()), foreign: one().part.foreign, busy: isBusy(one()), holds: holds(one()), near: hover()?.kind === 'part' && hover()!.id === regionKey(one()) }}
                    style={{ left: `${one().x}px`, top: `${one().y}px`, width: `${one().w}px`, height: `${one().h}px` }} {...point({ kind: 'part', id: regionKey(one()) })}
                    aria-label={`${one().loose ? t('atlas.loose') : one().part.name}, ${t('atlas.part', { n: inRegion(one()).length })}`} onClick={() => enter(one().part.at, one().loose, one())}>
                    <span class="atlas-part-name">{one().loose ? t('atlas.looseShort') : one().part.name}</span>
                    <Show when={notesIn(one()) && one().w > 170}><span class="atlas-part-notes" title={t('atlas.sumNotes', { n: notesIn(one()) })}><Icon name="file" small />{notesIn(one())}</span></Show>
                    <span class="atlas-part-count">{number(matches() ? inRegion(one()).filter((n) => matches()!.has(n)).length : inRegion(one()).length)}</span>
                    <Show when={one().part.foreign && one().w > 200}><span class="atlas-part-why">{t('atlas.foreignShort')}</span></Show>
                  </button>
                )}</Kept>
                <Kept each={at().tiles} key={(tile) => `${files()[tile.file]!.path} ${files()[tile.file]!.at} ${files()[tile.file]!.bytes} ${tile.picture}`}>{(tile) => {
                  const path = () => files()[tile().file]?.path ?? '';
                  return <button type="button" class="atlas-tile" tabindex={-1} data-file={tile().file} data-kind={kindOf(path())} aria-label={path()} classList={{ picture: tile().picture, tall: tile().h >= TWO_LINES, dim: !!lit() && !lit()!.has(tile().file), on: openFile() === tile().file }}
                    style={{ left: `${tile().x}px`, top: `${tile().y}px`, width: `${tile().w}px`, height: `${tile().h}px` }} {...point({ kind: 'file', id: path() })} onClick={() => openPath(path())}>
                    <Show when={tile().picture} fallback={<><span class="atlas-dot" data-kind={kindOf(path())} /><span class="atlas-tile-name">{tileName(path())}<Show when={tile().h >= TWO_LINES}><small>{bytes(files()[tile().file]?.bytes ?? 0)}{changed()[tile().file] ? ` · ${day(changed()[tile().file]!)}` : ''}</small></Show></span></>}><Stamp tile={tile()} /></Show>
                  </button>;
                }}</Kept>
                <For each={at().more}>{(more: More) => <button type="button" class="atlas-more" tabindex={-1} style={{ left: `${more.x}px`, top: `${more.y}px`, width: `${more.w}px`, height: `${more.h}px` }}
                  onClick={() => (more.at === place()!.at ? side?.querySelector<HTMLElement>('.atlas-rest button, .atlas-files button, .atlas-chips button')?.focus() : enter(more.at, more.loose, more))}><span>{t('atlas.plus', { n: number(more.count) })}</span><span class="atlas-mix" aria-hidden="true"><For each={KINDS.filter((kind) => more.kinds[kind])}>{(kind) => <i class="atlas-dot" data-kind={kind} style={{ 'flex-grow': more.kinds[kind] }} />}</For></span></button>}</For>
                <svg class="atlas-links" aria-hidden="true"><For each={lines()}>{(line) => <path d={line.path} stroke-width={line.width} />}</For></svg>
                <Show when={pointed()}>{(one) => <p class="atlas-tip" aria-hidden="true" style={{ left: `${Math.min(Math.max(one().at.x + one().at.w / 2, 110), box().w - 134)}px`, ...(one().at.y > 34 ? { top: `${one().at.y - 6}px` } : { top: `${one().at.y + one().at.h + 32}px` }) }}>{one().path.split('/').slice(-3).join('/')}</p>}</Show>
              </div>
              <div class="atlas-foot" role="group" aria-label={t('atlas.show')}>
                <For each={KINDS.filter((kind) => counts()[kind])}>{(kind) => <Filter on={only() === kind} set={() => setOnly(only() === kind ? undefined : kind)}><span class="atlas-dot" data-kind={kind} />{t(`atlas.kind.${kind}`)}</Filter>}</For>
                <span class="atlas-foot-gap" />
                <Show when={visit() && newIn().visit}><Filter on={since() === 'visit'} set={() => setSince(since() === 'visit' ? undefined : 'visit')}>{t('atlas.sinceVisit')}</Filter></Show>
                <Show when={newIn().today}><Filter on={since() === 'today'} set={() => setSince(since() === 'today' ? undefined : 'today')}>{t('atlas.sinceToday')}</Filter></Show>
                <Show when={newIn().week > newIn().today}><Filter on={since() === 'week'} set={() => setSince(since() === 'week' ? undefined : 'week')}>{t('atlas.sinceWeek')}</Filter></Show>
                <Show when={notedFiles().size}><Filter on={noted()} set={() => setNoted(!noted())}>{t('atlas.withNotes')}</Filter></Show>
              </div>
            </Show>}
          </Show>
        </div>
        <Show when={atlas() && place()}>
          <aside class="atlas-side" aria-live={reading() ? undefined : 'polite'} ref={side}><Show when={reading()} fallback={panel()}><Reader path={spot().file!} /></Show></aside>
        </Show>
      </div>
    </section>
  );
}
