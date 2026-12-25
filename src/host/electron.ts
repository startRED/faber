// The engine inside the desktop: a utility process whose parent port brings the start, each new screen's own port and the
// calls of the main process (src/contract/events.ts).
import type { EngineCalls, EngineScreen, EngineStart, EngineWatch, ScreenMessage, ShellCalls } from '../contract/events.ts';
import type { Services, Shell } from '../contract/ports.ts';
import { createLink } from '../desktop/link.ts';
import { mediaOf } from '../engine/media.ts';
import { askSystem } from '../lib/public_request.ts';
import { NativeError } from '../native/index.ts';
import { askedLanguages } from '../projects/guide.ts';
import { network } from '../projects/visual.ts';
import { Fail, failureOnWire } from '../shared/failure.ts';
import { IN_USE } from '../store/budget.ts';
import type { Host, HostParts } from './run.ts';
import { startHost } from './run.ts';
import { type Port, screens } from './screens.ts';

export const parentPort = (process as unknown as { parentPort?: Port }).parentPort;

const failureOf = (e: unknown): unknown => (e instanceof Fail ? failureOnWire(e) : 'error.host.badReply');

/** What the desktop refused, as the engine's own refusals are: over the link a key comes as a plain error's message. */
export const shellOver = (call: (name: never, args: never) => Promise<unknown>): Shell =>
  ((name: never, args: never) =>
    call(name, args).catch((e: unknown) => {
      const { key, detail, data } = (typeof e === 'object' && e !== null && 'key' in e ? e : { key: e instanceof Error ? e.message : undefined }) as { key: unknown; detail?: string; data?: unknown };
      throw typeof key === 'string' && /^(error|reason)\.[\w.]+$/.test(key) ? new Fail(key, detail, data) : e;
    })) as never;

type Answers<N extends keyof EngineCalls> = { readonly [K in N]: (args: EngineCalls[K]['args']) => Promise<EngineCalls[K]['answer']> };
/** What a reply shows besides its words: the pieces of its pictures, sound and video, and whether a drawn page may use the network. */
export const replyCalls = (services: () => Promise<Services>): Answers<'mediaRead' | 'mediaClear' | 'visualNetwork'> => ({
  mediaRead: async ({ token, range }) => mediaOf(await services()).read(token, range),
  mediaClear: async () => mediaOf(await services()).clear(),
  visualNetwork: async () => network((await services()).store.settings.now().webSearch),
});

/** Why the engine did not start, in what the person reads (src/desktop/refusal.ts): the reason and folder when known, never a stack. */
export const refusedStart = (e: unknown): ShellCalls['refused']['args'] => {
  if (e instanceof Fail) return { why: e.detail === IN_USE ? 'running' : e.key, path: null, detail: `${e.key} ${e.detail ?? ''}`.trim() };
  const { why = null, path = null } = (e instanceof NativeError && e.refusal) || {};
  return { why, path, detail: e instanceof Error ? e.message : 'unknown' };
};

/** Saves, stops and ends this process, whatever fails on the way: every module had its try, and the window waits for the end. */
export const endEngine = async (host: Promise<Host> | undefined, exit: (code: number) => void): Promise<void> => {
  let code = 0;
  try {
    // One that never opened has nothing to save.
    await (await host?.catch(() => undefined))?.stop();
  } catch (e) {
    code = 1;
    console.error('faber: the engine did not stop well:', e instanceof Error ? e.stack : 'unknown');
  } finally {
    setImmediate(() => exit(code));
  }
};

export const serveDesktop = (parent: Port, parts: HostParts): void => {
  let host: Promise<Host> | undefined;
  const engine = async (): Promise<Host> => {
    if (!host) throw new Fail('error.host.stopped');
    return host;
  };
  const heard = screens(({ command, args }) =>
    engine().then(({ dispatch }) => dispatch({ kind: 'screen' }, command, args)).then((ok) => ({ ok: ok ?? null }), (e: unknown) => ({ err: failureOf(e) })),
  );
  const quit = new AbortController();
  const shutDown = (): Promise<void> => {
    quit.abort();
    return endEngine(host, (code) => process.exit(code));
  };
  const calls: { readonly [N in keyof EngineCalls]: (args: EngineCalls[N]['args']) => unknown } = {
    shutDown,
    ...replyCalls(async () => (await engine()).engine.services),
    attention: async (args) => (await engine()).dispatch({ kind: 'screen' }, 'quota_attention', args),
    paneNews: async (news) => (await engine()).engine.services.browser.heard(news),
    installAdmit: async ({ stopping }) => (await engine()).install.admit(stopping),
    installRelease: async () => (await engine()).install.release(),
    installNoteResume: async () => (await engine()).install.noteResume(),
    async agentCommand({ conversation, command, args }) {
      const answer = await (await engine()).dispatch({ kind: 'agent', conversation }, command, args);
      heard.forget();
      return answer;
    },
  };
  const link = createLink<ShellCalls>((frame) => parent.postMessage(frame), calls);
  const shell = shellOver(link.call);

  const begin = (start: EngineStart): void => {
    askedLanguages(start.languages ?? []);
    askSystem((url) => shell('proxyFor', { url }));
    host = startHost({ dataDir: start.dataDir, test: start.test, version: start.version, commit: start.commit, installedDataDir: start.installedDataDir, windowsPid: start.windowsPid }, parts, {
      shell,
      quit: quit.signal,
      tell: heard.tell,
      overheard: heard.overheard,
      show: (event, payload) => heard.show({ event, payload } as ScreenMessage),
    });
    host.then(
      () => void link.call('ready', null).catch(() => {}),
      (e: unknown) => {
        // Faber was closed while the engine waited to open: there is nothing to tell.
        if (quit.signal.aborted) return;
        console.error('faber: the engine did not start:', e);
        void link.call('refused', refusedStart(e)).catch(() => {});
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
