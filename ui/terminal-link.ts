import { api, type TerminalOpened } from './api.ts';

/** What the terminal view hears from the engine: what the shell printed, and that it ended. */
export type TerminalHeard = { type: 'data'; id: string; data: string } | { type: 'exit'; id: string; code?: number | null };

/** The seam between the terminal view and the engine: the screen's real one calls the person-only commands, and a check drives the
 * view with a fake one, so no check opens a shell. */
export interface TerminalLink {
  open(id: string, cols: number, rows: number): Promise<TerminalOpened>;
  write(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  detach(id: string): Promise<void>;
  close(id: string): Promise<void>;
  status(id: string): Promise<boolean>;
  hear(listener: (heard: TerminalHeard) => void): Promise<() => void>;
}

export const realLink: TerminalLink = {
  open: (id, cols, rows) => api.terminalOpen(id, cols, rows),
  write: (id, data) => api.terminalWrite(id, data),
  resize: (id, cols, rows) => api.terminalResize(id, cols, rows),
  detach: (id) => api.terminalDetach(id),
  close: (id) => api.terminalClose(id),
  status: (id) => api.terminalStatus(id),
  hear: (listener) => api.on((event) => {
    if (event.type === 'terminal') listener({ type: 'data', id: event.conversationId, data: event.data });
    else if (event.type === 'terminalExit') listener({ type: 'exit', id: event.conversationId, code: event.code });
  }),
};
