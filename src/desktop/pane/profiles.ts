// The profiles the browser's views open on. A private one lives in memory; the developer one is a folder of its own and runs
// the extensions the person picked. A private one is never given out twice: what a page sends as it closes is answered after
// any clearing, and a cookie in that answer, or a connection a server knows again, would join two conversations.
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
  /** The session of `profile`, clean if no view is on it, and for a private one never used before. `capture` holds its
   * requests to this PC. */
  take(profile: PaneProfile, capture: readonly string[] | null): Promise<Held>;
  /** A view no longer uses it, and its page is gone once `gone` is. */
  leave(held: Held, gone: Promise<void>): void;
  clear(held: Held): Promise<void>;
  /** Clears the developer profile for good: its data and the extensions it loaded. */
  forgetDeveloper(folder: string): Promise<void>;
}

/** `mayGo` holds every page a main frame loads, however it started. */
export function createProfiles(dataDir: string, mayGo: (url: string) => boolean, saw: (contents: WebContents, url: string) => void, permits: Permits): Profiles {
  const held = new Map<string, Kept>();
  const developers = new Map<string, Session>();
  /** Until the last page of the developer profile is gone. */
  let leaving = Promise.resolve();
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

  function privateSession(): Session {
    // A name without `persist:` is a profile in memory only.
    const made = session.fromPartition(`faber-pane-${++slots}`);
    guardSession(made, saw, permits);
    return made;
  }

  function clean(made: Session): Promise<void> {
    trustOf(made).clear();
    return wipe(made);
  }

  return {
    async take(profile, capture) {
      const key = profile.kind === 'private' ? `private ${profile.name}` : 'developer';
      let kept = held.get(key);
      if (!kept) {
        const developer = profile.kind === 'developer';
        const made = developer ? developerSession(profile.folder) : privateSession();
        guardRequests(made, developer, capture);
        // The one on the disk is used again: cleared once its last page can send nothing more, with what was on its way.
        kept = { key, session: made, developer, trust: trustOf(made), users: 0, ready: developer ? leaving.then(() => clean(made)) : Promise.resolve() };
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
    leave(one, gone) {
      const kept = one as Kept;
      kept.users -= 1;
      if (kept.users > 0) return;
      if (held.get(kept.key) === kept) held.delete(kept.key);
      if (kept.developer) leaving = gone;
      // What it holds goes, from the disk or from memory. A developer one taken again meanwhile is cleared by that.
      void gone.then(() => (held.has(kept.key) ? undefined : clean(kept.session))).catch(() => {});
    },
    clear: (one) => clean(one.session),
    async forgetDeveloper(folder) {
      const made = developerSession(folder);
      for (const { id } of made.extensions.getAllExtensions()) made.extensions.removeExtension(id);
      await clean(made);
    },
  };
}
