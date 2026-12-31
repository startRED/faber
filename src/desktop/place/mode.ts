// The starts that are not the app: moving Faber to another place, finishing a move, and a place that cannot be found. No engine
// runs, and the app opens as a new process once this is over.
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { open as openFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, dialog, powerSaveBlocker } from 'electron';
import { holdsData, layoutOf, type Mode, modeOf, placeIn, type PlaceFile, placeNow, PLACE_FILE, readPlace, savePlace } from '../../lib/place.ts';
import { adoptPlace, finishMove, type Progress, runMove } from '../../host/place/move.ts';
import { homeIn } from '../../host/place/target.ts';
import { AUTOSTART_FLAG } from '../../host/autostart.ts';
import { filled } from '../edition/first.ts';
import { profileFolder } from '../rules.ts';
import { log } from '../startup.ts';
import * as testmode from '../testmode.ts';
import { openPage, type PlacePage, placeWords, savedLook, type View } from './page.ts';
import { pointWindows } from './system.ts';

export { makeHome } from '../../host/place/target.ts';
export interface Folders { config: string; local: string }

const size = (bytes: number, language: string): string => {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: unit === 'GB' ? 1 : 0 }).format(value)} ${unit}`;
};
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The folder of the program that runs. */
const program = (): string => path.dirname(process.execPath);

export function runMode(mode: Mode, folders: Folders): void {
  // One Faber at a time does this. The profile is a folder of its own: the real one is about to be copied, or is away.
  const profile = path.join(tmpdir(), 'faber-place');
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  if (!app.requestSingleInstanceLock()) return app.exit(0);
  app.setPath('sessionData', mkdtempSync(path.join(profile, 'run-')));
  app.enableSandbox();
  testmode.prepare();
  app.on('window-all-closed', () => {});
  const args = process.argv.slice(1).filter((arg) => arg !== AUTOSTART_FLAG);
  const open = (exe = process.execPath): void => {
    app.releaseSingleInstanceLock();
    app.relaunch({ execPath: exe, args });
    app.exit(0);
  };
  // Another program of this Faber takes over; it reads the same place file.
  if (mode.do === 'other') return open(mode.program);
  void app.whenReady().then(async () => {
    for (const name of await import('node:fs/promises').then(({ readdir }) => readdir(profile))) {
      if (name.startsWith('run-') && path.join(profile, name) !== app.getPath('sessionData')) rmSync(path.join(profile, name), { recursive: true, force: true });
    }
    if (mode.do === 'lost') return (await find(folders)) ? open() : app.exit(0);
    if (mode.do === 'move') await move(folders, mode.file);
    await finish(folders);
    const file = placeNow(folders.config);
    const next = file.program !== undefined && app.isPackaged ? path.join(file.program, 'faber.exe') : undefined;
    open(next !== undefined && existsSync(next) ? next : undefined);
  }).catch((error: unknown) => {
    console.error('Faber could not finish the move:', error);
    if (!testmode.hidden) dialog.showErrorBox('Faber', messageOf(error));
    app.exit(1);
  });
}

/** Until the Faber that asked for the move has ended: it hides its window first and then saves for up to a minute, and somebody may
 * open Faber meanwhile. Chromium keeps this file open, for nobody else, as long as the process lives. */
async function ended(data: string, { config, local }: Folders, stop: AbortSignal): Promise<void> {
  const lock = path.join(profileFolder(process.env, layoutOf(data, config, local)), 'lockfile');
  while (!stop.aborted) {
    const code = await openFile(lock, 'r').then((file) => file.close(), (error: NodeJS.ErrnoException) => error.code);
    if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function move(folders: Folders, file: PlaceFile): Promise<void> {
  const look = savedLook(file.data);
  const words = placeWords(look.language);
  const cancel = new AbortController();
  let last: Progress = { stage: 'counting', bytes: 0, total: 0, files: 0 };
  const view = (): View => {
    const note = words.movingNote ?? '';
    const buttons: View['buttons'] = cancel.signal.aborted ? [] : [['cancel', words.cancel ?? '']];
    if (cancel.signal.aborted) return { title: words.moving ?? '', progress: null, line: words.cancelling ?? '', note, buttons };
    const part = last.total ? Math.min(1, last.bytes / last.total) : 1;
    if (last.stage !== 'copying') return { title: words.moving ?? '', progress: last.stage === 'finishing' && part < 1 ? part : null, line: words[last.stage] ?? '', note, buttons };
    const line = filled(words.copied, { done: size(last.bytes, look.language), total: size(last.total, look.language) });
    return { title: words.moving ?? '', progress: part, line, note, buttons };
  };
  const page = await openPage(view(), look);
  const awake = powerSaveBlocker.start('prevent-app-suspension');
  let over = false;
  void (async () => {
    // Closing the window is the same as cancelling: a move nobody sees would surprise whoever opens Faber meanwhile.
    while (!over) {
      await page.pressed();
      if (!over) cancel.abort();
      page.show(view());
    }
  })();
  const beat = setInterval(() => page.show(view()), 250);
  await ended(file.data, folders, cancel.signal);
  const outcome = await runMove({ ...folders, signal: cancel.signal, show: (progress) => { last = progress; } }, program());
  over = true;
  clearInterval(beat);
  powerSaveBlocker.stop(awake);
  const now = placeNow(folders.config);
  log(now.data, 'place', outcome.stopped ? `not moved: ${outcome.stopped} ${outcome.detail ?? ''}` : `moved ${last.files} files, ${last.bytes} bytes`);
  if (outcome.stopped !== undefined && !testmode.hidden) {
    page.show({
      title: words.stoppedTitle ?? '', text: filled(words[outcome.stopped], { detail: outcome.detail ?? '' }),
      note: filled(words.stoppedNote, { folder: layoutOf(now.data, folders.config, folders.local).folder }), buttons: [['open', words.open ?? '']],
    });
    // A press on Cancel that was already heard is no answer to this.
    await page.pressed();
  }
  page.close();
}

async function finish(folders: Folders): Promise<void> {
  const file = placeNow(folders.config);
  if (!file.finish) return;
  const before = [...(file.old ?? []).flatMap((old) => (old.program === undefined ? [] : [old.program])), ...file.finish.maps.map(([from]) => from), program()];
  // A proof with folders of its own never touches what Windows knows of the installed Faber.
  const system = testmode.sandboxed ? async () => {} : (folder: string) => pointWindows(folder, before);
  if (!file.finish.rewrite) {
    await finishMove(folders, system).catch(async (error: unknown) => {
      // The place is whole without these steps: git finds a copy again by itself, and the old program hands over. Faber
      // opens again and tries, a few times.
      log(file.data, 'place', `left undone: ${messageOf(error)}`);
      const { finish, ...rest } = placeNow(folders.config);
      const tries = (finish?.tries ?? 0) + 1;
      await savePlace(folders.config, { ...rest, ...(finish && tries < 5 && { finish: { ...finish, tries } }) });
    });
    return;
  }
  const look = savedLook(file.data);
  const words = placeWords(look.language);
  const busy: View = { title: words.finishTitle ?? '', progress: null, line: words.finishing ?? '', buttons: [] };
  const page = await openPage(busy, look);
  for (;;) {
    try {
      await finishMove(folders, system);
      break;
    } catch (error) {
      log(file.data, 'place', `not finished: ${messageOf(error)}`);
      if (testmode.hidden) throw error;
      page.show({ title: words.finishTitle ?? '', text: filled(words.finishFailed, { detail: messageOf(error) }), buttons: [['again', words.again ?? ''], ['close', words.close ?? '']] });
      if ((await page.pressed()) !== 'again') return app.exit(0);
      page.show(busy);
    }
  }
  page.close();
}

/** The data folder in or under what the person picked. */
const dataIn = (picked: string): string | undefined =>
  [picked, path.join(picked, 'data'), path.join(picked, 'Faber'), path.join(picked, 'Faber', 'data')].find(holdsData);

/** Asks until Faber's folder is there or another one is chosen. False: the person closed the window. */
async function find(folders: Folders): Promise<boolean> {
  const found = readPlace(folders.config);
  const file = found.at === 'saved' ? found.file : null;
  const look = savedLook(undefined);
  const words = placeWords(look.language);
  const lost: View = {
    title: (file ? words.awayTitle : words.brokenTitle) ?? '',
    text: filled(file ? words.away : words.broken, { folder: file ? layoutOf(file.data, folders.config, folders.local).folder : path.join(folders.config, PLACE_FILE) }),
    note: (file ? words.awayNote : words.brokenNote) ?? '',
    buttons: [['again', words.again ?? ''], ['choose', words.choose ?? ''], ['close', words.close ?? '']],
  };
  const page: PlacePage = await openPage(lost, look);
  const here = (): boolean => modeOf(readPlace(folders.config), process.execPath)?.do !== 'lost';
  for (;;) {
    page.show(lost);
    // A disk often comes a moment after Windows starts: then nobody has to press anything.
    let look: NodeJS.Timeout | undefined;
    const id = await Promise.race([page.pressed(), new Promise<string>((resolve) => { look = setInterval(() => { if (here()) resolve('again'); }, 1_000); })]);
    clearInterval(look);
    if (id === 'closed' || id === 'close') return false;
    if (id === 'again' && here()) return true;
    if (id !== 'choose') continue;
    const picked = testmode.pickedFolder ?? (await dialog.showOpenDialog(page.window, { properties: ['openDirectory', 'createDirectory'] })).filePaths[0];
    if (picked === undefined) continue;
    if (await take(picked)) return true;
  }

  async function take(picked: string): Promise<boolean> {
    const data = dataIn(picked);
    if (data !== undefined) {
      // With nothing saved the old name is not known, so what the records say of it stays.
      if (file) await adoptPlace(folders, data, program());
      else await savePlace(folders.config, { version: 1, data });
      return true;
    }
    const home = await homeIn(picked, { now: [], projects: [] }).catch(() => null);
    page.show(home === null
      ? { title: words.emptyTitle ?? '', text: words.unfit ?? '', buttons: [['back', words.back ?? '']] }
      : { title: words.emptyTitle ?? '', text: filled(words.empty, { folder: home }), buttons: [['back', words.back ?? ''], ['start', words.start ?? '']] });
    if ((await page.pressed()) !== 'start' || home === null) return false;
    await savePlace(folders.config, { version: 1, data: placeIn(home).data, fresh: true, ...(file?.program !== undefined && { program: file.program }), ...(file?.old && { old: file.old }) });
    return true;
  }
}
