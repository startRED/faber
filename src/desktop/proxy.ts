// The proxy Windows is set to use, for the engine's own requests. Most company computers name it there, by hand or through a
// script, and not in a variable.

/** What `resolveProxy` is asked of: Electron's session. */
interface Resolver {
  resolveProxy(url: string): Promise<string>;
}
/**
 * The proxy for an address as `HTTPS_PROXY` would say it, or null for none. The system answers a list in its order
 * (`PROXY a:80; SOCKS b:1080; DIRECT`). A SOCKS one is passed over: the engine cannot use it, and 2.0 took one set there for none.
 */
export async function systemProxy(session: Resolver, url: string): Promise<string | null> {
  for (const one of (await session.resolveProxy(url)).split(';')) {
    const [kind = '', place] = one.trim().split(/\s+/);
    if (/^direct$/i.test(kind)) return null;
    if (place && /^(proxy|https)$/i.test(kind)) return `${/^https$/i.test(kind) ? 'https' : 'http'}://${place}`;
  }
  return null;
}
