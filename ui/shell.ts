import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';

type Unlisten = () => void;

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return tauriInvoke<T>(command, args);
}

/** Tauri's shape, `{ payload }`, so every listener in `api.ts` stays as it is. */
export function listen<T>(event: string, listener: (event: { payload: T }) => void): Promise<Unlisten> {
  return tauriListen<T>(event, (message) => {
    if (import.meta.env.MODE === 'test') {
      const proof = globalThis as typeof globalThis & { __appEventProof?: { canaries: string[]; settings: number } };
      const observed = proof.__appEventProof ||= { canaries: [], settings: 0 };
      const payload = message.payload as { __appCanary?: string; type?: string };
      if (event !== 'faber:event' && observed.canaries.length < 100) observed.canaries.push(event);
      if (payload.__appCanary && observed.canaries.length < 100) observed.canaries.push(payload.__appCanary);
      if (payload.type === 'settings') observed.settings++;
    }
    listener(message);
  }, { target: { kind: 'Webview', label: getCurrentWebview().label } });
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
  return getCurrentWindow();
}
