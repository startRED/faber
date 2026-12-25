// What the agent gets of pages nobody looks at: they must draw themselves as pages in sight do. `ask` is the fixture screen's.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

/** `app`: the name the agent's own view of the app goes by in this run (src/desktop/pane/app-rules.ts). */
export async function parkedPagesDraw(ask, app) {
  // Says something only once it was drawn, as many pages do.
  const page = '<title>Drawn</title><h1>Not yet</h1><script>requestAnimationFrame(() => requestAnimationFrame(() => { document.querySelector("h1").textContent = "Drawn now"; }))</script>';
  const server = createServer((_request, response) => void response.writeHead(200, { 'Content-Type': 'text/html' }).end(page));
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const agent = (conversation, request) => ask('agent', { conversation, tab: 't1', request });
  try {
    // Each conversation gets a view of its own, so each of these is a first page.
    for (const conversation of ['drawn-1', 'drawn-2', 'drawn-3']) {
      const read = await agent(conversation, { kind: 'open', url: `http://127.0.0.1:${server.address().port}/` });
      assert.match(read.text, /Drawn now/, 'the page was read before it drew itself');
      assert.ok(read.picture > 1000);
    }
    const seen = await agent('drawn-1', { kind: 'app', input: { app, action: 'read' } });
    assert.match(seen.text, /Seen by the agent of drawn-1/);
    assert.ok(seen.picture > 1000);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
