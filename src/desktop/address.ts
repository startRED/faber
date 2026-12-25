// Which web addresses a drawn page may reach: public HTTPS hosts, never this computer or its network. URL-level filtering,
// not a DNS firewall.
// contract-request: the engine's own copy is `publicHttps` of `src/projects/visual.ts` (engine-projects/src/visual.rs); this
// one goes when that lands.
import { isIPv4 } from 'node:net';

const LOCAL_NAMES = ['localhost', 'local', 'internal', 'lan', 'home', 'tauri.localhost', 'ipc.localhost'];

function publicIpv4(ip: string): boolean {
  const [a = 0, b = 0] = ip.split('.').map(Number);
  return (
    a !== 0 && a !== 10 && a !== 127 && a < 224 &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && b === 168) &&
    !(a === 169 && b === 254) &&
    !(a === 100 && b >= 64 && b <= 127)
  );
}

/** The eight groups of an IPv6 host as `URL` writes it: shortened, lower case, never with a dotted tail. */
function groups(host: string): number[] {
  const [left = '', right] = host.split('::');
  const read = (part: string) => (part ? part.split(':').map((piece) => Number.parseInt(piece, 16)) : []);
  const [head, tail] = [read(left), read(right ?? '')];
  return right === undefined ? head : [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

function publicIpv6(host: string): boolean {
  const g = groups(host);
  const zeros = (count: number) => g.slice(0, count).every((piece) => piece === 0);
  const [first = 0, , , , , sixth = 0, seventh = 0, last = 0] = g;
  if (zeros(5) && sixth === 0xffff) return publicIpv4([seventh >> 8, seventh & 255, last >> 8, last & 255].join('.'));
  const nat64 = first === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((piece) => piece === 0);
  // Unspecified, loopback and the old IPv4-compatible form all start with six zero groups.
  return !zeros(6) && !nat64 && (first & 0xfe00) !== 0xfc00 && (first & 0xffc0) !== 0xfe80 && (first & 0xffc0) !== 0xfec0 && (first & 0xff00) !== 0xff00;
}

export function publicHttps(source: string): boolean {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false;
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('[')) return publicIpv6(host.slice(1, -1));
  if (isIPv4(host)) return publicIpv4(host);
  return host.includes('.') && !LOCAL_NAMES.some((name) => host === name || host.endsWith(`.${name}`));
}
