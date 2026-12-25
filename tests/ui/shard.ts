/** Part `part` (from 1) of `of` parts: consecutive checks, so neighbours of one file keep their order, and every one is in
 * exactly one part. `scripts/ui-suite.mjs` asks for one by ending the filter with `@shard 1/4`. */
export function shardOf<T>(list: readonly T[], part: number, of: number): T[] {
  return list.slice(Math.floor((list.length * (part - 1)) / of), Math.floor((list.length * part) / of));
}

/** The words of a filter and, at its end, the check files asked for (`@files pin,commit`) and the part (`@shard 1/4`). */
export function readFilter(filter: string | undefined): { words: string | undefined; files: string[] | undefined; part: [number, number] | undefined } {
  const [, sharded, part, of] = /^(.*?)@shard (\d+)\/(\d+)$/s.exec(filter ?? '') ?? [];
  const rest = sharded ?? filter ?? '';
  const [, narrowed, files] = /^(.*?)@files ([\w,.-]+)$/s.exec(rest) ?? [];
  return { words: (narrowed ?? rest) || undefined, files: files?.split(','), part: of === undefined ? undefined : [Number(part), Number(of)] };
}
