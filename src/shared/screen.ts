// What only the window and its shell say to each other, and what an update brings the screen. No file holds these.
import type { EngineEvent } from './engine.ts';
import type { AgentAsk, SetupProgressEvent } from './host.ts';
import type { Message, ToolUse } from './model.ts';

/** Why a command was refused: a key of the locale files, and at times a detail or data the text needs. */
export interface Failure {
  key: string;
  detail?: string;
  data?: unknown;
}

/** What the person picked on the page in pick mode, or that it is still waiting, or that it ended. */
export type SitePick = {
  picked?: { role: string; name: string; text: string; selector: string; page: string };
  picture?: string | null;
  waiting?: boolean;
  ended?: boolean;
};

/** One extension folder of the browser's developer mode (R616): its manifest's name and version, or the error key it fails with. */
export interface SiteExtension {
  folder: string;
  name: string | null;
  version: string | null;
  error: string | null;
  enabled: boolean;
  /** A save in its folder reloaded it in the pane open now. */
  reloaded: boolean;
  /** The parts of a browser its manifest asks for that Faber's own does not have. */
  missing: string[];
}
/** What the person does to the tabs of a conversation's browser. */
export type SiteTabStep = 'new' | 'reopen' | 'bring' | 'close' | 'closeOthers';

/**
 * The shell's view of the update. The first three phases belong to the install at open: looking, downloading (with a whole
 * `percent` when the size is known, else the `mb` so far) and installing. `ready` is one kept for a restart.
 */
export interface UpdateStatus {
  phase: 'none' | 'checking' | 'downloading' | 'installing' | 'ready';
  percent?: number;
  mb?: number;
  /** The last install, when it did not happen: that version is newer than the one that runs. */
  failed?: { version: string; reason: 'space' | 'blocked' | 'open' | 'other' };
}

export type CookieProfile = { id: string; name: string; lastUsed: boolean };
export type CookieSite = { name: string; cookies: number; kind: 'money' | 'email' | 'signin' | null };

/** A step of a streaming reply that has not changed since the screen last heard it: only its id. */
export interface SameTool {
  id: string;
  same: true;
}
/**
 * A reply as an update brings it (feed): while it streams, its first `toolsFrom` steps are as the screen holds them, and
 * after them a step that did not change is a `SameTool`; with `textFrom` (`thinkingFrom`) its text (thinking) is only what
 * was added after that many UTF-16 units. `upsert` (ui/opening.ts) makes it whole again.
 */
export type HeardMessage = Omit<Message, 'tools'> & { tools?: (ToolUse | SameTool)[]; toolsFrom?: number; textFrom?: number; thinkingFrom?: number };

/** What the host adds to the engine's events. */
export type HostEvent =
  /** This subscriber missed events: read everything again. */
  | { type: 'lagged' }
  | { type: 'asks'; asks: AgentAsk[] }
  /** An agent's `show_panel`: a Settings section or the Catalog to open. */
  | { type: 'showPanel'; panel: string }
  | SetupProgressEvent;

/** Every event the screen hears. */
export type AppEvent = Exclude<EngineEvent, { type: 'message' }> | { type: 'message'; conversationId: string; message: HeardMessage } | HostEvent;
