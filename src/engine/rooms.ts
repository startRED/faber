// The project as a short list of rooms: its screens and its major parts, read from the project map (src/core/map.ts), each with
// the files its recent answers changed and the newest before and after picture of an answer that changed it. The room the newest
// answer changed is marked, so the screen lights it.
import { type Item, scan } from '../core/map.ts';
import { byCodePoint } from '../lib/text.ts';
import type { AnswerPage, Room } from '../shared/engine.ts';

/** Rooms one list holds at most: a short list a person reads at a glance. */
export const MOST_ROOMS = 12;
/** Screens among them at most; the rest are parts. */
export const MOST_SCREENS = 8;
/** Changed files one room lists, newest first. */
const RECENT_FILES = 5;
/** Folders that hold a project's screens, one per file. */
const SCREEN_FOLDERS = ['pages', 'routes', 'screens', 'views', 'app'];
/** Folders that only hold sources: a part is the folder below them. */
const SOURCE_FOLDERS = ['src', 'source', 'lib', 'app'];

/** What one answer changed: the person's message, the answer (none while it has not started) and the files. */
export interface Changed {
  readonly message: string;
  readonly answer?: { readonly id: string; readonly index: number };
  readonly files: readonly string[];
  /** The newest message of the conversation the person sent. */
  readonly newest: boolean;
}
export type PagesByAnswer = Readonly<Record<string, readonly AnswerPage[]>>;

const split = (file: string): { folders: string[]; stem: string } => {
  const folders = file.split('/');
  const name = folders.pop() ?? '';
  return { folders, stem: (name.split('.')[0] ?? '').replace(/^\++/, '') };
};
/** A screen file inside a folder of screens, or a Next-style `page` file. */
const routed = (file: string): boolean => {
  const { folders, stem } = split(file);
  return stem === 'page' || folders.some((dir) => dir !== 'app' && SCREEN_FOLDERS.includes(dir));
};
/** A screen's name: its file's stem, or its folder's for an `index` or `page` file. The top screen has none (home). */
export function screenName(file: string): string {
  const { folders, stem } = split(file);
  if (!['index', 'page'].includes(stem)) return stem;
  const dir = folders.at(-1);
  return dir === undefined || SCREEN_FOLDERS.includes(dir) || SOURCE_FOLDERS.includes(dir) ? '' : dir;
}
/** The part a file belongs to: its first folder, or the one below a folder of sources. A file at the top has none. */
export function partOf(file: string): string | undefined {
  const [first, next] = split(file).folders;
  return first !== undefined && next !== undefined && SOURCE_FOLDERS.includes(first) ? `${first}/${next}` : first;
}
/** The room a changed file is in: the screen it is, else the part whose folder holds it most closely. */
const homeOf = (rooms: readonly Room[], file: string): Room | undefined =>
  rooms.find((r) => r.kind === 'screen' && r.at === file) ??
  rooms.filter((r) => r.kind === 'part' && file.startsWith(`${r.at}/`)).sort((a, b) => b.at.length - a.at.length)[0];

/** The rooms of one scan, with what `changed` (newest answer first) did to them. Screens come first, then parts, each by place. */
export function rooms(items: readonly Item[], changed: readonly Changed[], pictures: PagesByAnswer): Room[] {
  const screens = items.filter((i) => i.kind === 'screen').map((i) => i.file);
  const known = screens.filter(routed);
  const place = (file: string): string => `${screenName(file) === '' ? 0 : 1}${file.toLowerCase()}`;
  const chosen = [...new Set(known.length === 0 && screens.length <= MOST_SCREENS ? screens : known)].sort((a, b) => byCodePoint(place(a), place(b))).slice(0, MOST_SCREENS);
  const room = (name: string, kind: Room['kind'], at: string): Room => ({ name, kind, at, recent: [], touched: false });
  // A part is weighed by what the map found in it; the heaviest fill the list, then go by place.
  const weight = new Map<string, number>();
  for (const { file } of items) {
    const part = chosen.includes(file) ? undefined : partOf(file);
    if (part !== undefined) weight.set(part, (weight.get(part) ?? 0) + 1);
  }
  const parts = [...weight].sort(([a, x], [b, y]) => y - x || byCodePoint(a, b)).slice(0, MOST_ROOMS - chosen.length).map(([at]) => at).sort(byCodePoint);
  const out = [...chosen.map((file) => room(screenName(file), 'screen', file)), ...parts.map((at) => room(at.split('/').at(-1) ?? at, 'part', at))];
  for (const [n, { message, answer, files, newest }] of changed.entries()) {
    const pair = answer && (Object.hasOwn(pictures, answer.id) ? pictures[answer.id] : undefined)?.find((p) => p.before !== null && p.after !== null);
    for (const file of files) {
      const home = homeOf(out, file);
      if (!home) continue;
      home.touched ||= n === 0 && newest;
      if (home.recent.length < RECENT_FILES && !home.recent.includes(file)) home.recent.push(file);
      if (!answer) continue;
      home.changedBy ??= { message, answer: answer.id, index: answer.index };
      if (pair) home.picture ??= { answer: answer.id, page: pair };
    }
  }
  return out;
}

/** The rooms of a folder. It reads and takes apart every source file: a job of src/worker/jobs.ts. */
export const roomsOf = async (folder: string, changed: readonly Changed[], pictures: PagesByAnswer): Promise<Room[]> => rooms(await scan(folder), changed, pictures);
