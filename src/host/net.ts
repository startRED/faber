// Requests to an address Faber itself names: the public directories of the catalog's search. Downloads have their own limits
// (src/store/install/download.ts), and what a page shows has its own way (src/engine/media/web.ts).
import type { Net } from '../contract/ports.ts';
import { publicFetch } from '../lib/public_request.ts';

const LIMIT = 1024 * 1024;
/** For a caller that says no end of its own. */
const TIME = 30_000;

/** `ask`: for a test. */
export const publicNet = (ask: typeof publicFetch = publicFetch): Net => ({
  async fetch(address, { hosts, limit = LIMIT, stop = AbortSignal.timeout(TIME) } = {}) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || (hosts && !hosts.includes(url.host))) throw new Error('not an address Faber asks');
    const answer = await ask(url.href, { signal: stop, headers: { 'user-agent': 'Faber catalog search', accept: '*/*' } });
    const pieces: Uint8Array[] = [];
    try {
      // A redirect is not followed: it could lead anywhere.
      if (!answer.ok) throw new Error(`answered ${answer.status}`);
      let size = 0;
      const body = answer.body?.getReader();
      for (let piece = await body?.read(); piece?.value; piece = await body?.read()) {
        if ((size += piece.value.length) > limit) {
          await body?.cancel();
          throw new Error('too long an answer');
        }
        pieces.push(piece.value);
      }
    } finally {
      if (!answer.bodyUsed) await answer.body?.cancel().catch(() => {});
    }
    return Buffer.concat(pieces);
  },
});
