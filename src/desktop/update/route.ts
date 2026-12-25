// The way an update is asked for: 2.0 took the proxy HTTPS_PROXY, ALL_PROXY and NO_PROXY name before the one Windows is set
// to, and Chromium reads none of these. Where they say something of a host, the engine's own requests go there; where they
// are silent, Chromium does, with the proxy, the scripts and the sign-ins of Windows.
import type { Fetch } from './release.ts';

/** As many as 2.0 followed. */
const HOPS = 10;
const MOVED = new Set([301, 302, 303, 307, 308]);

export interface Ways {
  /** What the environment says of a host: a proxy, null for none, undefined when it says nothing (src/lib/public_request.ts). */
  said(host: string): unknown;
  /** The request by that way; a redirect comes back as an answer. */
  named(url: string, ask: { headers: Record<string, string>; signal: AbortSignal }): Promise<Response>;
  system: Fetch;
}
export const updateFetch = ({ said, named, system }: Ways): Fetch => async (url, init) => {
  let at = new URL(url);
  // Each host is looked at by itself: a release's file is on another one than its page.
  for (let hop = 0; hop <= HOPS; hop += 1) {
    if (at.protocol !== 'https:') throw new Error('the update address is not https');
    if (said(at.hostname) === undefined) return system(at.href, init);
    const answer = await named(at.href, { headers: init.headers, signal: init.signal });
    const to = answer.headers.get('location');
    if (!MOVED.has(answer.status) || to === null) return answer;
    await answer.body?.cancel();
    at = new URL(to, at);
  }
  throw new Error('the update was sent from place to place');
};
