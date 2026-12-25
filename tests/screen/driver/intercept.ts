// Stops every request the screen lets out to an address, and notes it: a second DevTools session, since the first one
// hears no events (testkit/src/cdp.rs `serve_https_fixture`).
export type Intercepted = { requests: string[]; close: () => void };

export async function intercept(port: number, urlPattern: string): Promise<Intercepted> {
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ type: string; url: string; webSocketDebuggerUrl?: string }>;
  const page = list.find((target) => target.type === 'page' && target.url.startsWith('faber://app'));
  if (!page?.webSocketDebuggerUrl) throw new Error(`no screen among ${list.map((target) => target.url).join(', ')}`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error('the DevTools socket refused the connection'));
  });
  const requests: string[] = [];
  let next = 1;
  const enabled = new Promise<void>((resolve, reject) => {
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as { id?: number; error?: { message: string }; method?: string; params?: { requestId: string; request: { url: string } } };
      if (message.id === 1) return message.error ? reject(new Error(message.error.message)) : resolve();
      if (message.method !== 'Fetch.requestPaused' || !message.params) return;
      requests.push(message.params.request.url);
      socket.send(JSON.stringify({ id: ++next, method: 'Fetch.failRequest', params: { requestId: message.params.requestId, errorReason: 'BlockedByClient' } }));
    };
  });
  socket.send(JSON.stringify({ id: 1, method: 'Fetch.enable', params: { patterns: [{ urlPattern, requestStage: 'Request' }] } }));
  await enabled;
  return { requests, close: () => socket.close() };
}
