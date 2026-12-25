// Who hears the engine inside the desktop: the person's screen, which also sends commands over its port, and the watchers (an
// agent's own view of the app), which only hear. Nothing a watcher posts is ever read, and none takes the screen's place.
import type { ScreenMessage, ScreenRequest } from '../contract/events.ts';
import type { AppEvent } from '../shared/screen.ts';
import { feed } from './feed.ts';

/** What Electron gives a utility process; its types are not in a plain Node build. */
export interface Port {
  postMessage(message: unknown): void;
  on(name: 'message', heard: (event: { data: unknown; ports: Port[] }) => void): void;
  on(name: 'close', heard: () => void): void;
  start?(): void;
  close?(): void;
}
export interface Screens {
  /** A new screen of the person's, in the place of the one before. */
  connect(port: Port): void;
  /** One more that only hears, beside the screen. */
  watch(port: Port): void;
  /** The screen's own form of an event, already without what it has. */
  tell(event: AppEvent): void;
  /** The same event whole: the watchers have a feed of their own, so what the screen has never matters to them. */
  overheard(event: AppEvent): void;
  /** Any other event, for everybody. */
  show(message: ScreenMessage): void;
  /** A watcher may hold a whole conversation now: every reply goes whole to them once more. */
  forget(): void;
}

/** `asked` answers a request of the screen and never throws. */
export const screens = (asked: (request: ScreenRequest) => Promise<{ ok: unknown } | { err: unknown }>): Screens => {
  let screen: Port | undefined;
  const watchers = new Set<Port>();
  const theirs = feed();
  const toWatchers = (message: ScreenMessage): void => {
    for (const port of watchers) port.postMessage(message);
  };
  return {
    connect(port) {
      screen?.close?.();
      screen = port;
      port.on('message', ({ data }) => {
        const request = data as ScreenRequest;
        void asked(request).then((answer) => port.postMessage({ id: request.id, ...answer }));
      });
      port.on('close', () => void (screen === port && (screen = undefined)));
      port.start?.();
    },
    watch(port) {
      watchers.add(port);
      theirs.forget();
      port.on('close', () => {
        watchers.delete(port);
        theirs.forget();
      });
      // Started with nobody listening: what it posts is dropped instead of kept waiting.
      port.start?.();
    },
    tell: (payload) => screen?.postMessage({ event: 'faber:event', payload } satisfies ScreenMessage),
    overheard(event) {
      if (watchers.size > 0) toWatchers({ event: 'faber:event', payload: theirs.shrink(event) });
    },
    show(message) {
      screen?.postMessage(message);
      toWatchers(message);
    },
    forget: theirs.forget,
  };
};
