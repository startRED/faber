// What crosses between the three parts of the desktop app: the screen, the main process (the window, the tray, Faber's
// browser) and the engine's process. The screen and the engine speak over a port of their own (`ScreenRequest`,
// `ScreenMessage`); the main process hands that port over and never sees what passes.
// contract-request: these shapes belong in `src/contract` once wave C fixes the limits between the processes.
import type { Halted } from '../host/tray/decide.ts';
import type { Calls } from './link.ts';

/** The screen's side of its port. `id` pairs an answer with its request. */
export type ScreenRequest = { id: number; command: string; args: Record<string, unknown> };
/** The engine's side: an answer, or an event under the name the screen listens to (`faber:event`, `faber:setup`, ...). */
export type ScreenMessage = { id: number; ok: unknown } | { id: number; err: unknown } | { event: string; payload: unknown };

/** How the engine's process is started: the first message on its parent port. */
export type EngineStart = {
  k: 'start';
  dataDir: string;
  /** An automated run (`FABER_HIDDEN=1`): no tray, no dialogs, nothing asked of the system. */
  hidden: boolean;
  /** A hidden run, or one with its own data folder: no crash record, no registration, no power request. */
  test: boolean;
  version: string;
  commit: string;
  /** The installed Faber's data folder, or null for a run that must not look at it. */
  installedDataDir: string | null;
};
/** A new screen: its port comes with this message (`ports[0]`). The port of an earlier screen is closed by then. */
export type EngineScreen = { k: 'screen' };

export type PickFilter = { name: string; extensions: string[] };
/** A dialog's answer: the path, or null for a dialog the person closed. */
export type Picked = { path: string | null };

/** The parts of `Settings` this process acts on. */
export type ShellSettings = {
  keepAwake?: boolean;
  notifications?: boolean;
  notificationSound?: boolean;
  previews?: boolean;
  extensionDevMode?: boolean;
  language?: string;
  appearance?: unknown;
  autostart?: boolean;
};

/** One item of the running list, as the tray reads it (`src/host/tray/decide.ts`). */
export type RunningBrief = {
  conversationId: string;
  turnId: string;
  title: string;
  state: string;
  permissions: string[];
  stuck: string[];
  stall: string | null;
  held: [number, string] | null;
  parked: string[];
  parkedMore: number;
};

/** What the engine asks of the desktop: the `Shell` trait of `host/src/lib.rs`, name for name. */
export type ShellCalls = Calls & {
  /** The engine is up: the screen's calls are answered from now on. */
  ready: { args: null; answer: void };
  /** The engine refuses to open over these folders, or could not start. */
  refused: { args: { why: string | null; path: string | null; detail: string }; answer: void };
  running: { args: { revision: number; items: RunningBrief[] }; answer: void };
  halted: { args: Halted; answer: void };
  settings: { args: ShellSettings; answer: void };
  autostartRegistered: { args: null; answer: boolean };
  autostartSet: { args: { on: boolean }; answer: void };
  pickFolder: { args: null; answer: Picked };
  pickFile: { args: { filter: PickFilter | null }; answer: Picked };
  pickSave: { args: { filter: PickFilter | null; name: string }; answer: Picked };
  showConversation: { args: { id: string }; answer: void };
  reveal: { args: { path: string }; answer: void };
  openLink: { args: { url: string }; answer: void };
  setTexts: { args: { texts: unknown }; answer: void };
  updateStatus: { args: null; answer: unknown };
  updateCheck: { args: null; answer: unknown };
  updateRestart: { args: null; answer: void };
  /** Held for a whole install; released by `releaseInstall` with the same number. */
  holdInstall: { args: { hold: number }; answer: void };
  releaseInstall: { args: { hold: number }; answer: void };
  draftDirty: { args: { dirty: boolean }; answer: void };
  gameInFront: { args: null; answer: boolean };
  relaunch: { args: null; answer: void };
  /** An agent's step in Faber's browser (`Browser::act`). */
  browse: { args: { conversation: string; folder: string; input: unknown }; answer: unknown };
};

export type MediaChunk = { bytes: Uint8Array; type: string; range: string | null };
export type MediaRefusal = { error: string; length: number | null };

/** What the desktop asks of the engine. */
export type EngineCalls = Calls & {
  /** Save and stop; the process ends by itself after answering. */
  shutDown: { args: null; answer: void };
  mediaRead: { args: { token: string; range: string | null }; answer: MediaChunk | MediaRefusal };
  mediaClear: { args: null; answer: void };
  attention: { args: { visible: boolean; focused: boolean }; answer: void };
  /** Whether drawn pages may reach the network now (`Engine::visual_network`). */
  visualNetwork: { args: null; answer: boolean };
  /** A command from an agent's own view of the app (`Host::dispatch_as`). */
  agentCommand: { args: { conversation: string; command: string; args: Record<string, unknown> }; answer: unknown };
};
