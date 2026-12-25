// Holds every request the screen lets out to an address, notes it and answers it as the test says, or fails it: a second
// DevTools session, since the first one hears no events (testkit/src/cdp.rs `serve_https_fixture`). Frames drawn in a
// process of their own are attached too.
export type Reply = { status: number; headers: Record<string, string>; body: string; delayMs?: number };
export type Intercepted = { requests: string[]; problems: string[]; close: () => void };

type Message = { id?: number; error?: { message: string }; method?: string; sessionId?: string; params?: { sessionId?: string; requestId?: string; request?: { url: string } } };

export async function intercept(port: number, prefix: string, reply: (url: string) => Reply | undefined = () => undefined): Promise<Intercepted> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ type: string; url: string; webSocketDebuggerUrl?: string }>;
  const page = list.find((target) => target.type === 'page' && target.url.startsWith('faber://app'));
  if (!page?.webSocketDebuggerUrl) throw new Error(`no screen among ${list.map((target) => target.url).join(', ')}`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error('the DevTools socket refused the connection'));
  });
  const requests: string[] = [];
  const problems: string[] = [];
  const waiting = new Map<number, (message: Message) => void>();
  let next = 0;
  const send = (method: string, params: object, sessionId?: string) => new Promise<Message>((resolve) => {
    waiting.set(++next, resolve);
    socket.send(JSON.stringify({ id: next, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const patterns = [{ urlPattern: `${prefix}/*`, requestStage: 'Request' }];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data)) as Message;
    if (message.id !== undefined) {
      if (message.error) problems.push(message.error.message);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
      return;
    }
    if (message.method === 'Target.attachedToTarget') {
      const session = message.params?.sessionId;
      void send('Fetch.enable', { patterns }, session).then(() => send('Runtime.runIfWaitingForDebugger', {}, session));
      return;
    }
    if (message.method !== 'Fetch.requestPaused' || !message.params?.request) return;
    const { requestId, request } = message.params;
    requests.push(request.url.slice(prefix.length));
    const answer = reply(request.url);
    if (!answer) {
      void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, message.sessionId);
      return;
    }
    setTimeout(() => void send('Fetch.fulfillRequest', {
      requestId, responseCode: answer.status,
      responseHeaders: Object.entries({ 'Cache-Control': 'no-store', ...answer.headers }).map(([name, value]) => ({ name, value })),
      body: Buffer.from(answer.body).toString('base64'),
    }, message.sessionId), answer.delayMs ?? 0);
  };
  const enabled = await send('Fetch.enable', { patterns });
  if (enabled.error) throw new Error(enabled.error.message);
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe', exclude: false }, { exclude: true }] });
  return { requests, problems, close: () => socket.close() };
}
