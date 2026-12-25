// Extension developer mode (R577, R616, board F17): while the person has it on, the pane they see opens in a separate on-disk
// profile and runs the extension folders they picked. The usual pane stays in memory, its sign-ins never come here, and the
// agent's pane behind and the screen's own window never run extension code.
//
// The views' side loads a folder on `Faber.extensionLoad` (answering the id the browser gave it), drops one on
// `Faber.extensionRemove`, and clears the profile's data on `Faber.extensionForget`. A folder turned off is simply not loaded.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Fail } from '../../shared/failure.ts';
import type { SiteExtension } from '../../shared/screen.ts';
import { added, builtIn, POLL, PROFILE_DIR, readManifest, removed, Settle, stamp, toggled } from './extensions.ts';
import { textAt } from './fields.ts';
import { call, close } from './lifecycle.ts';
import { isDeveloper, type Pane } from './state.ts';

// contract-request: `missing` belongs in `SiteExtension` (src/shared/screen.ts).
export type ExtensionRow = SiteExtension & { missing: string[] };

/** The panes keep a folder under its path in lower case: Windows paths do not tell case apart. */
const keyOf = (folder: string): string => folder.toLowerCase();

/** The developer pane just opened: each kept folder that is on loads, and saves are followed. Throws, and the caller closes
 * the pane, when the mode went off meanwhile: never a developer pane nobody asked for. */
export async function startExtensions(pane: Pane): Promise<void> {
  const { made } = pane;
  pane.extensions.ids.clear();
  pane.extensions.reloaded.clear();
  for (const kept of pane.home.settings().browserExtensions) {
    // Loading takes a while: one turned off meanwhile stays off.
    if (isOn(pane, kept.folder)) await loadExtension(pane, kept.folder).catch((error: unknown) => pane.home.log(`an extension did not load: ${reason(error)}`));
  }
  if (!pane.home.settings().extensionDevMode || !isDeveloper(pane) || pane.made !== made) {
    throw new Error('extension developer mode went off, or its pane closed, while the browser opened');
  }
  followSaves(pane, made);
}

const isOn = (pane: Pane, folder: string): boolean =>
  pane.home.settings().browserExtensions.some((kept) => kept.enabled && keyOf(kept.folder) === keyOf(folder));

/** Only a key says why in the log: anything else could name the person's folders. */
const reason = (error: unknown): string => (error instanceof Fail ? error.key : 'the browser refused it');

async function loadExtension(pane: Pane, folder: string): Promise<void> {
  await readManifest(folder);
  const { made } = pane;
  const id = textAt(await call(pane, 'Faber.extensionLoad', { folder }), 'id');
  if (id === null) throw new Error('the browser gave the extension no id');
  // The manifest was read a moment ago: what counts is the id the browser gave the folder.
  if (builtIn(id)) {
    await call(pane, 'Faber.extensionRemove', { id }).catch(() => close(pane));
    throw new Fail('error.extension.builtIn');
  }
  if (pane.made !== made) return;
  pane.extensions.ids.set(keyOf(folder), id);
  // Turned off or removed while it loaded, when there was no id yet to take it out by.
  if (!isOn(pane, folder)) await dropExtension(pane, folder);
}

async function dropExtension(pane: Pane, folder: string): Promise<void> {
  const id = pane.extensions.ids.get(keyOf(folder));
  if (id === undefined || !isDeveloper(pane)) return;
  await call(pane, 'Faber.extensionRemove', { id });
  pane.extensions.ids.delete(keyOf(folder));
}

/** The panel's rows: each kept folder with its manifest's name and version (or why it does not read), whether it is on and
 * whether a save reloaded it in the pane open now. */
export const extensionRows = (pane: Pane): Promise<ExtensionRow[]> =>
  Promise.all(
    pane.home.settings().browserExtensions.map(async ({ folder, enabled }) => {
      const reloaded = pane.extensions.reloaded.has(keyOf(folder));
      try {
        return { folder, ...(await readManifest(folder)), error: null, enabled, reloaded };
      } catch (error) {
        return { folder, name: null, version: null, missing: [], error: error instanceof Fail ? error.key : 'error.extension.folder', enabled, reloaded };
      }
    }),
  );

/** "Load folder", after the person picked `folder` in the system's dialog: kept once its manifest reads, and loaded at once in
 * the developer pane if it is open. */
export async function addExtension(pane: Pane, folder: string): Promise<ExtensionRow[]> {
  await readManifest(folder);
  await pane.home.keepExtensions(added(pane.home.settings().browserExtensions, folder));
  if (isDeveloper(pane)) {
    await dropExtension(pane, folder);
    await loadExtension(pane, folder);
  }
  return extensionRows(pane);
}

/** Turns a kept folder `on` or `off`, or `remove`s it, in the list and in the developer pane open now. */
export async function setExtension(pane: Pane, folder: string, step: string): Promise<void> {
  if (!['on', 'off', 'remove'].includes(step)) throw new Fail('error.host.badArgs');
  const now = pane.home.settings().browserExtensions;
  const list = step === 'remove' ? removed(now, folder) : toggled(now, folder, step === 'on');
  if (!list) throw new Fail('error.extension.folder');
  await pane.home.keepExtensions(list);
  if (step === 'remove') pane.extensions.reloaded.delete(keyOf(folder));
  if (step !== 'on') return dropExtension(pane, folder);
  if (isDeveloper(pane) && !pane.extensions.ids.has(keyOf(folder))) await loadExtension(pane, folder);
}

/** While the developer view of opening `made` lives, looks at the loaded folders every `POLL` and reloads an extension whose
 * files were saved, once they settle. Only with "Reload the extension on save" on; only folders that are on. */
function followSaves(pane: Pane, made: number): void {
  const { clock } = pane.home;
  const settles = new Map<string, Settle>();
  const look = async (): Promise<void> => {
    if (!isDeveloper(pane) || pane.made !== made) return;
    const { extensionReload, browserExtensions } = pane.home.settings();
    const folders = extensionReload ? browserExtensions.filter((e) => e.enabled).map((e) => e.folder) : [];
    for (const known of settles.keys()) if (!folders.includes(known)) settles.delete(known);
    for (const folder of folders) {
      const settle = settles.get(folder) ?? new Settle();
      settles.set(folder, settle);
      if (settle.step(await stamp(folder), clock.steady())) await reloadExtension(pane, made, folder);
    }
    clock.after(POLL, () => void look());
  };
  clock.after(POLL, () => void look());
}

async function reloadExtension(pane: Pane, made: number, folder: string): Promise<void> {
  try {
    await dropExtension(pane, folder);
    await loadExtension(pane, folder);
    if (pane.made === made) pane.extensions.reloaded.add(keyOf(folder));
  } catch (error) {
    pane.home.log(`an extension did not reload: ${reason(error)}`);
  }
  pane.home.tell('faber:site-extensions', null);
}

/** Settings were saved: a pane opened in the other profile closes, and the next one opens in the right one. Turning the mode
 * off also deletes the profile; the list of folders stays in settings. */
export function followMode(pane: Pane): void {
  const on = pane.home.settings().extensionDevMode;
  const was = pane.extensions.mode;
  pane.extensions.mode = on;
  if (pane.open && isDeveloper(pane) !== on) close(pane);
  if (!on && was !== false) void deleteProfile(pane).catch(() => {});
}

/** Deletes the developer profile; refused while developer mode is on or its pane is open. The browser holds the folder's files
 * until Faber ends, once it opened them: then everything in the profile is cleared now, and the empty folder goes at the
 * next start (`followMode` runs with the first settings). */
export async function deleteProfile(pane: Pane): Promise<void> {
  if (pane.home.settings().extensionDevMode || isDeveloper(pane)) throw new Fail('error.extension.profileBusy');
  const folder = join(pane.home.dataDir, PROFILE_DIR);
  try {
    await rm(folder, { recursive: true, force: true });
  } catch {
    await pane.home.shell('paneCall', { view: 'main', method: 'Faber.extensionForget', params: { folder } }).catch(() => {
      throw new Fail('error.extension.profileBusy');
    });
  }
}
