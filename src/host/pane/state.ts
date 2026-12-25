// Faber's own browser pane: what each of its views is doing. The agent opens a page in it through the engine's browser tool;
// the person sees it when they open it from the reply, placed over the running column. Away from the screen it is parked
// outside the window, never hidden, so its pictures stay fresh, and it closes once nobody has used it for a while.
//
// Only http and https pages load in it, never Faber's own `*.localhost` names; it opens no new windows, downloads nothing and
// keeps no cookies or logins once it closes (a private profile per pane), so one project's agent never reads a session another
// conversation or the person left there. One page opens at a time, and never while the person is looking at the pane: it is
// theirs then, and the agent's call waits for them to go back, then hears that they used it.
//
// The rules are here, in the engine's process; the views are the main process's (src/contract/pane.ts). lifecycle.ts makes,
// loads and closes a view and hears what it reports; person.ts, signins.ts and developer.ts are what the person does;
// agent.ts and look.ts what the agent does; live_reload.ts follows edits.
import { randomBytes, randomUUID } from 'node:crypto';
import type { ScreenEventName, ScreenEvents } from '../../contract/events.ts';
import type { PanePlace, PaneProfile, PaneView } from '../../contract/pane.ts';
import type { Shell } from '../../contract/ports.ts';
import type { Clock } from '../../lib/clock.ts';
import type { Clock as ReloadClock } from '../../core/browser/live.ts';
import type { Viewport } from '../../core/screens.ts';
import type { BrowserExtension, SiteTabs } from '../../shared/model.ts';
import type { FirefoxCookie, Profile, Site } from './firefox.ts';
import { PageErrors } from './page_errors.ts';
import { BEHIND_IDLE, Boxes, IDLE, type KeepsFor } from './rules.ts';
import { Lock, Watched } from './wait.ts';

/** The settings the pane follows, read again at every use. */
export interface PaneSettings {
  readonly blockedHosts: readonly string[];
  readonly extensionDevMode: boolean;
  readonly extensionReload: boolean;
  readonly browserExtensions: readonly BrowserExtension[];
}

/** What the person, or a page opened from a card, does to a conversation's tabs. */
export type TabStep = { kind: 'new' | 'reopen' | 'clear' } | { kind: 'bring' | 'close' | 'closeOthers'; tab: string } | { kind: 'show'; url: string };

/** Faber around the pane: the conversations' tabs, kept by the engine, the screen it tells and the person's Firefox. */
export interface Home {
  readonly clock: Clock;
  readonly dataDir: string;
  /** The desktop's main process, which has the views. */
  readonly shell: Shell;
  settings(): PaneSettings;
  keepExtensions(list: BrowserExtension[]): Promise<void>;
  /** A conversation's tabs; null for one that is gone or never had a page. */
  tabs(conversation: string): Promise<SiteTabs | null>;
  /** Does `step` to a conversation's tabs and answers them with the tab it concerns. */
  tab(conversation: string, step: TabStep): Promise<{ tabs: SiteTabs; tab: string | null } | null>;
  /** A page finished in a tab: kept in the conversation. Answers whether the tabs changed. */
  seen(conversation: string, tab: string | null, url: string, title: string | null): Promise<boolean>;
  tell<N extends ScreenEventName>(name: N, payload: ScreenEvents[N]): void;
  /** Which part of the conversation's reply a live picture belongs to; null when it shows none. */
  livePicturePart(conversation: string): Promise<{ part: string | null } | null>;
  keepLivePicture(conversation: string, part: string | null, jpeg: Uint8Array): Promise<boolean>;
  /** One line in the log, never with a page's words, a cookie or an address. */
  log(line: string): void;
  readonly firefox: {
    profiles(): Promise<Profile[]>;
    sites(profile: Profile, now: number): Promise<Site[]>;
    cookies(profile: Profile, hosts: readonly string[], now: number): Promise<FirefoxCookie[]>;
  };
}

/** Sign-ins the person brought over in one conversation: its pages get them, no other conversation's do (R195, R308). Only
 * in this process: never written anywhere, gone when Faber quits. */
export interface Held {
  conversation: string;
  sites: string[];
  cookies: FirefoxCookie[];
}

type Corners = { radius: number; color: readonly [number, number, number] };

/** One view's side of the pane: the first one, which the person sees, or the agent's behind it. */
export interface Pane {
  readonly home: Home;
  readonly view: PaneView;
  /** How long it may sit unused out of sight before it closes. */
  readonly idle: number;
  /** The agent's pane behind this one; null on that pane itself. */
  readonly behind: Pane | null;
  /** On the pane behind: the first pane, whose era it is bound to (`stillBehind`). */
  front: Pane | null;
  /** Counts the views opened, of both panes and of the captures, so news of a closed one is told apart. */
  readonly openings: { last: number };
  /** The random name `act.js` gives the ring it draws where the agent acted, so it removes its own and never the page's. */
  readonly mark: string;
  /** What the agent's last read of each tab holds, shared by both panes so a tab that moves between them keeps its numbers. */
  readonly memos: Map<string, unknown>;

  /** The pages that started and the last of them that finished, so an open waits for its own page and never for a late end of
   * the one before. */
  readonly loads: Watched<{ started: number; finished: number; failed: number }>;
  /** Counts the lines the page reported, so a `watch` wakes on the next one. */
  readonly noted: Watched<number>;
  /** The person is looking at the pane: it is theirs until they go back. */
  readonly looking: Watched<boolean>;
  /** Held from a navigation to the last read of its page, so two calls never read each other's page. */
  readonly opening: Lock;
  /** Held while an action of the agent changes the page: the person takes the pane only when it is over. */
  readonly acting: Lock;
  /** Held while the page's corners change, so two placings never add the script twice. */
  readonly rounding: Lock;
  /** Only one short-lived capture view can be open. */
  readonly capturing: Lock;

  open: boolean;
  /** Which opening the view is of. */
  made: number;
  checkingLeave?: boolean;
  profile: PaneProfile | null;
  /** The address of the page, as the view last said. */
  url: string | null;
  shown: boolean;
  usedAt: number;
  /** An idle close is already waiting; one at a time, however often the pane is used. */
  idleWatch: boolean;

  /** On the first pane: counts its closes. On the pane behind, `bound` is the first pane's era and the conversation it works
   * for, so one made while the first closed never lives on beside another conversation's pages in the profile they share. */
  era: number;
  bound: { era: number; conversation: string } | null;
  /** On the pane behind: it works alone, on a private profile of its own, while the first pane may run extensions (R616). */
  alone: boolean;

  /** The conversation whose page the pane holds: another conversation's agent never acts on it or reads it. */
  owner: string | null;
  tab: string | null;
  /** The tab whose page died, until a page loads again: its agent is told, and never works on a fresh copy without knowing. */
  crashed: { conversation: string | null; tab: string | null } | null;
  keepsFor: KeepsFor;
  /** From a page Faber loads until it finishes: a title or history that comes meanwhile may still be the page before's. */
  keepWaits: boolean;
  /** The page Faber loads is another tab's than the one before: once it finishes, the history of the tab before goes, so Back
   * never steps into another tab. */
  newHistory: { previousTab: string | null } | null;
  /** A write of where the page is runs, and another was asked meanwhile. */
  keeping: boolean;
  keepAgain: number | null;

  readonly boxes: Boxes;
  /** Counts the times the person took the pane, so a call that ran meanwhile knows, even if they already went back. */
  taken: number;
  handedBack: boolean;
  /** The whole address the last answer to the owner reported, which an action only runs on. Null until the owner has read a
   * page: nothing is clicked or typed before. */
  reported: string | null;
  /** The sites the person went to while the pane was theirs, since the agent's last call. */
  visited: string[];
  /** What the page did that nobody asked about since the agent's last call. */
  seen: string[];
  /** Pages Faber loaded that have not finished: that many next finishes are not sites the person went to. A load that never
   * finishes leaves one more skipped: the list can fall short, never say more. */
  skipFinish: number;

  /** The screen size of the pane's pages, chosen by the agent or the person; null for the pane's own. */
  size: Viewport | null;
  /** The box the page was last placed over: a screen size is fitted into it. */
  placed: Exclude<PanePlace, 'parked'> | null;
  /** The page is drawn at a size of the agent's, not the pane's: the person taking the pane gets the pane's own back. */
  emulated: boolean;
  /** The size and scale the person's view was last drawn at, so placing the same box again sends nothing. */
  fitted: { size: Viewport; scale: number } | null;
  round: Corners;
  rounded: Corners | null;
  roundScript: string | null;

  readonly errors: PageErrors;
  /** When the screen last heard that the errors changed, and whether a later word is already on its way. */
  errorsToldAt: number | null;
  errorsWaiting: boolean;

  held: Held[];
  brought: boolean;
  /** The sites last listed for the person to pick from, which an import may only choose among. */
  listing: { ticket: string; profile: string; sites: Site[]; at: number } | null;

  readonly reloads: Map<string, ReloadClock<true>>;
  /** Extension developer mode: the ids the browser gave the folders it runs, the folders a save reloaded, and the mode as the
   * last saved settings had it. */
  readonly extensions: { ids: Map<string, string>; reloaded: Set<string>; mode: boolean | null };
}

export type PaneParts = Pick<Pane, 'home' | 'view' | 'idle' | 'behind' | 'openings' | 'memos'>;

export const makePane = (parts: PaneParts): Pane => ({
  ...parts,
  front: null,
  mark: randomBytes(8).toString('hex'),
  loads: new Watched({ started: 0, finished: 0, failed: 0 }),
  noted: new Watched(0),
  looking: new Watched(false),
  opening: new Lock(),
  acting: new Lock(),
  rounding: new Lock(),
  capturing: new Lock(),
  open: false,
  made: 0,
  profile: null,
  url: null,
  shown: false,
  usedAt: 0,
  idleWatch: false,
  era: 0,
  bound: null,
  alone: false,
  owner: null,
  tab: null,
  crashed: null,
  keepsFor: null,
  keepWaits: false,
  newHistory: null,
  keeping: false,
  keepAgain: null,
  boxes: new Boxes(),
  taken: 0,
  handedBack: false,
  reported: null,
  visited: [],
  seen: [],
  skipFinish: 0,
  size: null,
  placed: null,
  emulated: false,
  fitted: null,
  round: { radius: 0, color: [0, 0, 0] },
  rounded: null,
  roundScript: null,
  errors: new PageErrors(),
  errorsToldAt: null,
  errorsWaiting: false,
  held: [],
  brought: false,
  listing: null,
  reloads: new Map(),
  extensions: { ids: new Map(), reloaded: new Set(), mode: null },
});

/** The first pane, with the agent's pane behind it. */
export function createPane(home: Home): Pane {
  const shared = { home, openings: { last: 0 }, memos: new Map<string, unknown>() };
  const behind = makePane({ ...shared, view: 'behind', idle: BEHIND_IDLE, behind: null });
  const main = makePane({ ...shared, view: 'main', idle: IDLE, behind });
  behind.front = main;
  return main;
}

/** A private profile no pane has had before. */
export const newProfile = (): PaneProfile => ({ kind: 'private', name: `faber-pane-${randomUUID()}` });

/** Whether the pane holds tab `tab` of `conversation` now. */
export const holds = (pane: Pane, conversation: string, tab: string): boolean => pane.open && pane.owner === conversation && pane.tab === tab;

/** Whether the view open now is on the developer profile, where the person's extensions run. */
export const isDeveloper = (pane: Pane): boolean => pane.open && pane.profile?.kind === 'developer';
