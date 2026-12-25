// The look engine: it turns the person's appearance choices into CSS variables. Every colour rule lives here, so the
// screen never computes a colour. The tokens come from `themes.json` (docs/design/looks.md).
import { open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import themesFile from '../../src-tauri/src/themes.json' with { type: 'json' };
import { newEpoch } from '../lib/ids.ts';
import { byCodePoint, charCount } from '../lib/text.ts';
import { type Codec, f64, jsonMap, map, opt, req, some, str, struct, u64 } from '../shared/codec/codec.ts';
import { decode, encode, encodePretty } from '../shared/codec/json.ts';
import { appearance as appearanceCodec, effects as effectsCodec } from '../shared/codec/host.ts';
import { Fail } from '../shared/failure.ts';
import type { Appearance, Look, ThemeFile } from '../shared/host.ts';

type Obj = Record<string, unknown>;
type Vars = Record<string, string>;
type Rgb = readonly [number, number, number];
type Effects = NonNullable<Appearance['effects']>;

const themes = themesFile as unknown as Obj;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** What the accent fill and its text version must reach on `bg`. */
const ACCENT_MIN = 3.0;
const ACCENT_TEXT_MIN = 4.5;
/** Colours the theme file may set. The meaning colours (amber, Claude, Codex) are never among them. */
const SOLID_COLORS = ['frame', 'bg', 's1', 's2', 's3', 'ink', 'ink-2', 'ink-3'];
const LINE_COLORS = ['line', 'line-2', 'line-3'];
/** The meaning colours in the order that settles a tie, with the error each one gives. */
const MEANINGS = [['amber', 'error.look.nearAmber'], ['claude', 'error.look.nearClaude'], ['codex', 'error.look.nearCodex']] as const;
const DEFAULT_EFFECTS: Effects = { ambient: true, texture: true, glow: true };

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The error for a field a theme file or an appearance carries wrongly. */
const invalid = (field: string): Fail => new Fail('error.look.fileInvalid', field);

// ---- the tokens ----

const token = (pointer: string): unknown => {
  let at: unknown = themes;
  for (const step of pointer.split('/').slice(1)) at = isObject(at) && Object.hasOwn(at, step) ? at[step] : undefined;
  return at;
};
const strings = (v: unknown): Vars => Object.fromEntries(Object.entries(isObject(v) ? v : {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
const names = (pointer: string): string[] => ((token(pointer) as unknown[] | undefined) ?? []).filter((v): v is string => typeof v === 'string');
const numbers = (pointer: string): number[] => ((token(pointer) as unknown[] | undefined) ?? []).map(Number);
const choices = (pointer: string): string[] => Object.keys((token(pointer) as Obj | undefined) ?? {});

/** Every token of a theme or preset: the Sala base with the overrides of `id` on top. */
const cssOf = (id: string): Vars | undefined => {
  const over = token(`/css/themes/${id}`) ?? token(`/css/presets/${id}`);
  return over === undefined ? undefined : { ...strings(token('/css/base')), ...strings(over) };
};
const defaultBase = (): string => token('/default') as string;
/** Ids of the themes and presets, in the order the screen lists them. */
const bases = (): string[] => [...names('/user-controls/themes'), ...names('/user-controls/presets')];

export const themeExtension = (): string => token('/theme-file/extension') as string;
export const maxThemeBytes = (): number => token('/theme-file/max-bytes') as number;

// ---- colours ----

const parseHex = (s: string): Rgb | undefined =>
  /^#[0-9a-fA-F]{6}$/.test(s) ? [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)] : undefined;
const hex = (c: Rgb): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const rgbOf = (vars: Vars, key: string): Rgb => {
  const color = parseHex(vars[key] ?? '');
  if (!color) throw new Error(`${key} is not #rrggbb`);
  return color;
};
const luminance = (c: Rgb): number => {
  const [r, g, b] = c.map((channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** The WCAG contrast ratio. */
const ratio = (a: Rgb, b: Rgb): number => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.min(255, Math.max(0, Math.round(a[i]! + (b[i]! - a[i]!) * t)))) as unknown as Rgb;
/** Moves `c` toward `to` in 5% steps until it reaches `min` on every surface in `on`, stopping at `to`. */
const fix = (c: Rgb, on: readonly Rgb[], min: number, to: Rgb): Rgb => {
  for (let step = 0; step <= 20; step += 1) {
    const x = mix(c, to, step / 20);
    if (on.every((surface) => ratio(x, surface) >= min)) return x;
  }
  return to;
};
/** Pure white or pure black, whichever reads better on `bg`. */
const whiteReadsBetter = (bg: Rgb): boolean => ratio(bg, WHITE) >= ratio(bg, BLACK);
/** The HSL hue in degrees. Only for colours that have one (see `nearMeaning`). */
const hue = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
/** The error for the nearest meaning colour, if the hue is less than the allowed distance from it, the short way round. */
export const hueBlock = (h: number): Fail | undefined => {
  const block = token('/validator/accent-hue-block') as { 'within-degrees': number; near: Record<string, number> };
  let nearest: { apart: number; key: string } | undefined;
  for (const [name, key] of MEANINGS) {
    const apart = Math.abs(h - block.near[name]!);
    const d = Math.min(apart, 360 - apart);
    if (d < block['within-degrees'] && (!nearest || d < nearest.apart)) nearest = { apart: d, key };
  }
  return nearest && new Fail(nearest.key);
};
/** A colour whose channels are close together has no hue to confuse with a meaning colour. */
const nearMeaning = (c: Rgb): Fail | undefined =>
  Math.max(...c) - Math.min(...c) < (token('/validator/accent-hue-block/neutral-spread') as number) ? undefined : hueBlock(hue(c));

/** The validator for an accent: swatches, the colour picker and theme files all come through here. */
const accentFor = (candidate: Rgb, bg: Rgb): { fill: Rgb; text: Rgb; ink: Rgb } => {
  const refused = nearMeaning(candidate);
  if (refused) throw refused;
  const to = whiteReadsBetter(bg) ? WHITE : BLACK;
  const fill = fix(candidate, [bg], ACCENT_MIN, to);
  const text = fix(fill, [bg], ACCENT_TEXT_MIN, to);
  // Fixing the contrast can move the hue by a rounding step, so the result is checked once more.
  const moved = nearMeaning(fill) ?? nearMeaning(text);
  if (moved) throw moved;
  return { fill, text, ink: ratio(fill, BLACK) >= ratio(fill, WHITE) ? BLACK : WHITE };
};

// ---- the appearance ----

const FIELDS = ['base', 'ground', 'accent', 'textFont', 'headingFont', 'textSize', 'density', 'corners', 'motion', 'effects', 'colors'];

const parseEffects = (value: unknown): Effects | undefined => {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw invalid('effects');
  const unknown = Object.keys(value).sort(byCodePoint).find((k) => !Object.hasOwn(DEFAULT_EFFECTS, k));
  if (unknown !== undefined) throw invalid(`effects.${unknown}`);
  const flag = (name: keyof Effects): boolean => {
    const v = Object.hasOwn(value, name) ? value[name] : true;
    if (typeof v !== 'boolean') throw invalid(`effects.${name}`);
    return v;
  };
  return { ambient: flag('ambient'), texture: flag('texture'), glow: flag('glow') };
};
const isRgba = (s: string): boolean => {
  const inner = /^rgba?\(([^]*)\)$/.exec(s)?.[1];
  if (inner === undefined) return false;
  const parts = inner.split(',').map((p) => p.trim());
  const channel = (p: string): boolean => /^[0-9]+$/.test(p) && Number(p) <= 255;
  const alpha = (p: string): boolean => /^(\d+(\.\d*)?|\.\d+)$/.test(p) && Number(p) >= 0 && Number(p) <= 1;
  return (parts.length === 3 || parts.length === 4) && parts.slice(0, 3).every(channel) && (parts[3] === undefined || alpha(parts[3]));
};
const parseColors = (value: unknown): Vars | undefined => {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw invalid('colors');
  const colors: Vars = {};
  for (const key of Object.keys(value).sort(byCodePoint)) {
    if (MEANINGS.some(([name]) => key.startsWith(name))) continue;
    const line = LINE_COLORS.includes(key);
    if (!line && !SOLID_COLORS.includes(key)) throw invalid(`colors.${key}`);
    const v = value[key];
    const color = typeof v === 'string' ? v.replace(/[A-Z]/g, (c) => c.toLowerCase()) : undefined;
    if (color === undefined || color.includes('var(') || !(parseHex(color) || (line && isRgba(color)))) throw invalid(`colors.${key}`);
    colors[key] = color;
  }
  return Object.keys(colors).length > 0 ? colors : undefined;
};

/** Reads the saved shape, or with `header` the theme file's three extra fields as well. Every problem names the field. */
export const parseAppearance = (given: Obj, header: boolean): Appearance => {
  const unknown = Object.keys(given).sort(byCodePoint).find((k) => !FIELDS.includes(k) && !(header && ['format', 'version', 'name'].includes(k)));
  if (unknown !== undefined) throw invalid(unknown);
  const value = (field: string): unknown => (Object.hasOwn(given, field) ? given[field] : undefined);
  const text = (field: string, allowed: readonly string[]): string | undefined => {
    const v = value(field);
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !allowed.includes(v)) throw invalid(field);
    return v;
  };
  const numeric = (field: string, ok: (n: number) => boolean): number | undefined => {
    const v = value(field);
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || !ok(v)) throw invalid(field);
    return v;
  };
  const oneOf = (options: number[]) => (n: number): boolean => options.some((o) => Math.abs(o - n) < 1e-9);
  const size = token('/user-controls/text-size') as { min: number; max: number; step: number };
  const onStep = (n: number): boolean => n >= size.min && n <= size.max && Math.abs((n - size.min) / size.step - Math.round((n - size.min) / size.step)) < 1e-9;
  const base = text('base', bases());
  if (base === undefined) throw invalid('base');
  let accent: string | undefined;
  const picked = value('accent');
  if (picked !== undefined) {
    if (typeof picked !== 'string' || !parseHex(picked)) throw invalid('accent');
    accent = picked.toLowerCase();
  }
  const out: Obj = {
    base,
    ground: text('ground', names('/user-controls/grounds')),
    accent,
    textFont: text('textFont', choices('/user-controls/text-fonts')),
    headingFont: text('headingFont', choices('/user-controls/heading-fonts')),
    textSize: numeric('textSize', onStep),
    density: numeric('density', oneOf(numbers('/user-controls/density'))),
    corners: numeric('corners', oneOf(numbers('/user-controls/corners'))),
    motion: text('motion', choices('/user-controls/motion')),
    effects: parseEffects(value('effects')),
    colors: parseColors(value('colors')),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as unknown as Appearance;
};

// ---- the look ----

const inkMin = (): number => token('/validator/required-pairs/ink-min') as number;
/** The plain inks also draw on `frame` (the title bar and the sidebar), so they are held to the same minimum there. */
const failing = (look: Look): Fail | undefined => {
  const frame = rgbOf(look.vars, 'frame');
  const onFrame = names('/validator/required-pairs/plain-inks')
    .filter((ink) => ratio(rgbOf(look.vars, ink), frame) < inkMin())
    .map((ink) => `${ink} / frame`);
  const pairs = [...look.checks.filter((c) => !c.pass).map((c) => `${c.a} / ${c.b}`), ...onFrame];
  return pairs.length > 0 ? new Fail('error.look.pairFailed', pairs.join(', ')) : undefined;
};
const requiredChecks = (vars: Vars): Look['checks'] => {
  const inks = [...names('/validator/required-pairs/plain-inks'), ...names('/validator/required-pairs/meaning-inks')];
  const wanted: [string, string, number][] = [];
  for (const ink of inks) for (const surface of names('/validator/required-pairs/surfaces')) wanted.push([ink, surface, inkMin()]);
  for (const key of ['accent', 'accent-ink']) {
    const [a, b, min] = token(`/validator/required-pairs/${key}`) as [string, string, number];
    wanted.push([a, b, min]);
  }
  return wanted.map(([a, b, min]) => {
    const r = ratio(rgbOf(vars, a), rgbOf(vars, b));
    return { a, b, ratio: Math.round(r * 100) / 100, min, pass: r >= min };
  });
};
/** Whole pixels from a value like `12px`. */
const px = (value: string | undefined): number => {
  const n = Number((value ?? '').replace(/(?<!px)(px)+$/, ''));
  return Number.isNaN(n) ? 0 : n;
};

export const lookOf = (a: Appearance): Look => {
  const vars = cssOf(a.base);
  if (!vars) throw invalid('base');
  const own = { ...vars };
  const defaults = (token(`/defaults/${a.base}`) ?? {}) as Obj;
  const notices: string[] = [];
  // A ground replaces the surfaces, lines, inks and meaning colours; the base keeps everything else.
  const ground = a.ground !== undefined && a.ground !== a.base ? a.ground : undefined;
  const groundCss = ground === undefined ? undefined : cssOf(ground);
  if (groundCss) {
    for (const key of names('/validator/ground-keys')) if (groundCss[key] !== undefined) vars[key] = groundCss[key]!;
  }
  // Colours of the person. A new `bg` brings the meaning colours of a dark or a light ground and pushes the plain inks
  // until they read on every surface; anything else that fails is reported by the checks.
  const bgBefore = vars.bg;
  Object.assign(vars, a.colors ?? {});
  const bgChanged = vars.bg !== bgBefore;
  if (bgChanged) {
    const bg = rgbOf(vars, 'bg');
    const [source, to] = whiteReadsBetter(bg) ? (['sala', WHITE] as const) : (['manha', BLACK] as const);
    const meaning = cssOf(source)!;
    for (const key of names('/validator/meaning-keys')) vars[key] = meaning[key]!;
    const surfaces = names('/validator/required-pairs/surfaces').map((k) => rgbOf(vars, k));
    for (const key of names('/validator/required-pairs/plain-inks')) vars[key] = hex(fix(rgbOf(vars, key), surfaces, inkMin(), to));
  }
  // The accent is validated when the person picks one, and again when a new ground or `bg` could make the base's own unreadable.
  if (a.accent !== undefined || ground !== undefined || bgChanged) {
    const candidate = (a.accent === undefined ? undefined : parseHex(a.accent)) ?? rgbOf(vars, 'accent');
    const accent = accentFor(candidate, rgbOf(vars, 'bg'));
    if (a.accent !== undefined && hex(accent.fill) !== hex(candidate)) notices.push('look.accentAdjusted');
    vars.accent = hex(accent.fill);
    vars['accent-text'] = hex(accent.text);
    vars['accent-ink'] = hex(accent.ink);
  }
  if (a.textFont !== undefined) vars['font-ui'] = token(`/user-controls/text-fonts/${a.textFont}`) as string;
  if (a.headingFont !== undefined) Object.assign(vars, strings(token(`/user-controls/heading-fonts/${a.headingFont}`)));
  if (a.textSize !== undefined) {
    // Every interface size moves with the text size and keeps the offset its theme gave it.
    const delta = a.textSize - px(own['fs-ui']);
    for (const key of ['fs-xs', 'fs-sm', 'fs-ui', 'fs-read', 'fs-lead', 'nav-size']) vars[key] = `${px(own[key]) + delta}px`;
  }
  if (a.density !== undefined) vars.dens = String(a.density);
  if (a.corners !== undefined) {
    for (const key of ['r-xs', 'r-sm', 'r-md', 'r-lg', 'r-pill', 'r-stage']) vars[key] = `${Math.round(px(vars[key]) * a.corners)}px`;
  }
  const effects = a.effects ?? DEFAULT_EFFECTS;
  if (!effects.texture) Object.assign(vars, { grain: '0', bench: 'none' });
  if (!effects.glow) for (const key of ['focus-light', 'amber-light']) vars[key] = '0 0 0 0 transparent';
  if (!effects.ambient) for (const key of ['amb-beam', 'amb-loom', 'amb-flow', 'amb-hole']) vars[key] = 'none';
  const text = (field: string | undefined, key: string): string | undefined => field ?? (typeof defaults[key] === 'string' ? (defaults[key] as string) : undefined);
  const headingFont = text(a.headingFont, 'headingFont');
  const appearance = {
    base: a.base,
    ground: ground ?? a.base,
    accent: a.accent ?? own.accent!,
    textFont: text(a.textFont, 'textFont'),
    ...(headingFont !== undefined && { headingFont }),
    textSize: a.textSize ?? px(own['fs-ui']),
    density: a.density ?? (Number(own.dens) || 1),
    corners: a.corners ?? 1,
    motion: text(a.motion, 'motion'),
    effects,
    ...(a.colors && { colors: a.colors }),
  } as Look['appearance'];
  const scheme = whiteReadsBetter(rgbOf(vars, 'bg')) ? 'dark' : 'light';
  const sorted = Object.fromEntries(Object.entries(vars).sort(([x], [y]) => byCodePoint(x, y)));
  return { vars: sorted, scheme, motion: appearance.motion ?? 'full', effects, checks: requiredChecks(vars), notices, appearance };
};

/** A look that can be saved: the choices parse, the accent passes the validator and every required pair passes. */
export const validated = (given: Obj): { appearance: Appearance; look: Look } => {
  const appearance = parseAppearance(given, false);
  const look = lookOf(appearance);
  const failed = failing(look);
  if (failed) throw failed;
  return { appearance, look };
};
/** The appearance as the settings file keeps it: its numbers are written as the first engine's floats. */
export const appearanceMap = (appearance: Appearance): Obj => decode(jsonMap, encode(appearanceCodec, appearance));

/** The look for the preview: failing pairs are reported in the look, not as an error. */
export const preview = (given: Obj): Look => lookOf(parseAppearance(given, false));

const savedLook = (saved: Obj | undefined): Look | undefined => {
  if (!saved) return undefined;
  try {
    return validated(saved).look;
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    console.error(`faber: the saved appearance was ignored: ${e.key} ${e.detail ?? ''}`);
    return undefined;
  }
};
/** The look of the saved appearance. An absent, old or failing one gives the default look, so the app always starts. */
export const storedLook = (saved: Obj | undefined): Look => savedLook(saved) ?? lookOf({ base: defaultBase() });
/** The saved appearance as the screen should see it: an old or failing one is absent, like the look it falls back to. */
export const usableAppearance = <T extends object>(saved: T | undefined): T | undefined =>
  saved !== undefined && savedLook(saved as unknown as Obj) ? saved : undefined;

// ---- the theme file ----

const validName = (name: string): boolean => charCount(name) >= 1 && charCount(name) <= 80;

/** Reads a theme file. It holds choices, never CSS: unknown keys and a refused accent refuse the whole file. */
export const parseThemeFile = (bytes: Uint8Array): ThemeFile => {
  if (bytes.length > maxThemeBytes()) throw new Fail('error.look.fileTooBig');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw invalid('file');
  }
  if (!isObject(parsed)) throw invalid('file');
  if (parsed['format'] !== 'faber-theme') throw invalid('format');
  if (parsed['version'] !== 1) throw invalid('version');
  const name = parsed['name'];
  if (typeof name !== 'string' || !validName(name)) throw invalid('name');
  const appearance = parseAppearance(parsed, true);
  lookOf(appearance);
  return { name, ...appearance } as ThemeFile;
};

type FileOut = Appearance & { format: string; version: number; name: string };
const fileOut: Codec<FileOut> = struct<FileOut>({
  format: req(str),
  version: req(u64),
  name: req(str),
  base: req(str),
  ground: opt(str),
  accent: opt(str),
  textFont: opt(str),
  headingFont: opt(str),
  textSize: opt(f64),
  density: opt(f64),
  corners: opt(f64),
  motion: opt(str as Codec<NonNullable<Appearance['motion']>>),
  effects: opt(effectsCodec),
  colors: some(map(str) as Codec<Record<string, string>>),
});

/** The theme file for a look that can be saved, with its keys in the order the first engine wrote them. */
export const themeFileText = (given: Obj, name: string): string => {
  if (!validName(name)) throw invalid('name');
  const { appearance } = validated(given);
  return `${encodePretty(fileOut, { ...appearance, format: 'faber-theme', version: 1, name })}\n`;
};

/** Writes `target` through a sibling file, so a full disk or a crash halfway leaves the file that was there as it was. */
export const replaceTarget = async (target: string, bytes: string): Promise<void> => {
  const beside = join(dirname(target), `.faber-${newEpoch().slice(0, 12)}`);
  try {
    const file = await open(beside, 'wx');
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(beside, target);
  } catch (e) {
    await rm(beside, { force: true }).catch(() => {});
    throw e;
  }
};

/** Reads a theme file the person picked. One byte past the limit is enough to refuse it without loading all of it. */
export const importTheme = async (path: string): Promise<ThemeFile> => {
  let bytes: Uint8Array;
  try {
    const file = await open(path, 'r');
    try {
      const buffer = new Uint8Array(maxThemeBytes() + 1);
      let read = 0;
      for (let n = -1; n !== 0 && read < buffer.length; read += n) n = (await file.read(buffer, read, buffer.length - read, read)).bytesRead;
      bytes = buffer.subarray(0, read);
    } finally {
      await file.close();
    }
  } catch {
    throw new Fail('error.theme.read');
  }
  return parseThemeFile(bytes);
};
