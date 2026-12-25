// The profiles the browser's views open on. A private one lives in memory; the developer one is a folder of its own and runs
// the extensions the person picked. Electron never lets go of a profile it made (1 MB each, measured), so they are used again,
// and nothing of the page before may reach the next: a cookie or a connection a server knows would join two conversations.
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

/** What is known of a session beside Electron: `last` is its newest request, and no answer to one up to `old` is let in. */
interface Known { trust: Trust; last: number; old: number; tls: boolean; spent: boolean }

export interface Profiles {
  /** The session of `profile`, clean if no view is on it. `capture` holds its
   * requests to this PC. */
  take(profile: PaneProfile, capture: readonly string[] | null): Promise<Held>;
  /** A view no longer uses it, and its page is gone once `gone` is. */
  leave(held: Held, gone: Promise<void>): void;
  clear(held: Held): Promise<void>;
  /** Whether a site may ask the person for a certificate in it. Chromium gives that site the same answer, unasked, for as long
   * as the profile lives, and nothing clears it: such a private profile is not used again, and the developer one gets none. */
  mayIdentify(held: Held): boolean;
  /** Clears the developer profile for good: its data and the extensions it loaded. */
  forgetDeveloper(folder: string): Promise<void>;
}

/** `mayGo` holds every page a main frame loads, however it started. */
export function createProfiles(dataDir: string, mayGo: (url: string) => boolean, saw: (contents: WebContents, url: string) => void, permits: Permits): Profiles {
  const held = new Map<string, Kept>();
  const developers = new Map<string, Session>();
  /** Until the last page of the developer profile is gone. */
  let leaving = Promise.resolve();
  /** Private profiles no view is on, their last page gone. */
  const spare: Session[] = [];
  let slots = 0;
  const known = new WeakMap<Session, Known>();
  const of = (made: Session): Known => {
    const one = known.get(made) ?? { trust: createTrust(), last: 0, old: 0, tls: false, spent: false };
    known.set(made, one);
    return one;
  };

  function guardRequests(made: Session, developer: boolean, capture: readonly string[] | null): void {
    const mine = of(made);
    made.webRequest.onBeforeRequest(({ id, url, resourceType }, answer) => {
      mine.last = Math.max(mine.last, id);
      const own = url.startsWith(PDF) || (developer && url.startsWith('chrome-extension:'));
      const allowed = capture ? mayCapture(url, capture) : own || (mayRequest(url) && (resourceType !== 'mainFrame' || mayGo(url)));
      answer({ cancel: !allowed });
    });
    // What a page sends as it closes is answered up to 30 seconds after it went, after any clearing: its cookie stops here.
    made.webRequest.onHeadersReceived(({ id }, answer) => answer({ cancel: id <= mine.old }));
  }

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

  /** Electron keeps the profile, and runs what was loaded in it, until Faber ends: every opening loads what is on now. */
  function dropExtensions({ extensions }: Session): void {
    for (const { id } of extensions.getAllExtensions()) extensions.removeExtension(id);
  }

  function privateSession(): Session {
    const free = spare.pop();
    if (free) return free;
    // A name without `persist:` is a profile in memory only.
    const made = session.fromPartition(`faber-pane-${++slots}`);
    guardSession(made, saw, permits);
    return made;
  }

  function clean(made: Session): Promise<void> {
    const mine = of(made);
    mine.trust.clear();
    // Any change of these settings empties the TLS sessions, which nothing else does. Chromium has not had this cipher since 93.
    mine.tls = !mine.tls;
    made.setSSLConfig({ disabledCipherSuites: mine.tls ? [0x000a] : [] });
    return wipe(made);
  }

  /** No answer to a request sent until now is let in. */
  function deafen(made: Session): void {
    const mine = of(made);
    mine.old = mine.last;
  }

  /** For the next conversation: cleared again, with what came since the first time, and deaf to answers still on their way. Deaf
   * before the clearing too: it takes a while, and an answer that came meanwhile would leave its cookie behind it. */
  async function renew(made: Session): Promise<void> {
    deafen(made);
    await clean(made);
    deafen(made);
  }

  return {
    async take(profile, capture) {
      const key = profile.kind === 'private' ? `private ${profile.name}` : 'developer';
      let kept = held.get(key);
      if (!kept) {
        const developer = profile.kind === 'developer';
        const made = developer ? developerSession(profile.folder) : privateSession();
        guardRequests(made, developer, capture);
        kept = { key, session: made, developer, trust: of(made).trust, users: 0, ready: (developer ? leaving.then(() => dropExtensions(made)) : Promise.resolve()).then(() => renew(made)) };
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
      // What it holds goes now, from the disk or from memory. A developer one taken again meanwhile is cleared by that. A private
      // one that cannot be cleared is never given out again.
      void gone.then(async () => {
        if (kept.developer && held.has(kept.key)) return;
        if (kept.developer) dropExtensions(kept.session);
        deafen(kept.session);
        await clean(kept.session);
        if (!kept.developer && !of(kept.session).spent) spare.push(kept.session);
      }).catch(() => {});
    },
    clear: (one) => clean(one.session),
    mayIdentify({ session: made, developer }) {
      if (!developer) of(made).spent = true;
      return !developer;
    },
    async forgetDeveloper(folder) {
      const made = developerSession(folder);
      dropExtensions(made);
      await clean(made);
    },
  };
}
