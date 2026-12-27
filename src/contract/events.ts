// What crosses between the parts of Faber besides commands: the events the screen hears, and what the engine and the
// desktop's main process ask of each other. The screen speaks to the engine over a port of its own (`ScreenRequest`,
// `ScreenMessage`); the main process hands that port over and never sees what passes.
import type { PaneCalls, PaneNews } from './pane.ts';
import type { AppEvent, UpdateStatus } from '../shared/screen.ts';
import type { StorageMoveProgress, ShellTexts } from '../shared/host.ts';
import type { RunningList, Settings, Vendor } from '../shared/model.ts';

// ---- The screen ----

/** Every event name the screen listens to, with what it carries. */
export interface ScreenEvents {
  /** The engine's own events, and how a tool move at start goes. */
  'faber:event': AppEvent | { type: 'storageMove'; progress: StorageMoveProgress };
  'faber:show-conversation': string;
  'faber:update': UpdateStatus;
  /** The page the person sees finished at this address. */
  'faber:site': string;
  'faber:site-loading': boolean;
  /** The tabs of this conversation changed. */
  'faber:site-tabs': string;
  /** The agent starts or stops working in this tab. */
  'faber:site-busy': { conversation: string; tab: string; busy: boolean };
  /** A key the page did not take and the screen may use. */
  'faber:site-key': string;
  'faber:site-errors': null;
  'faber:site-extensions': null;
}
export type ScreenEventName = keyof ScreenEvents;

/** The screen's side of its port. `id` pairs an answer with its request. */
export type ScreenRequest = { id: number; command: string; args: Record<string, unknown> };
/** The engine's side: an answer, a failure (`failureOnWire`), or an event. */
export type ScreenMessage = { id: number; ok: unknown } | { id: number; err: unknown } | { [N in ScreenEventName]: { event: N; payload: ScreenEvents[N] } }[ScreenEventName];

// ---- The desktop's main process ----

/** One call between two processes: what it takes (null for nothing) and what it answers. */
export interface CallShape {
  args: unknown;
  answer: unknown;
}

/** How the engine's process is started: the first message on its parent port. */
export interface EngineStart {
  k: 'start';
  dataDir: string;
  /** An automated run (`FABER_HIDDEN=1`): no tray, no dialogs, nothing asked of the system. */
  hidden: boolean;
  /** A hidden run, or one with its own data folder: no crash record, no registration, no power request. */
  test: boolean;
  version: string;
  commit: string;
  /** The installed Faber's data folder (`Services.installedDataDir`: read only), or null for a run that must not look at it. */
  installedDataDir: string | null;
  /** The languages the person asked the system for, first choice first; only the main process can ask for the whole list. */
  languages?: readonly string[];
  /** The process that owns Faber's windows, which no AI may operate. */
  windowsPid: number;
}
/** A new screen: its port comes with this message (`ports[0]`). The port of an earlier screen is closed by then. */
export interface EngineScreen {
  k: 'screen';
}
/**
 * One more that hears the events, on `ports[0]`, and nothing else: it never replaces the screen, and what it posts is never
 * read. It hears every conversation: the main process passes on only what its agent may see.
 */
export interface EngineWatch {
  k: 'watch';
}

/** The kind of file a dialog offers: its name and the extensions, without the dot. */
export interface PickFilter {
  name: string;
  extensions: string[];
}
/** A dialog's answer: the path, or null for a dialog the person closed. A path that is not on this PC is refused by the call. */
export interface Picked {
  path: string | null;
}

/** What the engine asks of the desktop. With no window (plain `node`), every one fails with `error.host.noWindow` or does nothing. */
export type ShellCalls = {
  /** The engine is up: the screen's calls are answered from now on. */
  ready: { args: null; answer: void };
  /** The engine refuses to open over these folders, or could not start. */
  refused: { args: { why: string | null; path: string | null; detail: string }; answer: void };
  /** What runs and what waits for the person, for the tray and for keeping the PC awake. */
  running: { args: RunningList; answer: void };
  halted: { args: { title: string; why: string; vendor: Vendor | null }; answer: void };
  /** Settings were saved: the shell applies what it keeps itself. */
  settings: { args: Settings; answer: void };
  autostartRegistered: { args: null; answer: boolean };
  autostartSet: { args: { on: boolean }; answer: void };
  pickFolder: { args: null; answer: Picked };
  pickFile: { args: { filter: PickFilter | null }; answer: Picked };
  pickSave: { args: { filter: PickFilter | null; name: string }; answer: Picked };
  showConversation: { args: { id: string }; answer: void };
  /** Shows a file or folder in the file manager, selected and never opened. */
  reveal: { args: { path: string }; answer: void };
  /** Opens a document with the program the person uses for it. The engine already checked its kind (`src/shared/opens.ts`). */
  openFile: { args: { path: string }; answer: void };
  /** Opens a web address in the person's own browser. The engine already checked that it is `http(s)`. */
  openLink: { args: { url: string }; answer: void };
  /** The words the shell shows by itself, as the screen sent them. */
  setTexts: { args: { texts: ShellTexts }; answer: void };
  updateStatus: { args: null; answer: UpdateStatus };
  updateCheck: { args: null; answer: UpdateStatus };
  updateRestart: { args: null; answer: void };
  /** Held for the whole of an install, so no update ends the process; released by `releaseInstall` with the same number. */
  holdInstall: { args: { hold: number }; answer: void };
  releaseInstall: { args: { hold: number }; answer: void };
  draftDirty: { args: { dirty: boolean }; answer: void };
  gameInFront: { args: null; answer: boolean };
  /** The proxy the system uses for this address, written as `HTTPS_PROXY` would be; null for none. Asked before each request. */
  proxyFor: { args: { url: string }; answer: string | null };
  relaunch: { args: null; answer: void };
} & PaneCalls;

/** A piece of a media file for the page protocol, or why there is none. */
export type MediaRead = { bytes: Uint8Array; type: string; range: string | null } | { error: string; length: number | null };

/** What the desktop asks of the engine. */
export type EngineCalls = {
  /** What a view of the browser pane reports, in the order it happens. */
  paneNews: { args: PaneNews; answer: void };
  /** Save and stop; the process ends by itself after answering. */
  shutDown: { args: null; answer: void };
  /**
   * Closes the engine for an install: nothing new starts until `installRelease`. False when it refuses, because work runs or
   * waits or another install is under way. `stopping`: the restart the person asked for, which cuts work that runs.
   */
  installAdmit: { args: { stopping: boolean }; answer: boolean };
  /** The install did not happen: work may start again. Nothing when none is held. */
  installRelease: { args: null; answer: void };
  /** Right before the restart the person asked for: writes down what it cuts, to go on at the next start. */
  installNoteResume: { args: null; answer: void };
  mediaRead: { args: { token: string; range: string | null }; answer: MediaRead };
  mediaClear: { args: null; answer: void };
  attention: { args: { visible: boolean; focused: boolean }; answer: void };
  /** Whether drawn pages may reach the network now. */
  visualNetwork: { args: null; answer: boolean };
  /** A command from an agent's own view of the app: dispatched as that conversation's agent. */
  agentCommand: { args: { conversation: string; command: string; args: Record<string, unknown> }; answer: unknown };
};
