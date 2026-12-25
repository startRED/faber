/** Part `part` (from 1) of `of` parts: consecutive checks, so neighbours of one file keep their order, and every one is in
 * exactly one part. `scripts/ui-suite.mjs` asks for one by ending the filter with `@shard 1/4`. */
export function shardOf<T>(list: readonly T[], part: number, of: number): T[] {
  return list.slice(Math.floor((list.length * (part - 1)) / of), Math.floor((list.length * part) / of));
}

/** The words of a filter and, when it ends with `@shard 1/4`, the part asked for. */
export function readFilter(filter: string | undefined): { words: string | undefined; part: [number, number] | undefined } {
  const [, words, part, of] = /^(.*?)@shard (\d+)\/(\d+)$/s.exec(filter ?? '') ?? [];
  return words === undefined ? { words: filter, part: undefined } : { words: words || undefined, part: [Number(part), Number(of)] };
}
