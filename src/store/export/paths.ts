// Replaces only the roots the caller names; never guesses whether ordinary text is a path.
import { withoutLast } from '../../lib/text.ts';

export const fileName = (path: string): string => withoutLast(path, '/\\').split(/[/\\]/).at(-1) ?? '';

const literal = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
const rooted = (root: string): string => root.split(/[/\\]/).map(literal).join('[/\\\\]');
/** A web address stays whole, also when a known root is part of its path. */
const ADDRESS = '(?:[hH][tT][tT][pP][sS]?:\\/\\/|[mM][aA][iI][lL][tT][oO]:)[^\\p{White_Space}\'"`<>]*';

export class Paths {
  readonly #roots: { root: string; label: string }[];
  readonly #known: RegExp;

  constructor(workingFolder: string, home: string, windows: boolean) {
    this.#roots = [{ root: workingFolder, label: fileName(workingFolder) }, { root: home, label: '~' }]
      .map(({ root, label }) => ({ root: withoutLast(root, '/\\'), label }))
      .filter(({ root }) => root !== '')
      // A working folder inside the home folder keeps its own name instead of becoming ~/… .
      .sort((a, b) => b.root.length - a.root.length);
    this.#known = new RegExp([ADDRESS, ...this.#roots.map(({ root }) => `(${rooted(root)})`)].join('|'), windows ? 'giu' : 'gu');
  }

  redact(text: string): string {
    return text.replace(this.#known, (found: string, ...rest: unknown[]) => {
      const at = this.#roots.findIndex((_, i) => rest[i] !== undefined);
      return this.#roots[at]?.label ?? found;
    });
  }
}
