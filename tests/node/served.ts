import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after } from 'node:test';

/** A server of this computer that gives these paths and 404 for the rest, closed when the tests end: a download goes the whole way. */
export async function served(files: Readonly<Record<string, Uint8Array | string>>): Promise<{ readonly source: string; readonly asked: string[] }> {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url!);
    const file = files[request.url!];
    if (file === undefined) response.writeHead(404).end();
    else response.end(file);
  });
  await new Promise<void>((done) => void server.listen(0, '127.0.0.1', done));
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { source: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}
