// The profiles the browser's views open on. A private one lives in memory; a developer one is on the disk, as extensions need,
// and runs the ones the person picked. Electron never lets go of a profile it made (1 MB each, measured), so they are used
// again, and nothing of the page before may reach the next: a cookie or a connection a server knows would join two
// conversations. A site's service worker lives on after its page and goes on asking, so a profile rests until none runs in it;
// a page that opens meanwhile gets another one.
import { app, session, type Session, type WebContents } from 'electron';
import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { PaneProfile } from '../../contract/pane.ts';
import { PROFILE_DIR } from '../../host/pane/extensions.ts';
import { mayCapture, mayRequest, plainAgent } from './policy.ts';
import { createTrust, type Trust } from './trust.ts';

/** Clears browsing data and connections. Electron does not clear an extension's chrome.storage.local here. */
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
  leaveUrl?: string;
}
type Kept = Held & { key: string; users: number; ready: Promise<void> };

/** What is known of a session beside Electron: `last` is its newest request, and no answer to one up to `old` is let in. While
 * it is `resting` nothing in it asks for anything. */
interface Known { trust: Trust; last: number; old: number; tls: boolean; spent: boolean; resting: boolean; loads: Set<Promise<unknown>> }

/** How long a profile waits for its last worker. Past it the profile is not used again. */
const WORKERS_MS = 60_000;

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
  /** Loads the extension of a folder into a developer profile; answers the id the browser gave it. */
  loadExtension(held: Held, folder: string): Promise<string>;
  /** Clears the developer profiles for good: their data and the extensions they loaded. */
  forgetDeveloper(folder: string): Promise<void>;
}

/** `mayGo` holds every page a main frame loads, however it started. */
export function createProfiles(dataDir: string, mayGo: (url: string) => boolean, saw: (contents: WebContents, url: string) => void, permits: Permits): Profiles {
  const held = new Map<string, Kept>();
  /** Every developer profile of this run, each in a folder of its own whose name starts with `run`. */
  const developers: Session[] = [];
  const run = `${process.pid}-${Date.now().toString(36)}-`;
  /** Rested profiles no view is on. */
  const spare = { private: [] as Session[], developer: [] as Session[] };
  let slots = 0;
  const known = new WeakMap<Session, Known>();
  const of = (made: Session): Known => {
    const one = known.get(made) ?? { trust: createTrust(), last: 0, old: 0, tls: false, spent: false, resting: false, loads: new Set<Promise<unknown>>() };
    known.set(made, one);
    return one;
  };

  function guardRequests(profile: Held, capture: readonly string[] | null): void {
    const { session: made, developer } = profile;
    const mine = of(made);
    made.webRequest.onBeforeRequest(({ id, url, resourceType }, answer) => {
      mine.last = Math.max(mine.last, id);
      const own = (resourceType === 'mainFrame' && url === profile.leaveUrl) || url.startsWith(PDF) || (developer && url.startsWith('chrome-extension:'));
      const allowed = capture ? mayCapture(url, capture) : own || (mayRequest(url) && (resourceType !== 'mainFrame' || mayGo(url)));
      answer({ cancel: mine.resting || !allowed });
    });
    // What a page sends as it closes is answered up to 30 seconds after it went, after any clearing: its cookie stops here.
    made.webRequest.onHeadersReceived(({ id }, answer) => answer({ cancel: id <= mine.old }));
  }

  function ofFaber(folder: string): void {
    if (path.resolve(folder) !== path.join(path.resolve(dataDir), PROFILE_DIR)) throw new Error('that is not the developer profile');
  }

  function developerSession(folder: string): Session {
    ofFaber(folder);
    const free = spare.developer.pop();
    if (free) return free;
    if (developers.length === 0) void dropOlder(folder);
    const made = session.fromPath(path.join(folder, `${run}${developers.length + 1}`));
    guardSession(made, saw, permits);
    developers.push(made);
    return made;
  }

  /** What an earlier run left in the folder: no profile outlives the run that made it. */
  async function dropOlder(folder: string): Promise<void> {
    // Never through a link somebody put in its place.
    if (!(await lstat(folder).catch(() => null))?.isDirectory()) return;
    for (const name of await readdir(folder).catch(() => [])) {
      if (!name.startsWith(run)) await rm(path.join(folder, name), { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Electron runs what was loaded in a profile until Faber ends: every opening loads what is on now. */
  function dropExtensions({ extensions }: Session): void {
    for (const { id } of extensions.getAllExtensions()) extensions.removeExtension(id);
  }

  function privateSession(): Session {
    const free = spare.private.pop();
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
    of(made).resting = false;
  }

  /** After its last page: what it holds goes now, from the disk or from memory, and again once nothing runs in it. One that
   * cannot be cleared, or whose worker never ends, is never given out again. */
  async function rest({ session: made, developer }: Kept): Promise<void> {
    const mine = of(made);
    mine.resting = true;
    deafen(made);
    if (developer) {
      dropExtensions(made);
      // One still loading comes in after that.
      await Promise.allSettled(mine.loads);
      dropExtensions(made);
    }
    await clean(made);
    for (const until = performance.now() + WORKERS_MS; Object.keys(made.serviceWorkers.getAllRunning()).length > 0; await wait(100)) {
      if (performance.now() > until) return;
    }
    await clean(made);
    if (!mine.spent) (developer ? spare.developer : spare.private).push(made);
  }

  return {
    async take(profile, capture) {
      const key = profile.kind === 'private' ? `private ${profile.name}` : 'developer';
      let kept = held.get(key);
      if (!kept) {
        const developer = profile.kind === 'developer';
        const made = developer ? developerSession(profile.folder) : privateSession();
        kept = { key, session: made, developer, trust: of(made).trust, users: 0, ready: renew(made) };
        guardRequests(kept, capture);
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
      void gone.then(() => rest(kept)).catch(() => {});
    },
    clear: (one) => clean(one.session),
    mayIdentify({ session: made, developer }) {
      if (!developer) of(made).spent = true;
      return !developer;
    },
    async loadExtension({ session: made }, folder) {
      const { loads } = of(made);
      const load = made.extensions.loadExtension(folder);
      loads.add(load);
      try {
        return (await load).id;
      } finally {
        loads.delete(load);
      }
    },
    async forgetDeveloper(folder) {
      ofFaber(folder);
      developers.forEach(dropExtensions);
      await Promise.all(developers.map(clean));
    },
  };
}
