// What the screen may reach of the shell: a port to the engine, the window's own commands and events, the window's
// buttons. No Node, no ipcRenderer, no file access. `ui/shell.ts` reads it as `faberShell`.
// A sandboxed preload is CommonJS and runs as it is written, so this file has no types.
const { contextBridge, ipcRenderer } = require('electron');

// This preload also runs in the frames the screen draws (their guard needs it): those get nothing.
if (process.isMainFrame) {
  /** The events the main process sends; the engine's own come over the port. */
  const EVENTS = new Set([
    'faber:event', 'faber:update', 'faber:show-conversation', 'faber:site', 'faber:site-loading', 'faber:site-key',
    'faber:site-tabs', 'faber:site-busy', 'faber:site-errors', 'faber:site-extensions',
  ]);
  // The port goes to the page itself, once per engine: what crosses it never passes through this process's bridge.
  ipcRenderer.on('faber:port', (event) => window.postMessage('faber:port', '*', event.ports));

  const EDITION = '--faber-edition=';
  contextBridge.exposeInMainWorld('faberShell', {
    /** The name of the test edition; nothing in the real Faber. */
    edition: process.argv.find((arg) => arg.startsWith(EDITION))?.slice(EDITION.length),
    /** Asks for the port. The page listens for it first. */
    connect: () => ipcRenderer.send('faber:connect'),
    invoke: async (command, args) => {
      const answer = await ipcRenderer.invoke('faber:invoke', command, args ?? {});
      if ('err' in answer) throw answer.err;
      return answer.ok;
    },
    listen: (channel, listener) => {
      if (!EVENTS.has(channel)) return () => {};
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on(channel, handler);
      return () => void ipcRenderer.removeListener(channel, handler);
    },
    stored: () => ipcRenderer.send('faber:window', 'stored'),
    spelling: {
      /** After a right-click the page let through: the words Windows would put in place of the one under it, or none. */
      onCorrections: (listener) => void ipcRenderer.on('faber:corrections', (_event, words) => listener(words)),
      correct: (word) => ipcRenderer.send('faber:correct', word),
    },
    window: {
      minimize: () => ipcRenderer.send('faber:window', 'minimize'),
      toggleMaximize: () => ipcRenderer.send('faber:window', 'toggleMaximize'),
      close: () => ipcRenderer.send('faber:window', 'close'),
      isMaximized: () => ipcRenderer.invoke('faber:window-maximized'),
      onResized: (listener) => {
        const handler = () => listener();
        ipcRenderer.on('faber:window-resized', handler);
        return () => void ipcRenderer.removeListener('faber:window-resized', handler);
      },
      /** A press anywhere in the window, in screen pixels: the title bar gives the page no event of its own (src/desktop/bar.ts). */
      onPressed: (listener) => void ipcRenderer.on('faber:pressed', (_event, x, y) => listener(x, y)),
    },
  });
}
