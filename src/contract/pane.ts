// Faber's browser is in two halves. Every rule (which pages load, who may use the pane, when it closes, where it waits, how
// an agent acts on a page) runs in the engine's process, in src/host/pane/. The desktop's main process only makes the
// views: it opens, moves, loads and asks (`PaneCalls`), and reports what they tell it (`PaneNews`).

/** `main` is the view the person sees; `behind` the agent's tab, on the same private profile; `capture` takes one picture on a disposable profile. */
export type PaneView = 'main' | 'behind' | 'capture';
/** In the screen's logical pixels. Parked is outside the window, where a view keeps drawing so its pictures stay fresh. */
export type PanePlace = 'parked' | { x: number; y: number; width: number; height: number };
export const PARKED = { x: -20_000, y: -20_000, width: 1280, height: 800 } as const;

/** What a view reports. */
export interface PaneNews {
  view: PaneView;
  /** Counts each opening of a view, so news of one already closed is told apart and dropped. */
  opening: number;
  what:
    /** A page started to load in the main frame. */
    | { kind: 'started'; url: string }
    /** It finished, at the address it ended up. */
    | { kind: 'finished'; url: string }
    /** Chromium never started the requested load. The previous page is still there. */
    | { kind: 'failed'; url: string }
    | { kind: 'checkingLeave' }
    | { kind: 'stayed'; url: string }
    | { kind: 'reopen'; url: string }
    /** The main frame moved within the same document. */
    | { kind: 'moved'; url: string }
    | { kind: 'titled' }
    /** Something nobody asked about, as one short line (a console error, a failed request, a blocked popup): the agent hears it with its next answer. */
    | { kind: 'saw'; line: string }
    /** A DevTools Protocol event of a domain the engine enabled with `paneCall`. */
    | { kind: 'devtools'; method: string; params: unknown }
    /** A key the page did not take. */
    | { kind: 'key'; key: string }
    /** Its window closed, or the process that drew the page ended by itself (`crashed`): the pane opens fresh next time. */
    | { kind: 'gone'; crashed?: true };
}

/** Which profile a view opens on. `private` lives only in memory; `developer` is on disk, for one conversation, with the person's extensions. */
export type PaneProfile = { kind: 'private'; name: string } | { kind: 'developer'; folder: string; extensions: string[] };

export interface PaneCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: 'no_restriction' | 'lax' | 'strict' | 'unspecified';
  /** Unix seconds; absent for one that lasts as long as the session. */
  expires?: number;
}

/**
 * What the main process does for the pane. It must keep: a view opens at `about:blank`, parked, and reports nothing for that
 * page. Only `http` and `https` load, and it holds every navigation of the main frame, whoever starts it, to
 * `mayNavigate` (the blocked hosts the engine last sent). A view opens no window and starts no download. Calls on one view
 * run in the order they came. After `paneClose` answers, that opening reports nothing more. Any call on a view that is not
 * open fails.
 */
export type PaneCalls = {
  paneOpen: { args: { view: PaneView; opening: number; profile: PaneProfile }; answer: void };
  /** Closes the view and everything its page holds; does nothing for one that is not open. */
  paneClose: { args: { view: PaneView }; answer: void };
  panePlace: { args: { view: PaneView; place: PanePlace; round?: number }; answer: void };
  /** Starts loading: the end comes as news. */
  paneLoad: { args: { view: PaneView; url: string }; answer: void };
  /** Waits for the capture page, its requests held to this PC and to hosts that are not blocked. */
  paneLoadCapture: { args: { url: string; blockedHosts: string[] }; answer: void };
  /** One DevTools Protocol command on the view's page. */
  paneCall: { args: { view: PaneView; method: string; params: unknown }; answer: unknown };
  /**
   * One action in the conversation's own view of the app itself, and how the view looks after it (`picture`: a JPEG in base64).
   * That view is none of `PaneView`: the first action opens it, and it closes by itself. Fails in the words the agent reads.
   */
  paneAppControl: { args: { conversation: string; input: Record<string, unknown> }; answer: { title: string; text: string; picture: string | null } };
  /** Clears every cookie, storage and cache of the view's profile. */
  paneClear: { args: { view: PaneView }; answer: void };
  paneCookies: { args: { view: PaneView; cookies: PaneCookie[] }; answer: void };
  /** The hosts no page may open, whoever starts it; sent before the first view opens and at each change. */
  paneBlockedHosts: { args: { hosts: string[] }; answer: void };
};
