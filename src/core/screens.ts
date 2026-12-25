// The screens a page is checked on (R245): a short set of common sizes per kind of screen, and which kinds matter for a
// project, read from what its folder is (a web app, a desktop app, a phone app), so Faber's browser checks a thing at the
// sizes of where it will run and nobody has to set it.
import { access, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { asciiLower, trim } from '../lib/text.ts';

/** A kind of screen a thing runs on, by the name the agent gives it in the tool's input. */
export type Screen = 'pc' | 'mac' | 'tablet' | 'phone';
export const ALL: readonly Screen[] = ['pc', 'mac', 'tablet', 'phone'];

/** The words the agent reads and the screen matches (`ui/Site.tsx`). */
export const screenWords: Readonly<Record<Screen, string>> = { pc: 'a PC', mac: 'a MacBook', tablet: 'a tablet', phone: 'a phone' };

export function screenFromName(name: string): Screen | null {
  const wanted = asciiLower(trim(name));
  return ALL.find((s) => s === wanted) ?? null;
}

/** One screen size: the page's width and height in CSS pixels and how many device pixels each has. */
export interface Viewport {
  screen: Screen;
  width: number;
  height: number;
  scale: number;
}

/** Touch and a phone's layout rules: tablets and phones. */
export const mobile = (v: Viewport): boolean => v.screen === 'tablet' || v.screen === 'phone';

/** `390x844`, the name the agent gives it. */
export const viewportName = (v: Viewport): string => `${v.width}x${v.height}`;

/** `a phone, 390x844 at 3x`: one line the agent reads and the screen matches. */
export function viewportWords(v: Viewport): string {
  const scale = Number.isInteger(v.scale) ? `${v.scale}` : v.scale.toFixed(2).replace(/(?<!0)0+$/, '');
  return `${screenWords[v.screen]}, ${viewportName(v)} at ${scale}x`;
}

const size = (screen: Screen, width: number, height: number, scale: number): Viewport => ({ screen, width, height, scale });

/**
 * The common sizes, a few per kind of screen, the most used first: Full HD and its 125% scaling, the usual laptops, the
 * MacBook Air and Pro, an iPad Air, an iPhone and a common Android phone.
 */
export const SIZES: readonly Viewport[] = [
  size('pc', 1920, 1080, 1),
  size('pc', 1536, 864, 1.25),
  size('pc', 1366, 768, 1),
  size('pc', 1280, 720, 1),
  size('mac', 1440, 900, 2),
  size('mac', 1512, 982, 2),
  size('tablet', 820, 1180, 2),
  size('phone', 390, 844, 3),
  size('phone', 360, 800, 2),
];

/** The sizes of these kinds of screen, in the order of `SIZES`. */
export const sizesOf = (screens: readonly Screen[]): Viewport[] => SIZES.filter((v) => screens.includes(v.screen));

/** A size the agent named: one of `SIZES` by its `390x844` name, or a kind of screen for its first size. */
export function named(name: string): Viewport | null {
  const wanted = asciiLower(trim(name)).replace(/[× ]/g, 'x');
  const exact = SIZES.find((v) => viewportName(v) === wanted);
  if (exact) return exact;
  const screen = screenFromName(wanted);
  return screen === null ? null : (sizesOf([screen])[0] ?? null);
}

/** What a project is, as far as where it runs. `everywhere`: one codebase for desktop and phones. */
export type Kind = 'web' | 'desktop' | 'mobile' | 'everywhere';

export const kindWords: Readonly<Record<Kind, string>> = {
  web: 'a web app',
  desktop: 'a desktop app',
  mobile: 'a phone app',
  everywhere: 'an app for desktops and phones',
};

/**
 * The screens it runs on. A web page can open anywhere; a desktop app is a window on a PC or a Mac; a phone app also runs on
 * tablets.
 */
export const screensOf = (kind: Kind): readonly Screen[] =>
  kind === 'desktop' ? ['pc', 'mac'] : kind === 'mobile' ? ['tablet', 'phone'] : ALL;

/** The most of a manifest Faber reads to tell a project's kind. */
const MAX_MANIFEST = 512 * 1024;

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** The dependency names a small package.json lists. */
async function dependencies(path: string): Promise<string[]> {
  try {
    const found = await stat(path);
    if (!found.isFile() || found.size > MAX_MANIFEST) return [];
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return [];
    return ['dependencies', 'devDependencies'].flatMap((key) => {
      const all = (parsed as Record<string, unknown>)[key];
      return typeof all === 'object' && all !== null && !Array.isArray(all) ? Object.keys(all) : [];
    });
  } catch {
    return [];
  }
}

/**
 * What the project in `folder` is, from the files at its top (and one folder down for a package manifest, the usual `app/`,
 * `web/`, `frontend/` or `client/`): a desktop shell (Tauri, Electron, Neutralino, NW.js), a phone app (React Native, Expo,
 * Capacitor, Ionic, NativeScript, an `android` and an `ios` folder), Flutter for both, and a web app when none says
 * otherwise. Only names and small manifests are read; nothing runs.
 */
export async function kindOf(folder: string): Promise<Kind> {
  const has = (path: string): Promise<boolean> => exists(join(folder, path));
  const any = async (paths: readonly string[]): Promise<boolean> => (await Promise.all(paths.map(has))).includes(true);
  const found = await Promise.all(
    ['', 'app', 'web', 'frontend', 'client', 'ui'].map((dir) => dependencies(join(folder, dir, 'package.json'))),
  );
  const deps = found.flat();
  const dep = (name: string): boolean => deps.some((d) => d === name || (name.endsWith('/') && d.startsWith(name)));
  if (await has('pubspec.yaml')) return 'everywhere';
  const desktop =
    ['electron', '@tauri-apps/api', '@tauri-apps/cli', '@neutralinojs/lib', 'nw'].some(dep) ||
    (await any(['src-tauri/tauri.conf.json', 'tauri.conf.json', 'electron-builder.yml', 'electron-builder.json', 'neutralino.config.json']));
  const phone =
    ['react-native', 'expo', '@capacitor/core', '@ionic/', '@nativescript/core'].some(dep) ||
    (await any(['capacitor.config.ts', 'capacitor.config.json', 'ionic.config.json'])) ||
    ((await has('android')) && (await has('ios'))) ||
    (await any(['src-tauri/gen/android', 'src-tauri/gen/apple']));
  if (desktop) return phone ? 'everywhere' : 'desktop';
  return phone ? 'mobile' : 'web';
}
