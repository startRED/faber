// Where Faber itself is, for Settings > General > Storage: what a move would take, asking for one, and deleting the old place. The
// move runs at the next start, before any of the app (src/desktop/place/mode.ts).
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Handler } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { type Plan, planOf, removeOld } from '../host/place/move.ts';
import { free, homeIn } from '../host/place/target.ts';
import { type Asked, defaultData, inPlace, layoutOf, localFolderOf, placeIn, placeNow, placedData, PROGRAM_LIST, roamingFolder, samePlace, savePlace } from '../lib/place.ts';
import { Fail } from '../shared/failure.ts';

type Commands = 'place_status' | 'place_pick' | 'place_plan' | 'place_move' | 'place_remove_old';
interface Place {
  handlers: { [C in Commands]: Handler<C> };
  stop(): void;
}
/** `moves`: whether a window can show a move. `working`: whether a restart would cut something. */
export function placeOf(s: Services, moves: () => boolean, working: () => boolean): Place {
  const config = process.platform === 'win32' ? roamingFolder(process.env) : undefined;
  const local = localFolderOf(process.env);
  // Only the Faber the place file speaks of: a run with a data folder of its own was told where it is.
  const own = (): string | undefined => (config !== undefined && moves() && samePlace(s.dataDir, placedData(config)) ? config : undefined);
  const here = (): string => {
    const found = own();
    if (found === undefined) throw new Fail('error.place.locked');
    return found;
  };
  const running = dirname(process.execPath);
  /** Only a program an installer put there: its list says what of it is Faber's. */
  const program = existsSync(join(running, PROGRAM_LIST)) ? running : undefined;
  let picked: string | null = null;
  let measuring: AbortController | undefined;
  let stopped = false;

  /** Where a move would go, checked again each time: the disk may have changed since it was picked. */
  const target = async (usual: boolean, along: boolean): Promise<{ asked: Asked; program: string | undefined }> => {
    const folder = here();
    let to: { data: string; program: string };
    if (usual) {
      to = { data: defaultData(folder), program: join(local, 'Faber') };
      if (samePlace(to.data, s.dataDir)) throw new Fail('error.place.here');
    } else {
      if (picked === null) throw new Fail('error.place.folder');
      to = placeIn(await home(dirname(picked)));
    }
    const goes = along && program !== undefined && !samePlace(program, to.program) ? program : undefined;
    const asked: Asked = { data: to.data, ...(goes !== undefined && { program: to.program }) };
    if (!(await free(asked.data, asked.program, { config: folder, local }))) {
      const old = placeNow(folder).old ?? [];
      throw new Fail(old.some(({ paths, program: left }) => [...paths, ...(left === undefined ? [] : [left])].some((path) => inPlace(asked.data, path) || (asked.program !== undefined && inPlace(asked.program, path)))) ? 'error.place.old' : 'error.place.taken');
    }
    return { asked, program: goes };
  };
  const home = (folder: string): Promise<string> => {
    const now = layoutOf(s.dataDir, here(), local);
    return homeIn(folder, { now: [now.folder, now.chat, running], projects: s.store.projects.now().map((project) => project.path) });
  };
  const measure = async (usual: boolean, along: boolean): Promise<Plan & { asked: Asked }> => {
    measuring?.abort();
    const mine = (measuring = new AbortController());
    const { asked, program: goes } = await target(usual, along);
    const plan = await planOf({ config: here(), local }, s.dataDir, asked, goes, mine.signal).catch((error: unknown) => {
      s.log(`the size of a move could not be read: ${error instanceof Error ? error.message : String(error)}`);
      throw new Fail('error.place.measure');
    });
    return { ...plan, asked };
  };
  return {
    stop() {
      stopped = true;
      measuring?.abort();
    },
    handlers: {
      async place_status() {
        const folder = own();
        if (folder === undefined) return { folder: s.dataDir, custom: false, movable: false, program: null, old: [], last: null };
        const file = placeNow(folder);
        return {
          folder: layoutOf(s.dataDir, folder, local).folder,
          custom: !samePlace(s.dataDir, defaultData(folder)),
          movable: true,
          program: program ?? null,
          old: (file.old ?? []).map((old) => ({ folder: old.folder, bytes: old.bytes })),
          last: file.last ? { at: file.last.at, stopped: file.last.stopped ?? null, detail: file.last.detail ?? null } : null,
        };
      },
      async place_pick() {
        here();
        const { path } = await s.shell('pickFolder', null);
        if (path === null) return null;
        picked = await home(path);
        return picked;
      },
      async place_plan({ usual, program: along }) {
        const { asked, files, bytes, free: room, enough } = await measure(usual, along);
        return { folder: layoutOf(asked.data, here(), local).folder, files, bytes, free: room, enough };
      },
      async place_move({ usual, program: along }, call) {
        if (working()) throw new Fail('error.place.working');
        const { asked } = await target(usual, along);
        call.checkRevoked();
        const { last: _last, ...file } = placeNow(here());
        await savePlace(here(), { ...file, move: asked });
        try {
          await s.shell('relaunch', null);
        } catch (error) {
          // Nobody was told of a move at some later start.
          await savePlace(here(), file);
          throw error;
        }
      },
      place_remove_old: () => removeOld({ config: here(), local }, running, () => stopped),
    },
  };
}
