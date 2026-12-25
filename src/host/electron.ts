// The engine inside the desktop: a utility process whose parent port brings the start, each new screen's own port and the
// calls of the main process (src/contract/events.ts).
import type { EngineCalls, EngineScreen, EngineStart, EngineWatch, ScreenMessage, ShellCalls } from '../contract/events.ts';
import type { Shell } from '../contract/ports.ts';
import { createLink } from '../desktop/link.ts';
import { Fail, failureOnWire } from '../shared/failure.ts';
import type { Host, HostParts } from './run.ts';
import { startHost } from './run.ts';
import { type Port, screens } from './screens.ts';

export const parentPort = (process as unknown as { parentPort?: Port }).parentPort;

const failureOf = (e: unknown): unknown => (e instanceof Fail ? failureOnWire(e) : 'error.host.badReply');

export const serveDesktop = (parent: Port, parts: HostParts): void => {
  let host: Promise<Host> | undefined;
  const engine = async (): Promise<Host> => {
    if (!host) throw new Fail('error.host.stopped');
    return host;
  };
  const heard = screens(({ command, args }) =>
    engine().then(({ dispatch }) => dispatch({ kind: 'screen' }, command, args)).then((ok) => ({ ok: ok ?? null }), (e: unknown) => ({ err: failureOf(e) })),
  );
  const shutDown = async (): Promise<void> => {
    // One that never opened has nothing to save.
    await (await host?.catch(() => undefined))?.stop();
    setImmediate(() => process.exit(0));
  };
  const calls: { readonly [N in keyof EngineCalls]: (args: EngineCalls[N]['args']) => unknown } = {
    shutDown,
    attention: () => {},
    mediaClear: () => {},
    paneNews: async (news) => (await engine()).engine.services.browser.heard(news),
    installAdmit: async ({ stopping }) => (await engine()).install.admit(stopping),
    installRelease: async () => (await engine()).install.release(),
    installNoteResume: async () => (await engine()).install.noteResume(),
    mediaRead: () => ({ error: 'error.host.notPorted', length: null }),
    // Drawn pages stay off the network until the settings of the library module answer.
    visualNetwork: () => false,
    async agentCommand({ conversation, command, args }) {
      const answer = await (await engine()).dispatch({ kind: 'agent', conversation }, command, args);
      heard.forget();
      return answer;
    },
  };
  const link = createLink<ShellCalls>((frame) => parent.postMessage(frame), calls);
  const shell: Shell = (name, args) => link.call(name, args) as never;

  const begin = (start: EngineStart): void => {
    host = startHost({ dataDir: start.dataDir, test: start.test, version: start.version }, parts, {
      shell,
      tell: heard.tell,
      overheard: heard.overheard,
      show: (event, payload) => heard.show({ event, payload } as ScreenMessage),
    });
    host.then(
      () => void link.call('ready', null).catch(() => {}),
      (e: unknown) => {
        const detail = e instanceof Fail ? `${e.key} ${e.detail ?? ''}`.trim() : e instanceof Error ? (e.stack ?? e.message) : 'unknown';
        void link.call('refused', { why: e instanceof Fail ? e.key : null, path: null, detail }).catch(() => {});
      },
    );
  };
  parent.on('message', ({ data, ports }) => {
    const message = data as Partial<EngineStart | EngineScreen | EngineWatch> | null;
    if (message?.k === 'start') begin(message as EngineStart);
    else if (message?.k === 'screen' && ports[0]) heard.connect(ports[0]);
    else if (message?.k === 'watch' && ports[0]) heard.watch(ports[0]);
    else link.heard(data);
  });
};
