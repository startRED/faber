// One request to the engine of the models, which listens on this PC only. It goes straight there: a proxy, the system's or one
// named in the environment, would read the whole conversation.
import http from 'node:http';

/** The longest answer that is read. */
const LIMIT = 32 * 1024 * 1024;

export interface Asked {
  readonly port: number;
  readonly path: string;
  readonly key?: string;
  /** Sent as JSON; without it the request is a GET. */
  readonly body?: unknown;
  readonly withinMs: number;
  readonly stop?: AbortSignal;
}
export interface Answered {
  readonly status: number;
  readonly text: string;
}

/** Rejects when nobody answers in time. */
export const askServer = ({ port, path, key, body, withinMs, stop }: Asked): Promise<Answered> =>
  new Promise((resolve, reject) => {
    const limit = AbortSignal.timeout(withinMs);
    const text = body === undefined ? undefined : JSON.stringify(body);
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        // An agent of its own: the shared one may have been given the environment's proxy.
        agent: new http.Agent(),
        method: text === undefined ? 'GET' : 'POST',
        headers: {
          ...(key !== undefined && { authorization: `Bearer ${key}` }),
          ...(text !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }),
        },
        signal: stop ? AbortSignal.any([limit, stop]) : limit,
      },
      (response) => {
        const pieces: Buffer[] = [];
        let size = 0;
        response.on('data', (piece: Buffer) => {
          size += piece.length;
          if (size > LIMIT) request.destroy(new Error('the answer is too long'));
          else pieces.push(piece);
        });
        response.on('error', reject);
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(pieces).toString('utf8') }));
      },
    );
    request.on('error', reject);
    request.end(text);
  });
