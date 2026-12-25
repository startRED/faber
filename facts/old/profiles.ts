// The profiles the browser's views open on. A private one lives in memory; the developer one is a folder of its own and runs
// the extensions the person picked. Electron keeps a session until the app ends, so a private profile whose last view closed
// is wiped and given to the next one the engine names: it is private to one profile at a time, and always starts clean.
import { app, session, type Session, type WebContents } from 'electron';
import path from 'node:path';
import type { PaneProfile } from '../../contract/pane.ts';
import { PROFILE_DIR } from '../../host/pane/extensions.ts';
import { mayCapture, mayRequest, plainAgent } from './policy.ts';
import { createTrust, type Trust } from './trust.ts';

/** Clears everything a profile holds, and the connections that may carry its sign-ins. */
export async function wipe(profile: Session): Promise<void> {
  const done = await Promise.allSettled([profile.clearData(), profile.clearAuthCache(), profile.clearHostResolverCache(), profile.closeAllConnections()]);
  if (done.some(({ status }) => status === 'rejected')) throw new Error('the browser profile was not cleared');
}

/** Chromium's own viewer of PDF files, an extension of it with this fixed address. */
const PDF = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';

/** What the pages of a session may do beyond the rest: asked at a request, and known at a look. */
export interface Permits {
  ask(from: WebContents, permission: string, address: string): Promise<boolean>;
  has(from: WebContents | null, permission: string, address: string): boolean;
}

/** A session whose pages get no permission, no device and no download, but copying from a button and what `permits` says. */
export function guardSession(made: Session, saw?: (contents: WebContents, url: string) => void, permits?: Permits): void {
  made.setPermissionRequestHandler((contents, permission, answer, details) => {
    if (permission === 'clipboard-sanitized-write' || !permits) return answer(permission === 'clipboard-sanitized-write');
    void permits.ask(contents, permission, details.requestingUrl).catch(() => false).then(answer);
  });
  made.setPermissionCheckHandler((contents, permission, origin) => permission === 'clipboard-sanitized-write' || permits?.has(contents, permission, origin) === true);
  made.setDevicePermissionHandler(() => false);
  made.setSpellCheckerEnabled(false);
  made.setUserAgent(plainAgent(app.userAgentFallback));
  made.on('will-download', (event, item, contents) => {
    event.preventDefault();
    saw?.(contents, item.getURL());
  });
}

export interface Held {
  readonly session: Session;
  readonly developer: boolean;
  readonly trust: Trust;
}
type Kept = Held & { key: string; users: number; ready: Promise<void> };

export interface Profiles {
  /** The session of `profile`, clean if no view is on it. `capture` holds its requests to this PC. */
  take(profile: PaneProfile, capture: readonly string[] | null): Promise<Held>;
  /** A view no longer uses it. */
  leave(held: Held): void;
  clear(held: Held): Promise<void>;
  /** Clears the developer profile for good: its data and the extensions it loaded. */
  forgetDeveloper(folder: string): Promise<void>;
}

/** `mayGo` holds every page a main frame loads, however it started. */
export function createProfiles(dataDir: string, mayGo: (url: string) => boolean, saw: (contents: WebContents, url: string) => void, permits: Permits): Profiles {
  const held = new Map<string, Kept>();
  const spare: Session[] = [];
  const developers = new Map<string, Session>();
  /** A clearing under way: a profile is not given out before it ends. */
  const clearing = new Map<Session, Promise<void>>();
  let slots = 0;
  const trusts = new WeakMap<Session, Trust>();
  const trustOf = (made: Session): Trust => {
    const trust = trusts.get(made) ?? createTrust();
    trusts.set(made, trust);
    return trust;
  };

  const guardRequests = (made: Session, developer: boolean, capture: readonly string[] | null) =>
    made.webRequest.onBeforeRequest(({ url, resourceType }, answer) => {
      const own = url.startsWith(PDF) || (developer && url.startsWith('chrome-extension:'));
      const allowed = capture ? mayCapture(url, capture) : own || (mayRequest(url) && (resourceType !== 'mainFrame' || mayGo(url)));
      answer({ cancel: !allowed });
    });

  function developerSession(folder: string): Session {
    if (path.resolve(folder) !== path.join(path.resolve(dataDir), PROFILE_DIR)) throw new Error('that is not the developer profile');
    let made = developers.get(folder);
    if (!made) {
      made = session.fromPath(folder);
      guardSession(made, saw, permits);
      developers.set(folder, made);
    }
    return made;
  }

  function clean(made: Session): Promise<void> {
    trustOf(made).clear();
    const work = wipe(made).finally(() => {
      if (clearing.get(made) === work) clearing.delete(made);
    });
    clearing.set(made, work);
    return work;
  }

  return {
    async take(profile, capture) {
      const key = profile.kind === 'private' ? `private ${profile.name}` : 'developer';
      let kept = held.get(key);
      if (!kept) {
        const developer = profile.kind === 'developer';
        let made = developer ? developerSession(profile.folder) : spare.pop();
        if (!made) {
          // A name without `persist:` is a profile in memory only.
          made = session.fromPartition(`faber-pane-${++slots}`);
          guardSession(made, saw, permits);
        }
        guardRequests(made, developer, capture);
        kept = { key, session: made, developer, trust: trustOf(made), users: 0, ready: clearing.get(made) ?? Promise.resolve() };
        held.set(key, kept);
      }
      kept.users += 1;
      try {
        await kept.ready;
      } catch (error) {
        kept.users -= 1;
        if (held.get(key) === kept) held.delete(key);
        throw error;
      }
      return kept;
    },
    leave(one) {
      const kept = one as Kept;
      kept.users -= 1;
      if (kept.users > 0) return;
      if (held.get(kept.key) === kept) held.delete(kept.key);
      const done = clean(kept.session);
      // One that could not be cleared is never used again.
      if (kept.developer) void done.catch(() => {});
      else void done.then(() => spare.push(kept.session), () => {});
    },
    clear: (one) => clean(one.session),
    async forgetDeveloper(folder) {
      const made = developerSession(folder);
      for (const { id } of made.extensions.getAllExtensions()) made.extensions.removeExtension(id);
      await clean(made);
    },
  };
}
