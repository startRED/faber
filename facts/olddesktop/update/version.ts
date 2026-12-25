// The versions Faber ships are `X.Y.Z` and `X.Y.Z-preview.N`; this is the part of semantic versioning they need, with the
// full order for pre-releases so an odd tag is still compared the way the 2.0 updater compared it.

export interface Version { major: number; minor: number; patch: number; pre: readonly string[] }

const NUMBER = '0|[1-9]\\d*';
const SHAPE = new RegExp(`^(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?(?:\\+[0-9A-Za-z.-]+)?$`);

/** A version, with an optional `v` before it, or null when the text is not one. */
export function parseVersion(text: string): Version | null {
  const found = SHAPE.exec(text.replace(/^v+/, ''));
  if (!found) return null;
  const pre = found[4]?.split('.') ?? [];
  if (pre.some((part) => /^0\d+$/.test(part))) return null;
  const [major, minor, patch] = [Number(found[1]), Number(found[2]), Number(found[3])];
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  return { major, minor, patch, pre };
}

function comparePre(a: string, b: string): number {
  const [left, right] = [/^\d+$/.test(a), /^\d+$/.test(b)];
  if (left && right) return Math.sign(Number(a) - Number(b));
  if (left !== right) return left ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** -1, 0 or 1: a pre-release comes before its release. */
export function compareVersions(a: Version, b: Version): number {
  const line = Math.sign(a.major - b.major || a.minor - b.minor || a.patch - b.patch);
  if (line !== 0) return line;
  if (!a.pre.length || !b.pre.length) return Math.sign(b.pre.length - a.pre.length);
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const order = comparePre(a.pre[i]!, b.pre[i]!);
    if (order !== 0) return order;
  }
  return Math.sign(a.pre.length - b.pre.length);
}

/** A release is installed only when it is newer than the running version (R156). With previews on that is plain version
 * order. With previews off a running pre-release takes only the next stable line: the weekly stable `X.Y.Z` is rebuilt from
 * whichever preview was a day old, which can be older than the `X.Y.Z-preview.N` that runs, so the same `X.Y.Z` is no proof
 * of newer code. A stable install is never held back by this. */
export function isUpgrade(current: string, remote: string, previews: boolean): boolean {
  const [from, to] = [parseVersion(current), parseVersion(remote)];
  if (!from || !to || compareVersions(to, from) <= 0) return false;
  if (previews) return true;
  if (to.pre.length) return false;
  return !from.pre.length || compareVersions(to, { ...from, pre: [] }) > 0;
}
