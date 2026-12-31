// What the window may be and where it may go, as plain functions a test runs with no Electron.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Settings } from '../shared/model.ts';
import { AUTOSTART_FLAG } from '../host/autostart.ts';
import { type Layout, placedData } from '../lib/place.ts';
import themes from '../../assets/themes.json' with { type: 'json' };

export async function savedSettings(dataDir: string): Promise<Partial<Settings> | null> {
  const controller = new AbortController();
  const late = Promise.withResolvers<null>();
  const timer = setTimeout(() => {
    controller.abort();
    late.resolve(null);
  }, 2_000);
  try {
    const read = readFile(path.join(dataDir, 'settings.json'), { encoding: 'utf8', signal: controller.signal });
    const text = await Promise.race([read, late.promise]);
    return text === null ? null : JSON.parse(text) as Partial<Settings> | null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null;
  } finally {
    clearTimeout(timer);
  }
}

export async function startupFailed(error: unknown, stop: () => Promise<void>, refuse: (detail: string) => Promise<void>, refused: Promise<void> | null = null): Promise<void> {
  if (refused) return refused;
  try {
    await stop();
  } finally {
    await refuse(error instanceof Error ? error.message : String(error));
  }
}

export const SCREEN_SCHEME = 'faber';
export const SCREEN_ORIGIN = `${SCREEN_SCHEME}://app`;
export const MEDIA_SCHEME = 'faber-media';
export const MEDIA_ORIGIN = `${MEDIA_SCHEME}://localhost`;
export const VISUAL_SCHEME = 'faber-visual';
export const VISUAL_ORIGIN = `${VISUAL_SCHEME}://localhost`;

export async function revealed(file: string, show: (file: string) => void | Promise<void | number | null>): Promise<void> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(late.reject, 10_000);
  try {
    await Promise.race([stat(file), late.promise]);
    const code = await Promise.race([show(file), late.promise]);
    // Explorer also returns 1 when it hands the selection to the running desktop.
    if (code !== undefined && code !== 0 && code !== 1) throw new Error('error.file.show');
  } catch {
    throw new Error('error.file.show');
  } finally {
    clearTimeout(timer);
  }
}

/** Whether `address` is a page of Faber's own screen. */
export function isScreen(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === `${SCREEN_SCHEME}:` && url.host === 'app' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

const VISUAL_PAGE = /^faber-visual:\/\/localhost\/[0-9a-f]{32}\.html$/;

export function isVisualPage(address: string): boolean {
  return VISUAL_PAGE.test(address);
}

/** Where a frame of the screen may go. The screen itself stays on its own page; a frame it draws shows a visual page or
 * nothing; a frame inside that one goes nowhere. */
export function navigationAllowed(address: string, depth: 'top' | 'child' | 'nested'): boolean {
  if (depth === 'top') return isScreen(address);
  return depth === 'child' && (address === 'about:blank' || isVisualPage(address));
}

/** The first window's size in logical pixels on a work area (the screen less the taskbar) of logical pixels: 1280x800, less
 * on a smaller screen. 8 px stay free on each side for the invisible resize border. */
export function openingSize(work: { width: number; height: number }): { width: number; height: number } {
  return { width: Math.floor(Math.min(work.width - 16, 1280)), height: Math.floor(Math.min(work.height - 16, 800)) };
}

/** Whether a screen that broke `at` this moment is made again: not at its third end within a minute, since the next would break
 * as well. `ends` keeps the recent ones. */
export function remakes(ends: number[], at: number): boolean {
  ends.push(at);
  while (ends[0] !== undefined && at - ends[0] > 60_000) ends.shift();
  if (ends.length < 3) return true;
  ends.length = 0;
  return false;
}

/** The window `build` makes, tried once more after `wait`: a profile still held passes by itself. `told` hears the second
 * failure, so a click never ends in silence. */
export async function builtOrTold<W>(build: () => W, wait: () => Promise<void>, told: (error: unknown) => void): Promise<W | null> {
  try {
    return build();
  } catch {
    await wait();
  }
  try {
    return build();
  } catch (error) {
    told(error);
    return null;
  }
}

type Tokens = Record<string, Record<string, string>>;
const HEX = /^#[0-9a-f]{6}$/i;

/** Every colour of the look a person saved, for a page that has no engine to ask. Their own paint of single colours stays out. */
export function tokensOf(appearance: unknown): Record<string, string> {
  const looks: Tokens = { ...(themes.css.themes as Tokens), ...(themes.css.presets as Tokens) };
  const base = (appearance as { base?: unknown } | null | undefined)?.base;
  const chosen = typeof base === 'string' && Object.hasOwn(looks, base) ? base : themes.default;
  return { ...themes.css.base, ...looks[chosen] };
}

/** The window's colour before its first paint: the `frame` of the saved look (its ground's, else its theme's), or of the
 * default one. The full rules of a look are the engine's (`host/src/look.rs`); a look it refuses only changes this first
 * colour. */
export function frameColor(appearance: unknown): string {
  const looks: Tokens = { ...(themes.css.themes as Tokens), ...(themes.css.presets as Tokens) };
  const own = (id: unknown) => (typeof id === 'string' && Object.hasOwn(looks, id) ? { ...themes.css.base, ...looks[id] }.frame : undefined);
  const chosen = (typeof appearance === 'object' && appearance !== null ? appearance : {}) as Record<string, unknown>;
  const base = own(chosen.base);
  if (base === undefined) return own(themes.default) ?? themes.css.base.frame;
  const painted = (chosen.colors as Record<string, unknown> | null | undefined)?.frame;
  return typeof painted === 'string' && HEX.test(painted) ? painted.toLowerCase() : (own(chosen.ground) ?? base);
}

/** The hashes of the inline scripts the screen's page ships: only the fixed loader that starts its modules (vite.config.ts).
 * The page may run that loader and what it loads, never another inline script. A browser reads every line end as a line feed
 * before it takes the hash, and a file made on Windows may hold the other kind. */
export function loaderHashes(page: string): string[] {
  return [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, body]) => `'sha256-${createHash('sha256').update((body ?? '').replace(/\r\n?/g, '\n')).digest('base64')}'`,
  );
}

/** The screen's policy, the one `tauri.conf.json` gives it with this shell's own addresses. */
export function screenPolicy(page: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${loaderHashes(page).join(' ')} 'strict-dynamic'`,
    `frame-src ${VISUAL_ORIGIN}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${MEDIA_ORIGIN}`,
    "font-src 'self' data:",
    `media-src data: blob: ${MEDIA_ORIGIN}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

export const PERMISSIONS_POLICY = 'microphone=(self), camera=()';

/** The path under the screen's folder that `address` names, or null for anything that is not one. */
export function screenPath(address: string, folder: string): string | null {
  if (!isScreen(address)) return null;
  let relative: string;
  try {
    const { pathname } = new URL(address);
    relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    return null;
  }
  if (relative.includes('\0')) return null;
  const file = path.join(folder, relative);
  return file.startsWith(folder + path.sep) ? file : null;
}

/** Faber's data folder: `FABER_DATA_DIR` when set, else where the person put it (lib/place.ts), by default `Faber` under the
 * configuration folder. */
export function dataFolder(env: NodeJS.ProcessEnv, config: string): string {
  return env.FABER_DATA_DIR || placedData(config);
}

/** Chromium's own profile: the words never sent, and the layout. It lives in the folder the uninstaller's "Delete the
 * application data" clears and the README names, beside 2.0's own (`EBWebView`), never in it: a 2.0 that comes back must find
 * its own as it was. Beside a data folder that moved, it is in the same place. A run with a data folder of its own keeps it in there, and a hidden one never shares the person's. */
export function profileFolder(env: NodeJS.ProcessEnv, layout: Layout): string {
  if (env.FABER_DATA_DIR) return path.join(env.FABER_DATA_DIR, 'webview-electron');
  return env.FABER_HIDDEN === '1' && !env.FABER_PLACE_DIR ? `${layout.window}-hidden` : layout.window;
}

/** What of a start's own words an installed Faber keeps: its one flag. Chromium would obey any other switch (another proxy,
 * no certificate check, no page security), and takes `-` and `/` for one too; words that are none do nothing. */
export const keptArgs = (args: readonly string[]): string[] => args.filter((arg) => arg === AUTOSTART_FLAG || !/^[-/]/.test(arg));

/** The commit a package was built from (`commit` in its package.json, written by scripts/dist.mjs), or what a run from source says. */
export function commitOf(root: string, given: string | undefined): string {
  try {
    const { commit } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { commit?: unknown };
    if (typeof commit === 'string' && commit) return commit;
  } catch {
    // Said below.
  }
  return given || 'unknown';
}

/** What Faber answers when asked what it is, before anything starts; null for a normal start. */
export function answerTo(args: readonly string[], version: string): string | null {
  const [first] = args;
  if (first === '--version' || first === '-V') return `Faber ${version}`;
  if (first === '--help' || first === '-h') {
    return `Faber ${version}\nOpens the app. The command line is \`faber\` in the bin folder: run \`faber help\`.`;
  }
  return null;
}
