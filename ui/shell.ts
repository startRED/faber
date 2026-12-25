import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';

// The one place the screen reaches the shell that draws it. In Electron the engine answers over a port of its own, handed to
// this page once; only the window's own commands go to the main process (`src/desktop/preload.cjs` puts `faberShell` on the
// window). With it absent, the screen runs in Tauri.

type Unlisten = () => void;

/** What Electron's preload exposes. */
interface ElectronShell {
  connect(): void;
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
  listen(event: string, listener: (payload: unknown) => void): Unlisten;
  window: {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    isMaximized(): Promise<boolean>;
    onResized(listener: () => void): Unlisten;
  };
}

const electron = (globalThis as { faberShell?: ElectronShell }).faberShell;

/** The commands the window answers itself (`src/desktop/main.ts`); every other one is the engine's. */
const WINDOW_COMMANDS = new Set([
  'screen_ready', 'legacy_draft_export', 'visual_open', 'visual_page', 'visual_close', 'visual_policy',
  'site_place', 'site_round', 'site_park', 'site_size', 'site_open', 'site_step', 'site_go', 'site_tab', 'site_clear',
  'site_history', 'site_pick', 'site_errors', 'site_extensions', 'site_extension_add', 'site_extension_set',
  'site_extension_profile_delete', 'cookie_profiles', 'cookie_sites', 'cookie_import', 'cookie_held', 'cookie_forget',
  'report_checks', 'test_site_probe', 'test_app_control', 'test_host_size', 'test_site_refuse_once',
]);
const MEDIA_ORIGIN = 'faber-media://localhost';

/** The engine over its port: calls wait for the port, and a failure is thrown as the engine gave it (a key, or
 * `{key, detail}`). */
function engineOver(shell: ElectronShell) {
  type Answer = { resolve(value: unknown): void; reject(error: unknown): void };
  type Message = { id: number; ok?: unknown; err?: unknown } | { event: string; payload: unknown };
  const waiting = new Map<number, Answer>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  let next = 1;
  let port: MessagePort | undefined;
  let queued: unknown[] = [];
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data !== 'faber:port' || !event.ports[0]) return;
    port?.close();
    port = event.ports[0];
    port.onmessage = ({ data }: MessageEvent<Message>) => {
      if ('event' in data) {
        for (const listener of [...(listeners.get(data.event) ?? [])]) listener(data.payload);
        return;
      }
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if ('err' in data) asked?.reject(data.err);
      else asked?.resolve(data.ok ?? null);
    };
    for (const message of queued) port.postMessage(message);
    queued = [];
  });
  shell.connect();
  return {
    invoke: (command: string, args: Record<string, unknown> = {}) => new Promise<unknown>((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      const request = { id, command, args };
      try {
        if (port) port.postMessage(request);
        else queued.push(request);
      } catch (error) {
        waiting.delete(id);
        reject(error);
      }
    }),
    listen(event: string, listener: (payload: unknown) => void): Unlisten {
      const held = listeners.get(event) ?? new Set();
      listeners.set(event, held.add(listener));
      return () => void held.delete(listener);
    },
  };
}

const engine = electron && engineOver(electron);

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!electron || !engine) return tauriInvoke<T>(command, args);
  if (WINDOW_COMMANDS.has(command)) return electron.invoke(command, args) as Promise<T>;
  const answer = engine.invoke(command, args);
  // The engine grants a token; the address the page asks belongs to the shell.
  const granted = command === 'media_grant' || command === 'media_grant_web';
  return (granted ? answer.then((token) => `${MEDIA_ORIGIN}/${String(token)}`) : answer) as Promise<T>;
}

/** A test build counts what each window heard, to prove another view's events never reach it. */
function heardInTest(event: string, message: unknown): void {
  const proof = globalThis as typeof globalThis & { __appEventProof?: { canaries: string[]; settings: number } };
  const observed = proof.__appEventProof ||= { canaries: [], settings: 0 };
  const payload = message as { __appCanary?: string; type?: string } | null;
  if (event !== 'faber:event' && observed.canaries.length < 100) observed.canaries.push(event);
  if (payload?.__appCanary && observed.canaries.length < 100) observed.canaries.push(payload.__appCanary);
  if (payload?.type === 'settings') observed.settings++;
}

/** Tauri's shape, `{ payload }`, so every listener in `api.ts` stays as it is. */
export function listen<T>(event: string, listener: (event: { payload: T }) => void): Promise<Unlisten> {
  const heard = (message: { payload: T }) => {
    if (import.meta.env.MODE === 'test') heardInTest(event, message.payload);
    listener(message);
  };
  if (electron && engine) {
    const give = (payload: unknown) => heard({ payload: payload as T });
    const ends = [electron.listen(event, give), engine.listen(event, give)];
    return Promise.resolve(() => ends.forEach((end) => end()));
  }
  return tauriListen<T>(event, heard, { target: { kind: 'Webview', label: getCurrentWebview().label } });
}

/** The window's buttons: minimize, maximize or restore, close, and whether it is maximized. */
export interface ShellWindow {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  onResized(listener: () => void): Promise<Unlisten>;
}

export function currentWindow(): ShellWindow {
  if (!electron) return getCurrentWindow();
  const { window: own } = electron;
  return {
    minimize: async () => own.minimize(),
    toggleMaximize: async () => own.toggleMaximize(),
    close: async () => own.close(),
    isMaximized: () => own.isMaximized(),
    onResized: async (listener) => own.onResized(listener),
  };
}
