// An engine of a few answers, for tests of the desktop alone: the screen opens on it, and a test makes it break or refuse.
import type { MessagePortMain } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createLink, refusalOf } from '../../../src/desktop/link.ts';
import type { EngineCalls, EngineStart, ScreenRequest, ShellCalls } from '../../../src/contract/events.ts';
import type { Shell } from '../../../src/contract/ports.ts';
import { stubPane, type StubPane } from './stub-pane.ts';

type Parent = { on(event: 'message', heard: (message: { data: unknown; ports: MessagePortMain[] }) => void): void; postMessage(message: unknown): void };
const parent = (process as unknown as { parentPort: Parent }).parentPort;
const screens = new Set<MessagePortMain>();

let pane: StubPane | null = null;
let dataDir = '';
const say = (event: string, payload: unknown) => screens.forEach((port) => port.postMessage({ event, payload }));
const agentAnswers: Record<string, (conversation: string, args: Record<string, unknown>) => unknown> = {
  app_control_state: (conversation) => `the agent of ${conversation}`,
};

const link = createLink<ShellCalls>((frame) => parent.postMessage(frame), {
  // Saving takes a moment, so one that is ended meanwhile leaves no file.
  shutDown: () => void setTimeout(() => {
    writeFileSync(join(dataDir, 'saved'), '');
    process.exit(0);
  }, 300),
  mediaRead: () => ({ bytes: new Uint8Array([1, 2, 3]), type: 'image/png', range: null }),
  mediaClear: () => {},
  attention: () => {},
  visualNetwork: () => false,
  paneNews: (news: EngineCalls['paneNews']['args']) => pane?.news(news),
  agentCommand: ({ conversation, command, args }: EngineCalls['agentCommand']['args']) => {
    if (!agentAnswers[command]) throw 'error.host.unknown';
    return agentAnswers[command](conversation, args);
  },
});

const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  echo: (args) => args,
  refuse: () => {
    throw { key: 'error.test', detail: 'no' };
  },
  state: () => 'the person',
  say: ({ payload }) => say('faber:event', payload),
  settings: (change) => pane?.set(change),
  agent: ({ conversation, tab, request }) => pane?.agent(String(conversation), String(tab), request as never),
  tabs: ({ id }) => pane?.tabs(String(id)),
  capture: async ({ url }) => (await pane?.browser.captureLocal(String(url)))?.length ?? null,
  shell: ({ name, args }) => link.call(name as 'updateStatus', args as null),
  crash: () => process.exit(7),
};

parent.on('message', ({ data, ports }) => {
  const kind = (data as { k?: string } | null)?.k;
  if (kind === 'start') {
    ({ dataDir } = data as EngineStart);
    pane = stubPane((data as EngineStart).dataDir, link.call as Shell, say);
    if (process.env.FABER_STUB_REFUSE) link.note('refused', { why: 'link', path: (data as EngineStart).dataDir, detail: 'a link' });
    else link.note('ready', null);
    return;
  }
  const [port] = ports;
  if (kind === 'watch' && port) return void screens.add(port);
  if (kind !== 'screen' || !port) return void link.heard(data);
  screens.add(port);
  port.on('close', () => screens.delete(port));
  port.on('message', ({ data: asked }: { data: ScreenRequest }) => {
    const { id, command, args } = asked;
    void (async () => {
      const own = answers[command] ?? (pane?.handlers as unknown as typeof answers)[command];
      if (!own) throw 'error.host.unknown';
      return own(args);
    })().then((ok) => port.postMessage({ id, ok: ok ?? null }), (err: unknown) => port.postMessage({ id, err: refusalOf(err) }));
  });
  port.start();
});
