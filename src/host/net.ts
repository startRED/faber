// Requests to an address Faber itself names: the public directories of the catalog's search. Downloads have their own way
// (src/store/install/download.ts), and so does what a page shows (src/engine/media/web.ts).
import { Agent, request } from 'node:https';
import { getCACertificates } from 'node:tls';
import type { Net } from '../contract/ports.ts';

const LIMIT = 1024 * 1024;
let agent: Agent | undefined;
/** The certificates this computer trusts, and the proxy the environment names, as the first engine did. No connection is kept. */
const route = (): Agent => (agent ??= new Agent({ keepAlive: false, ca: getCACertificates('system').concat(getCACertificates('default')), proxyEnv: process.env }));

/** `send`: for a test, which has no certificate. */
export const publicNet = (send: typeof request = request): Net => ({
  fetch: (address, { hosts, limit = LIMIT, stop } = {}) =>
    new Promise((done, failed) => {
      const url = new URL(address);
      if (url.protocol !== 'https:' || (hosts && !hosts.includes(url.host))) throw new Error('not an address Faber asks');
      const asked = send(url, { ...(send === request && { agent: route() }), ...(stop && { signal: stop }), headers: { 'user-agent': 'Faber catalog search', accept: '*/*' } });
      asked.on('error', failed);
      asked.on('response', (answer) => {
        const give = (why: string): void => {
          failed(new Error(why));
          asked.destroy();
        };
        // A redirect is not followed: it could lead anywhere.
        if (answer.statusCode === undefined || answer.statusCode < 200 || answer.statusCode > 299) return give(`answered ${answer.statusCode}`);
        const pieces: Buffer[] = [];
        let size = 0;
        answer.on('data', (piece: Buffer) => {
          size += piece.length;
          if (size > limit) return give('too long an answer');
          pieces.push(piece);
        });
        answer.on('error', failed);
        answer.on('end', () => done(Buffer.concat(pieces)));
      });
      asked.end();
    }),
});
