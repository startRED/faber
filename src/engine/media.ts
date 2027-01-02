// The media of the conversation on the screen. A grant holds a name, never a file's contents, and lasts as long as the lease
// of the view that asked for it.
import { join } from 'node:path';
import type { AllHandlers } from '../contract/handlers.ts';
import type { MediaRead } from '../contract/events.ts';
import type { Services } from '../contract/ports.ts';
import { withoutLast } from '../lib/text.ts';
import type { HeldFile, ProtectedRoot } from '../native/types.ts';
import { newId } from '../lib/ids.ts';
import { readable } from '../projects/changes/files.ts';
import { literal } from '../projects/fileview.ts';
import { nativePath } from '../projects/project/git.ts';
import { Fail } from '../shared/failure.ts';
import { checked, elsewhereChecked, onMap, shownFolder } from './library/folder.ts';
import { relocatedCredentials } from '../store/permissions.ts';
import { bounds, CHUNK, IMAGE_LIMIT, kind, type MediaChunk, MediaError, PATH_LIMIT } from './media/kind.ts';
import { fetchMedia, mode, type Net, policy, realNet } from './media/web.ts';

const GRANTS = 512;
const GONE = 'error.media.gone';
const CLOSED = 'error.media.closed';

interface Folder {
  readonly path: string;
  readonly identity: Buffer;
}
type Grant = { readonly local: string; /** The folder it is in, when that is not the conversation's. */ readonly root?: Folder } | { readonly web: URL };
interface View {
  readonly id: string;
  readonly lease: string;
  root?: Folder;
  readonly grants: Map<string, Grant>;
}

const token = (): string => newId().replaceAll('-', '');
/** A lease or a grant as the screen may write it; undefined for anything else. */
const parsed = (text: string): string | undefined => {
  const plain = text.replaceAll('-', '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(plain) ? plain : undefined;
};
const room = (view: View): void => {
  if (view.grants.size >= GRANTS) throw new MediaError('error.media.limit');
};

/** The folder held open, only when it still is the one the name says: no link was put on the way. */
async function pin(s: Services, path: string): Promise<ProtectedRoot | undefined> {
  const root = await s.native.openRoot(path).catch(() => undefined);
  if (!root) return undefined;
  const same = process.platform === 'win32' ? nativePath(root.path) === nativePath(path) : root.path === path;
  if (same) return root;
  root.close();
  return undefined;
}

/** The name inside the folder that may be shown, or undefined: nothing above it, nothing that holds a sign-in. */
export function relativeName(root: string, path: string): string | undefined {
  const text = process.platform === 'win32' ? path.replaceAll('\\', '/') : path;
  if (Buffer.byteLength(text) > PATH_LIMIT || text.startsWith('/') || text.includes(':')) return undefined;
  const file = literal(root, text, readable);
  if (!file) return undefined;
  const normal = (p: string): string => nativePath(p).replaceAll('\\', '/').replace(/[A-Z]/g, (c) => c.toLowerCase());
  const absolute = normal(join(root, file.path));
  const moved = relocatedCredentials((name) => process.env[name] ?? null).some(([place]) => {
    const closed = withoutLast(normal(place), '/');
    return absolute === closed || absolute.startsWith(`${closed}/`);
  });
  return moved ? undefined : file.path;
}

async function open(root: ProtectedRoot, path: string): Promise<{ file: HeldFile; length: number; type: string }> {
  let file: HeldFile | undefined;
  try {
    file = await root.openFile(path);
    const length = (await file.metadata()).size;
    const type = kind(path, await file.read(0, Math.min(length, 4096)));
    if (type !== undefined) return { file, length, type };
  } catch {
    // Gone, a link, a second name or unreadable: the same to the screen.
  }
  file?.close();
  throw new MediaError(GONE);
}

async function readLocal(root: ProtectedRoot, name: string, range: string | undefined): Promise<MediaChunk> {
  const path = relativeName(root.path, name);
  if (path === undefined) throw new MediaError('error.media.path');
  const { file, length, type } = await open(root, path);
  try {
    const image = type.startsWith('image/');
    let span: [number, number];
    if (range !== undefined) {
      const found = bounds(range, length);
      if (!found) throw new MediaError('error.media.range', length);
      span = found;
    } else if (image && length > IMAGE_LIMIT) throw new MediaError('error.media.limit');
    else span = [0, image ? length - 1 : Math.min(length, CHUNK) - 1];
    const [start, end] = span;
    const bytes = await file.read(start, end - start + 1).catch(() => undefined);
    if (bytes?.length !== end - start + 1) throw new MediaError(GONE);
    const contentRange = range !== undefined || end + 1 < length ? `bytes ${start}-${end}/${length}` : null;
    return { type, bytes, contentRange };
  } finally {
    file.close();
  }
}

export interface Media {
  readonly handlers: Pick<AllHandlers, 'media_enter' | 'media_leave' | 'media_release' | 'media_grant' | 'media_grant_web'>;
  /** A piece for the page protocol. */
  read(token: string, range: string | null): Promise<MediaRead>;
  close(conversation: string, removed: boolean): void;
  clear(): void;
}

export function mediaWith(s: Services, net: Net): Media {
  /** The conversation on the screen and the project map over it: one never closes the other's. */
  const views = new Map<'conversation' | 'map', View>();
  const placeOf = (id: string) => (onMap(id) === undefined ? 'conversation' : 'map');
  const held = (lease: string | undefined): View | undefined => [...views.values()].find((view) => view.lease === lease);
  const need = (id: string): View => {
    const view = views.get(placeOf(id));
    if (view?.id !== id) throw new MediaError(CLOSED);
    return view;
  };
  /** The settings and the lease as they are now, asked again at every step of a fetch. */
  const webPolicy = (lease: string, grant: string | undefined) => (url: URL): void => {
    const view = held(lease);
    if (!view || (grant !== undefined && !view.grants.has(grant))) throw new MediaError(CLOSED);
    const settings = s.store.settings.now();
    policy(settings.webSearch ?? 'live', settings.blockedHosts ?? [], url);
  };

  /** A picture, sound or film the AI saved in another folder of this PC: shown to the person, never sent anywhere. */
  const grantElsewhere = async (id: string, lease: string, name: string): Promise<string> => {
    need(id);
    if (placeOf(id) === 'map') throw new MediaError('error.media.path');
    const other = await elsewhereChecked(s, name);
    const root = other && (await pin(s, other.root));
    if (!root) throw new MediaError('error.media.path');
    try {
      const path = relativeName(root.path, other.at.path);
      if (path === undefined) throw new MediaError('error.media.path');
      const found = await open(root, path);
      found.file.close();
      if (found.type.startsWith('image/') && found.length > IMAGE_LIMIT) throw new MediaError('error.media.limit');
      const now = held(lease);
      if (!now) throw new MediaError(CLOSED);
      room(now);
      const made = token();
      now.grants.set(made, { local: path, root: { path: other.root, identity: root.identity } });
      return made;
    } finally {
      root.close();
    }
  };

  const grantLocal = async (id: string, name: string): Promise<string> => {
    const { lease, root: known } = need(id);
    let folder = known?.path;
    if (folder === undefined) {
      folder = (await shownFolder(s, id).catch(() => undefined)) ?? undefined;
      if (folder === undefined || (await checked(s, folder)) === undefined) throw new MediaError(GONE);
    }
    const root = await pin(s, folder);
    if (!root || (known && !known.identity.equals(root.identity))) {
      root?.close();
      throw new MediaError(GONE);
    }
    try {
      const path = relativeName(root.path, name);
      if (path === undefined) return await grantElsewhere(id, lease, name);
      const found = await open(root, path);
      found.file.close();
      if (found.type.startsWith('image/') && found.length > IMAGE_LIMIT) throw new MediaError('error.media.limit');
      // The disk took a while: the view may be another by now.
      const now = held(lease);
      if (!now) throw new MediaError(CLOSED);
      if (now.root && !now.root.identity.equals(root.identity)) throw new MediaError(GONE);
      now.root = { path: folder, identity: root.identity };
      room(now);
      const made = token();
      now.grants.set(made, { local: path });
      return made;
    } finally {
      root.close();
    }
  };

  const read = async (text: string, range: string | undefined): Promise<MediaChunk> => {
    const wanted = parsed(text);
    const current = wanted === undefined ? undefined : [...views.values()].find((view) => view.grants.has(wanted));
    const grant = wanted === undefined ? undefined : current?.grants.get(wanted);
    if (!current || !grant || wanted === undefined) throw new MediaError(CLOSED);
    if ('web' in grant) return fetchMedia(grant.web, range, false, webPolicy(current.lease, wanted), net);
    const still = (): boolean => !!held(current.lease)?.grants.has(wanted);
    const folder = grant.root ?? current.root;
    if (!folder) throw new MediaError(CLOSED);
    const root = await pin(s, folder.path);
    try {
      if (!root || !folder.identity.equals(root.identity)) throw new MediaError(GONE);
      const chunk = await readLocal(root, grant.local, range);
      if (!still()) throw new MediaError(CLOSED);
      return chunk;
    } catch (e) {
      throw still() ? e : new MediaError(CLOSED);
    } finally {
      root?.close();
    }
  };

  return {
    handlers: {
      media_enter({ id }) {
        const view: View = { id, lease: token(), grants: new Map() };
        views.set(placeOf(id), view);
        return view.lease;
      },
      media_leave({ lease }) {
        for (const [place, view] of views) if (view.lease === parsed(lease)) views.delete(place);
      },
      media_release({ lease, url }) {
        const grant = parsed(url.split('/').at(-1) ?? '');
        if (grant !== undefined) held(parsed(lease))?.grants.delete(grant);
      },
      media_grant: ({ id, path }) => grantLocal(id, path),
      async media_grant_web({ id, url }) {
        mode(s.store.settings.now().webSearch ?? 'live');
        const before = need(id);
        room(before);
        const { lease } = before;
        if (Buffer.byteLength(url) > PATH_LIMIT) throw new MediaError('error.media.webUnreachable');
        let address: URL;
        try {
          address = new URL(url);
        } catch {
          throw new MediaError('error.media.webHttps');
        }
        await fetchMedia(address, undefined, true, webPolicy(lease, undefined), net);
        const now = held(lease);
        if (!now) throw new MediaError(CLOSED);
        room(now);
        const made = token();
        now.grants.set(made, { web: address });
        return made;
      },
    },
    async read(text, range) {
      try {
        const chunk = await read(text, range ?? undefined);
        return { bytes: chunk.bytes, type: chunk.type, range: chunk.contentRange };
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        return { error: e.key, length: e instanceof MediaError ? (e.length ?? null) : null };
      }
    },
    close(conversation, removed) {
      // The map of its copy ends with the conversation, not when one that rests only leaves the memory.
      for (const [place, view] of views) if (view.id === conversation || (removed && onMap(view.id) === conversation)) views.delete(place);
    },
    clear() {
      views.clear();
    },
  };
}

const made = new WeakMap<Services, Media>();
/**
 * The one media route of an engine. `shell` spreads `mediaOf(s).handlers` into its own, and
 * src/host/electron.ts answers `mediaRead` and `mediaClear` with `read` and `clear`.
 */
export const mediaOf = (s: Services): Media => {
  let media = made.get(s);
  if (!media) {
    media = mediaWith(s, realNet(s.version));
    made.set(s, media);
    s.news.on('gone', ({ conversation, removed }) => media!.close(conversation, removed));
  }
  return media;
};
