// An engine of a few answers, for tests of the desktop alone: the screen opens on it, and a test makes it break or refuse.
import type { MessagePortMain } from 'electron';
import { createLink, refusalOf } from '../../../src/desktop/link.ts';
import type { EngineStart, ScreenRequest, ShellCalls } from '../../../src/contract/events.ts';

type Parent = { on(event: 'message', heard: (message: { data: unknown; ports: MessagePortMain[] }) => void): void; postMessage(message: unknown): void };
const parent = (process as unknown as { parentPort: Parent }).parentPort;
const screens = new Set<MessagePortMain>();

const link = createLink<ShellCalls>((frame) => parent.postMessage(frame), {
  shutDown: () => void setTimeout(() => process.exit(0), 20),
  mediaRead: () => ({ bytes: new Uint8Array([1, 2, 3]), type: 'image/png', range: null }),
  mediaClear: () => {},
  attention: () => {},
  visualNetwork: () => false,
});

const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  echo: (args) => args,
  refuse: () => {
    throw { key: 'error.test', detail: 'no' };
  },
  say: ({ payload }) => screens.forEach((port) => port.postMessage({ event: 'faber:event', payload })),
  shell: ({ name, args }) => link.call(name as 'updateStatus', args as null),
  crash: () => process.exit(7),
};

parent.on('message', ({ data, ports }) => {
  const kind = (data as { k?: string } | null)?.k;
  if (kind === 'start') {
    if (process.env.FABER_STUB_REFUSE) link.note('refused', { why: 'link', path: (data as EngineStart).dataDir, detail: 'a link' });
    else link.note('ready', null);
    return;
  }
  const [port] = ports;
  if (kind !== 'screen' || !port) return void link.heard(data);
  screens.add(port);
  port.on('close', () => screens.delete(port));
  port.on('message', ({ data: asked }: { data: ScreenRequest }) => {
    const { id, command, args } = asked;
    void (async () => {
      const own = answers[command];
      if (!own) throw 'error.host.unknown';
      return own(args);
    })().then((ok) => port.postMessage({ id, ok: ok ?? null }), (err: unknown) => port.postMessage({ id, err: refusalOf(err) }));
  });
  port.start();
});
