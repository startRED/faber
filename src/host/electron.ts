// The engine inside the desktop: a utility process whose parent port brings the start, each new screen's own port and the
// calls of the main process (src/contract/events.ts).
import type { EngineCalls, EngineScreen, EngineStart, ScreenMessage, ScreenRequest, ShellCalls } from '../contract/events.ts';
import type { Shell } from '../contract/ports.ts';
import { createLink } from '../desktop/link.ts';
import { Fail, failureOnWire } from '../shared/failure.ts';
import type { Host, HostParts } from './run.ts';
import { startHost } from './run.ts';

/** What Electron gives a utility process; its types are not in a plain Node build. */
interface Port {
  postMessage(message: unknown): void;
  on(name: 'message', heard: (event: { data: unknown; ports: Port[] }) => void): void;
  on(name: 'close', heard: () => void): void;
  start?(): void;
  close?(): void;
}
export const parentPort = (process as unknown as { parentPort?: Port }).parentPort;

const failureOf = (e: unknown): unknown => (e instanceof Fail ? failureOnWire(e) : 'error.host.badReply');

export const serveDesktop = (parent: Port, parts: HostParts): void => {
  let host: Promise<Host> | undefined;
  let screen: Port | undefined;
  const notYet = (name: string) => (): never => {
    throw new Fail('error.host.notPorted', name);
  };
  const shutDown = async (): Promise<void> => {
    // One that never opened has nothing to save.
    await (await host?.catch(() => undefined))?.stop();
    setImmediate(() => process.exit(0));
  };
  const calls: { readonly [N in keyof EngineCalls]: (args: EngineCalls[N]['args']) => unknown } = {
    shutDown,
    attention: () => {},
    mediaClear: () => {},
    paneNews: notYet('paneNews'),
    mediaRead: () => ({ error: 'error.host.notPorted', length: null }),
    // Drawn pages stay off the network until the settings of the library module answer.
    visualNetwork: () => false,
    async agentCommand({ conversation, command, args }) {
      if (!host) throw new Fail('error.host.stopped');
      return (await host).dispatch({ kind: 'agent', conversation }, command, args);
    },
  };
  const link = createLink<ShellCalls>((frame) => parent.postMessage(frame), calls);
  const shell: Shell = (name, args) => link.call(name, args) as never;
  const say = (message: ScreenMessage): void => screen?.postMessage(message);

  const begin = (start: EngineStart): void => {
    host = startHost({ dataDir: start.dataDir, test: start.test, version: start.version }, parts, { shell, tell: (payload) => say({ event: 'faber:event', payload }) });
    host.then(
      () => void link.call('ready', null).catch(() => {}),
      (e: unknown) => {
        const detail = e instanceof Fail ? `${e.key} ${e.detail ?? ''}`.trim() : e instanceof Error ? (e.stack ?? e.message) : 'unknown';
        void link.call('refused', { why: e instanceof Fail ? e.key : null, path: null, detail }).catch(() => {});
      },
    );
  };
  const connect = (port: Port): void => {
    screen?.close?.();
    screen = port;
    port.on('message', ({ data }) => {
      const { id, command, args } = data as ScreenRequest;
      const answer = (rest: { ok: unknown } | { err: unknown }): void => port.postMessage({ id, ...rest });
      if (!host) return answer({ err: 'error.host.stopped' });
      host.then((engine) => engine.dispatch({ kind: 'screen' }, command, args)).then((ok) => answer({ ok: ok ?? null }), (e: unknown) => answer({ err: failureOf(e) }));
    });
    port.on('close', () => void (screen === port && (screen = undefined)));
    port.start?.();
  };
  parent.on('message', ({ data, ports }) => {
    const message = data as Partial<EngineStart | EngineScreen> | null;
    if (message?.k === 'start') begin(message as EngineStart);
    else if (message?.k === 'screen' && ports[0]) connect(ports[0]);
    else link.heard(data);
  });
};
